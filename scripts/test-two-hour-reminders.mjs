import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { PGlite } from '@electric-sql/pglite';

async function load(entry) {
  const result = await build({ entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'esm', logLevel: 'silent' });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}
const { twoHourReminderCandidates } = await load('server/email/eligibility.ts');
const { reminderInWindow, ResendDeliveryError } = await load('server/email/retryPolicy.ts');
const { renderServiceEmail } = await load('server/email/templates.ts');
const { createSupabaseServiceEmailRepository } = await load('server/email/supabaseServiceEmailRepository.ts');
const { processServiceEmails } = await load('server/email/serviceEmailProcessor.ts');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const initialTime = '2026-11-06T16:30:00.000Z';
let now = new Date(initialTime);
const deadline = '2026-11-06T18:30:00.000Z';
const snapshot = () => ({
  league: { id: id(1), name: 'Synthetic A', status: 'active', current_round: 2, is_test: false },
  rounds: [
    { id: id(2), league_id: id(1), round_number: 1, status: 'completed', pick_deadline_utc: '2026-10-31T11:00:00Z', finalized_at: '2026-11-03T09:00:00Z' },
    { id: id(3), league_id: id(1), round_number: 2, status: 'upcoming', pick_deadline_utc: deadline, finalized_at: null },
  ],
  memberships: [{ player_id: id(10), is_active: true, joined_at: '2026-10-25T12:00:00Z' }],
  picks: [{ round_id: id(2), player_id: id(10), team_id: id(20), status: 'through', reason: null }],
  teams: [{ id: id(20), name: 'Synthetic FC' }],
});
const candidates = s => twoHourReminderCandidates(s, id(3), now);
assert.equal(candidates(snapshot()).length, 1);
for (const [minutes, expected] of [[120 + 1 / 60000, false], [120, true], [119, true], [105, true], [105 - 1 / 60000, false], [104, false], [0, false]]) {
  assert.equal(reminderInWindow(new Date(now.getTime() + minutes * 60000).toISOString(), now, 'pick_reminder_2h'), expected);
}
assert.equal(reminderInWindow(deadline, new Date('2026-11-06T16:50:00Z'), 'pick_reminder_2h'), false, 'missed ticks never catch up late');

for (const [name, mutate] of [
  ['inactive', s => { s.memberships[0].is_active = false; }],
  ['missing join time', s => { delete s.memberships[0].joined_at; }],
  ['invalid join time', s => { s.memberships[0].joined_at = 'invalid'; }],
  ['late join', s => { s.memberships[0].joined_at = '2026-11-04T00:00:00Z'; }],
  ['future join', s => { s.memberships[0].joined_at = '2026-11-06T17:00:00Z'; }],
  ['eliminated despite active flag', s => { s.picks[0].status = 'eliminated'; }],
  ['no-pick history', s => { s.picks[0].status = 'no-pick'; s.picks[0].team_id = null; }],
  ['pending history', s => { s.picks[0].status = 'pending'; }],
  ['missing history', s => { s.picks = []; }],
  ['duplicate history', s => { s.picks.push({ ...s.picks[0] }); }],
  ['contradictory reason', s => { s.picks[0].reason = 'loss'; }],
  ['unknown team', s => { s.picks[0].team_id = id(99); }],
  ['winning outcome without team', s => { s.picks[0].team_id = null; }],
  ['missing earlier round', s => { s.rounds.shift(); }],
  ['duplicate earlier round', s => { s.rounds.push({ ...s.rounds[0] }); }],
  ['unfinalised history', s => { s.rounds[0].finalized_at = null; }],
  ['locked history', s => { s.rounds[0].status = 'locked'; }],
  ['future finalisation', s => { s.rounds[0].finalized_at = '2026-11-07T00:00:00Z'; }],
  ['test league', s => { s.league.is_test = true; }],
  ['completed league', s => { s.league.status = 'completed'; }],
  ['closed round', s => { s.rounds[1].status = 'locked'; }],
  ['finalised round', s => { s.rounds[1].finalized_at = initialTime; }],
  ['wrong current round', s => { s.league.current_round = 3; }],
  ['wrong league', s => { s.rounds[1].league_id = id(99); }],
]) {
  const s = snapshot(); mutate(s); assert.equal(candidates(s).length, 0, name);
}
for (const status of ['pending', 'through', 'eliminated', 'no-pick', 'unknown']) {
  const s = snapshot(); s.picks.push({ round_id: id(3), player_id: id(10), team_id: null, status });
  assert.equal(candidates(s).length, 0, `any current pick suppresses: ${status}`);
}
const firstRound = snapshot(); firstRound.league.current_round = 1;
firstRound.rounds = [{ ...firstRound.rounds[1], round_number: 1 }]; firstRound.picks = [];
assert.equal(candidates(firstRound).length, 1, 'first round needs no previous pick');
const rendered = renderServiceEmail(candidates(snapshot())[0], 'https://example.test', { includeTelegram: true, includeRolloverInvitation: true });
assert.equal(rendered.subject, 'Your FCC pick closes in 2 hours ⚽');
assert.match(rendered.text, /Synthetic A/); assert.match(rendered.text, /Round 2/);
assert.match(rendered.text, /Friday, 6 November 2026 at 18:30/);
assert.equal(rendered.primaryCta.label, 'Make Your Pick');
assert.equal(rendered.primaryCta.url, `https://example.test/make-pick?league_id=${id(1)}`);
assert.doesNotMatch(rendered.text, /Telegram|rollover|due tomorrow/);
assert.equal(rendered.includesTelegram, false);
const summer = renderServiceEmail({ ...candidates(snapshot())[0], deadlineUtc: '2027-07-03T17:30:00Z' }, 'https://example.test');
assert.match(summer.text, /18:30/, 'British Summer Time');

const db = new PGlite();
const originalFetch = globalThis.fetch;
let checks = 0;
try {
  globalThis.fetch = async () => { throw Error('Real network access forbidden in synthetic reminder tests'); };
  await db.exec(`create role anon; create role authenticated; create role service_role; create schema auth;
    create table auth.users(id uuid primary key);
    create table leagues(id uuid primary key,name text,status text,current_round integer,is_test boolean,deleted_at timestamptz);
    create table rounds(id uuid primary key,league_id uuid,round_number integer,status text,pick_deadline_utc timestamptz,finalized_at timestamptz);
    create table memberships(id uuid primary key default gen_random_uuid(),league_id uuid,player_id uuid,is_active boolean,joined_at timestamptz);
    create table teams(id uuid primary key,league_id uuid,name text);
    create table picks(id uuid primary key default gen_random_uuid(),league_id uuid,round_id uuid,player_id uuid,team_id uuid,status text,reason text,created_at timestamptz);
    create table marketing_preferences(user_id uuid,marketing_opt_in boolean,consented_email text,updated_at timestamptz,latest_event_id uuid);
    insert into auth.users values('${id(10)}'),('${id(11)}');
    insert into leagues values('${id(1)}','Synthetic A','active',2,false,null);
    insert into rounds values('${id(2)}','${id(1)}',1,'completed','2026-10-31T11:00Z','2026-11-03T09:00Z'),
      ('${id(3)}','${id(1)}',2,'upcoming','${deadline}',null);
    insert into memberships(league_id,player_id,is_active,joined_at) values('${id(1)}','${id(10)}',true,'2026-10-25T12:00Z');
    insert into teams values('${id(20)}','${id(1)}','Synthetic FC');
    insert into picks(league_id,round_id,player_id,team_id,status,reason,created_at)
      values('${id(1)}','${id(2)}','${id(10)}','${id(20)}','through',null,'2026-10-25T12:01Z');`);
  const setNow = async value => {
    now = new Date(value);
    await db.query("select set_config('fcc_test.now', $1, false)", [now.toISOString()]);
  };
  await setNow(initialTime);
  // Inject the fake clock only into the disposable test DB's function definitions.
  const migrate = async file => db.exec((await readFile(file, 'utf8')).replaceAll('clock_timestamp()', "current_setting('fcc_test.now')::timestamptz"));
  await migrate('sql/2026-09-28-service-email-deliveries.sql');
  await migrate('sql/2026-10-26-service-email-retries.sql');
  await db.exec(`insert into service_email_deliveries(league_id,round_id,player_id,event_type,outcome,status,provider_message_id,sent_at)
    values('${id(1)}','${id(2)}','${id(10)}','round_result','through','sent','synthetic-old-result','2026-11-03T10:00Z');`);
  const sentBefore = await db.query('select to_jsonb(d) value from service_email_deliveries d');
  const competitionState = async () => JSON.stringify((await db.query(`select jsonb_build_object(
    'memberships',(select jsonb_agg(m) from memberships m), 'picks',(select jsonb_agg(p) from picks p),
    'rounds',(select jsonb_agg(r) from rounds r), 'leagues',(select jsonb_agg(l) from leagues l)) value`)).rows);
  const competitionBefore = await competitionState();
  const aclBefore = (await db.query("select oid,proacl::text from pg_proc where proname in ('claim_service_email_delivery','prepare_service_email_retries') order by proname")).rows;
  await migrate('sql/2026-11-06-two-hour-pick-reminders.sql');
  assert.deepEqual((await db.query('select to_jsonb(d) value from service_email_deliveries d')).rows, sentBefore.rows);
  assert.equal(await competitionState(), competitionBefore, 'migration never changes competition records');
  assert.deepEqual((await db.query("select oid,proacl::text from pg_proc where proname in ('claim_service_email_delivery','prepare_service_email_retries') order by proname")).rows, aclBefore);

  const rpcArgs = {
    prepare_service_email_retries: [],
    claim_service_email_delivery: ['p_league_id','p_round_id','p_player_id','p_event_type','p_outcome'],
    complete_service_email_delivery: ['p_delivery_id','p_claim_token','p_provider_message_id'],
    record_service_email_failure: ['p_delivery_id','p_claim_token','p_error','p_failure'],
    release_service_email_delivery: ['p_delivery_id','p_claim_token'],
  };
  let verified = true, marketingReads = 0, beforeFinalPick = null;
  const queries = [];
  const database = {
    auth: { admin: { async getUserById(player) {
      return { data: { user: { email: `${player.slice(-3)}@example.test`, email_confirmed_at: verified ? initialTime : null } }, error: null };
    } } },
    async rpc(name, parameters = {}) {
      const values = rpcArgs[name].map(k => parameters[k]);
      const result = await db.query(`select ${name}(${values.map((_, i) => `$${i+1}`).join(',')}) value`, values);
      return { data: result.rows[0].value, error: null };
    },
    from(table) {
      if (table === 'marketing_preferences') marketingReads++;
      const values = [], filters = [], orders = [];
      let columns = '*', offset = 0, limit = 500, single = false;
      const filter = (column, op, value) => { values.push(value); filters.push(`${column} ${op} $${values.length}`); return query; };
      const result = async () => {
        if (table==='picks' && columns==='id' && beforeFinalPick) {
          const hook=beforeFinalPick; beforeFinalPick=null; await hook();
        }
        const sql = `select ${columns} from ${table}${filters.length ? ' where '+filters.join(' and ') : ''}${orders.length ? ' order by '+orders.join(',') : ''} limit ${limit} offset ${offset}`;
        queries.push({ table, sql, values: [...values] });
        const rows = JSON.parse(JSON.stringify((await db.query(sql, values)).rows));
        return { data: single ? rows[0] ?? null : rows, error: null };
      };
      const query = {
        select(c) { columns=c; return query; }, eq(c,v) { return filter(c,'=',v); },
        gte(c,v) { return filter(c,'>=',v); }, lte(c,v) { return filter(c,'<=',v); },
        is(c,v) { assert.equal(v,null); filters.push(`${c} is null`); return query; },
        not(c,op,v) { assert.equal(op,'is'); assert.equal(v,null); filters.push(`${c} is not null`); return query; },
        in(c, list) { const refs=list.map(v=>{ values.push(v); return `$${values.length}`; }); filters.push(`${c} in (${refs.join(',')})`); return query; },
        order(c) { orders.push(c); return query; }, range(a,b) { offset=a; limit=b-a+1; return query; },
        limit(n) { limit=n; return query; },
        maybeSingle() { single=true; return result(); }, then(resolve,reject) { return result().then(resolve,reject); },
      };
      return query;
    },
  };
  const real = createSupabaseServiceEmailRepository(database, { twoHourRemindersEnabled: true });
  const twoHourEvent = twoHourReminderCandidates(snapshot(), id(3), new Date(initialTime))[0];
  const event = () => ({ ...twoHourEvent });
  const sent = [], accepted = new Map();
  let failure = null, loseAcceptedResponse = false;
  const transport = { async send(message) {
    sent.push(message);
    if (failure) throw failure;
    if (!accepted.has(message.idempotencyKey)) accepted.set(message.idempotencyKey, `synthetic-${accepted.size+1}`);
    if (loseAcceptedResponse) { loseAcceptedResponse=false; throw Error('Synthetic response lost after acceptance'); }
    return { id: accepted.get(message.idempotencyKey) };
  } };
  const run = (overrides = {}) => processServiceEmails({ enabled: true, appOrigin: 'https://example.test', now,
    clock: () => now, repository: real, transport, ...overrides });
  const reset = async () => {
    await setNow(initialTime); verified=true; failure=null; loseAcceptedResponse=false; beforeFinalPick=null; marketingReads=0; sent.length=0; accepted.clear();
    await db.exec(`delete from service_email_deliveries where event_type<>'round_result'; delete from service_email_provider_state;
      delete from picks where round_id='${id(3)}'; update memberships set is_active=true;
      update rounds set status='upcoming',finalized_at=null,pick_deadline_utc='${deadline}' where id='${id(3)}';`);
  };
  const addPick = () => db.query(`insert into picks(league_id,round_id,player_id,team_id,status,created_at)
    values($1,$2,$3,$4,'pending',$5)`, [id(1),id(3),id(10),id(20),now.toISOString()]);
  const reminderRows = async () => (await db.query("select * from service_email_deliveries where event_type='pick_reminder_2h'")).rows;

  assert.equal((await createSupabaseServiceEmailRepository(database).discover(now)).candidates.length, 0, 'new event defaults off');
  let discovered = (await real.discover(now)).candidates;
  assert.equal(discovered.length, 1); assert.equal(discovered[0].eventType, 'pick_reminder_2h');
  let summary = await run(); assert.equal(summary.twoHourRemindersSent, 1); assert.equal(summary.resultsSent, 0);
  assert.equal(marketingReads, 0); assert.equal(sent.length, 1);
  await run(); assert.equal(sent.length, 1, 'repeat scheduler ticks cannot resend'); checks++;
  await addPick();
  const report = await db.exec(await readFile('sql/2026-11-06-two-hour-reminder-measurement.sql','utf8'));
  const aggregate = report.flatMap(r=>r.rows).find(r=>'reminders_sent' in r);
  assert.equal(Number(aggregate.reminders_sent), 1); assert.equal(Number(aggregate.subsequently_picked), 1);

  await reset(); await Promise.all([run(),run()]); assert.equal(sent.length, 1, 'concurrent ticks share SQL claim'); checks++;
  await reset(); verified=false; await run(); assert.equal(sent.length, 0); assert.equal((await reminderRows()).length, 0); checks++;
  await reset(); await addPick(); await run(); assert.equal(sent.length, 0); checks++;
  await reset();
  await run({ repository: { ...real, async discover(...args) { const d=await real.discover(...args); await addPick(); return d; } } });
  assert.equal(sent.length, 0, 'pick arriving after discovery is blocked by atomic claim'); checks++;
  await reset();
  await run({ repository: { ...real, async claim(c) { const claim=await real.claim(c); if(claim) await addPick(); return claim; } } });
  assert.equal(sent.length, 0, 'pick arriving after claim is blocked by final eligibility read'); checks++;
  await reset(); beforeFinalPick=addPick;
  await run(); assert.equal(sent.length,0,'pick arriving during snapshot reads is caught by targeted final lookup'); checks++;
  await reset(); beforeFinalPick=()=>db.query(`insert into picks(league_id,round_id,player_id,team_id,status,created_at)
    values($1,$2,$3,$4,'pending',$5)`,[id(999),id(3),id(10),id(20),now.toISOString()]);
  await run(); assert.equal(sent.length,0,'even a contradictory league_id cannot hide a current-round pick'); checks++;
  await reset();
  await run({ repository: { ...real, async claim(c) { const claim=await real.claim(c); await db.exec('update memberships set is_active=false'); return claim; } } });
  assert.equal(sent.length, 0, 'membership changes before sending'); checks++;
  await reset();
  await run({repository:{...real,async claim(c){const claim=await real.claim(c); await db.exec(`update picks set status='eliminated',reason='loss' where round_id='${id(2)}'`);return claim;}}});
  assert.equal(sent.length,0,'progression changes after discovery suppress the reminder');
  await db.exec(`update picks set status='through',reason=null where round_id='${id(2)}'`); checks++;
  await reset();
  await run({ repository: { ...real, async recheck(c,t) { const ok=await real.recheck(c,t); await setNow('2026-11-06T16:45:00.001Z'); return ok; } } });
  assert.equal(sent.length, 0, 'clock checked again after database read');
  assert.ok((await reminderRows())[0].expired_at); checks++;

  await reset();
  await run({ repository: { ...real, async claim(c) { const claim=await real.claim(c); await db.exec(`update rounds set pick_deadline_utc='2026-11-06T19:30Z' where id='${id(3)}'`); return claim; } } });
  assert.equal(sent.length, 0, 'actual moved deadline is reread'); checks++;
  await reset(); await setNow('2026-11-06T16:29:59.999Z'); assert.equal(await real.claim(event()), null, 'SQL blocks early claim');
  await setNow('2026-11-06T16:45:00.001Z'); assert.equal(await real.claim(event()), null, 'SQL blocks late claim');
  assert.equal(sent.length, 0); checks++;

  await reset(); failure=new ResendDeliveryError('Synthetic quota',429,'daily_quota_exceeded');
  await run(); assert.equal(sent.length, 1);
  await setNow('2026-11-06T16:46Z'); failure=null;
  await run(); assert.equal(sent.length, 1); assert.equal((await reminderRows())[0].retryable, false, 'expired even during provider cooldown'); checks++;
  await reset(); failure=new ResendDeliveryError('Synthetic unavailable',503,'application_error');
  await run(); await setNow('2026-11-06T16:40Z'); await run(); assert.equal(sent.length, 1, 'backoff observed');
  await setNow('2026-11-06T16:45Z'); failure=null; await run(); assert.equal(sent.length, 2, 'inclusive 105-minute retry');
  assert.equal(sent[0].idempotencyKey,sent[1].idempotencyKey); checks++;
  await reset(); loseAcceptedResponse=true; await run(); await setNow('2026-11-06T16:45Z'); await run();
  assert.equal(sent.length,2); assert.equal(accepted.size,1,'uncertain acceptance deduplicated by stable key'); checks++;
  await reset(); failure=new ResendDeliveryError('Synthetic invalid',422,'validation_error');
  await run(); await setNow('2026-11-06T16:45Z'); await run(); assert.equal(sent.length,1,'permanent errors never retried'); checks++;
  await reset();
  await run({ repository:{...real,async complete(){throw Error('Synthetic ledger completion failure');}} });
  await run(); assert.equal(sent.length,1); assert.ok((await reminderRows())[0].provider_message_id,'known acceptance not resent'); checks++;
  await reset(); failure=Error('Synthetic uncertain response'); await run();
  await setNow('2026-11-06T16:45Z');
  const uncertainClaim=await real.claim(event()); assert.ok(uncertainClaim); await addPick();
  await real.release(uncertainClaim); assert.equal((await reminderRows())[0].retryable,false);
  await run(); assert.equal(sent.length,1,'submitted pick suppresses even an uncertain retry'); checks++;

  await reset();
  // Separate league, same player, different deadline. Day-before event has its own key too.
  await db.exec(`insert into leagues values('${id(101)}','Synthetic B','upcoming',1,false,null),('${id(201)}','Synthetic C','upcoming',1,false,null);
    insert into rounds values('${id(103)}','${id(101)}',1,'upcoming','2026-11-06T19:30Z',null),
      ('${id(203)}','${id(201)}',1,'upcoming','2026-11-07T16:30Z',null);
    insert into memberships(league_id,player_id,is_active,joined_at) values
      ('${id(101)}','${id(10)}',true,'2026-10-25T12:00Z'),('${id(201)}','${id(10)}',true,'2026-10-25T12:00Z');`);
  summary=await run(); assert.equal(summary.twoHourRemindersSent,1); assert.equal(summary.remindersSent,1,'day-before still sends');
  await setNow('2026-11-06T17:30Z'); summary=await run(); assert.equal(summary.twoHourRemindersSent,1);
  assert.equal((await reminderRows()).length,2); assert.equal(new Set(sent.map(m=>m.idempotencyKey)).size,3); checks++;
  await db.exec(`update leagues set deleted_at=now() where id='${id(101)}'`);
  assert.equal((await real.discover(now)).candidates.filter(c=>c.eventType==='pick_reminder_2h').length,0,'soft-deleted leagues excluded');

  // Discovery uses the fresh post-lifecycle clock only for the new event.
  await reset(); const oldInvocation=new Date('2026-11-06T15:00Z');
  const fresh=(await real.discover(oldInvocation,now)).candidates;
  assert.ok(fresh.some(c=>c.eventType==='pick_reminder_2h'&&c.leagueId===id(1))); checks++;
  summary=await run({now:oldInvocation}); assert.equal(summary.twoHourRemindersSent,1,'processor passes fresh discovery time');

  // Existing result claims still work after the additive migration, independently of reminders.
  const oldResult={...event(),roundId:id(2),eventType:'round_result',outcome:'through',playerId:id(11)};
  const oldClaim=await real.claim(oldResult); assert.ok(oldClaim);
  await real.complete(oldClaim,'synthetic-existing-result'); assert.equal(await real.claim(oldResult),null);
  await assert.rejects(()=>real.claim({...event(),outcome:'through'}),/Invalid service email delivery/);
  await assert.rejects(()=>db.query(`insert into service_email_deliveries(league_id,round_id,player_id,event_type,outcome,status)
    values($1,$2,$3,'pick_reminder_2h','through','failed')`,[id(1),id(3),id(11)]),/check constraint/); checks++;

  // Page through more than 500 memberships and prior picks without sending them.
  const extra=Array.from({length:501},(_,i)=>id(1000+i));
  await db.exec(`insert into auth.users values ${extra.map(p=>`('${p}')`).join(',')};
    insert into memberships(league_id,player_id,is_active,joined_at) values
      ${extra.map(p=>`('${id(1)}','${p}',true,'2026-10-25T12:00Z')`).join(',')};
    insert into picks(league_id,round_id,player_id,team_id,status,reason,created_at) values
      ${extra.map(p=>`('${id(1)}','${id(2)}','${p}','${id(20)}','through',null,'2026-10-25T12:01Z')`).join(',')};`);
  assert.equal((await real.discover(now)).candidates.filter(c=>c.eventType==='pick_reminder_2h').length,502);
  assert.ok(queries.some(q=>q.table==='memberships'&&q.sql.includes('offset 500'))); checks++;
  await db.exec('set role authenticated');
  await assert.rejects(()=>db.query('select prepare_service_email_retries()'),/permission denied/);
  await assert.rejects(()=>db.query('select claim_service_email_delivery($1,$2,$3,$4,$5)',[id(1),id(3),id(10),'pick_reminder_2h',null]),/permission denied/);
  await db.exec('reset role');
  assert.ok(queries.some(q=>q.table==='rounds'&&q.values.includes('2026-11-06T18:15:00.000Z')),'discovery uses the 105-minute lower boundary');
} finally {
  globalThis.fetch=originalFetch;
  await db.close();
}
console.log(`PASS: two-hour timing/progression/template cases and ${checks} database/processor scenarios; synthetic only, no real emails`);
