import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const source = await readFile('sql/content-growth-weekly-snapshot.sql', 'utf8');
assert.doesNotMatch(source, /\b(insert|update|delete|truncate|alter|create|drop|grant|revoke|call)\b/i);
const sql = source.replaceAll('statement_timestamp()', "timestamptz '2026-10-29T12:00:00Z'");
const legacy = sql.replace(/, index_rounds as \([\s\S]*?(?=, email_counts as \()/, '')
  .replace(/  'survival_index', jsonb_build_object\([\s\S]*?(?=  'service_emails',)/, '');
const identifier = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const clubCode = number => `T${String(number).padStart(2, '0')}`;
const teamId = (league, club) => identifier(league * 100 + club);
const roundId = league => identifier(league * 1000);
const db = new PGlite();
try {
  await db.exec(`create table leagues(id uuid primary key,name text,join_code text,status text,current_round integer,
      fpl_start_event integer,is_test boolean,deleted_at timestamptz);
    create table rounds(id uuid primary key,league_id uuid,round_number integer,status text,pick_deadline_utc timestamptz,finalized_at timestamptz);
    create table memberships(league_id uuid,player_id uuid,is_active boolean,joined_at timestamptz);
    create table teams(id uuid primary key,league_id uuid,name text,code text,logo_url text);
    create table picks(id uuid default gen_random_uuid(),league_id uuid,round_id uuid,player_id uuid,team_id uuid,status text,reason text);
    create table fixtures(round_id uuid,home_team_id uuid,away_team_id uuid,kickoff_utc timestamptz,result text,winning_team_id uuid);
    create table service_email_deliveries(league_id uuid,event_type text,status text,created_at timestamptz,sent_at timestamptz);`);
  const seedLeague = async (league, gameweek, options = {}) => {
    await db.query('insert into leagues values($1,$2,$3,$4,1,$5,$6,null)',
      [identifier(league), options.name ?? `Competition ${league}`, options.code ?? `CODE${league}`,
        options.upcoming ? 'upcoming' : 'active', gameweek, options.test ?? false]);
    await db.query("insert into rounds values($1,$2,1,$3,'2026-10-24T12:00Z',$4)",
      [roundId(league), identifier(league), options.upcoming ? 'upcoming' : options.locked ? 'locked' : 'completed',
        options.upcoming || options.locked ? null : '2026-10-26T12:00Z']);
    for (let club = 1; club <= 20; club++) await db.query('insert into teams values($1,$2,$3,$4,$5)',
      [teamId(league, club), identifier(league), `Club ${club}`, clubCode(club), club === 1
        ? 'https://assets.example.test/club-1.svg' : `https://via.placeholder.com/96?text=${clubCode(club)}`]);
    for (let fixture = 0; fixture < (options.fixtures ?? 10); fixture++) {
      const home = fixture * 2 + 1, away = home + 1;
      await db.query("insert into fixtures values($1,$2,$3,'2026-10-25T15:00Z',$4,$5)",
        [roundId(league), teamId(league, home), teamId(league, away), fixture === 1 ? 'draw' : 'home_win',
          fixture === 1 ? null : teamId(league, home)]);
    }
  };
  const addPick = async (league, player, club, status, reason = null) => {
    await db.query("insert into memberships values($1,$2,$3,'2026-10-01T12:00Z')",
      [identifier(league), identifier(10000 + player), status === 'through']);
    await db.query('insert into picks(league_id,round_id,player_id,team_id,status,reason) values($1,$2,$3,$4,$5,$6)',
      [identifier(league), roundId(league), identifier(10000 + player), club ? teamId(league, club) : null, status, reason]);
  };
  const snapshot = async () => {
    await db.exec('begin read only');
    try {
      const current = (await db.query(sql)).rows[0].fcc_content_growth_snapshot;
      const { survival_index: index, picks_dashboard: dashboard, ...unchanged } = current;
      assert.deepEqual(unchanged, (await db.query(legacy)).rows[0].fcc_content_growth_snapshot,
        'every pre-existing snapshot field, including MARK overlap, is unchanged');
      assert.doesNotMatch(JSON.stringify(current), /player_id|@example\.test|provider-secret/);
      assert.ok(!JSON.stringify(current).includes(identifier(10001)), 'player IDs are not output');
      return index;
    } finally { await db.exec('rollback'); }
  };
  const allClubs = index => Object.values(index.groups).flat();
  const findClub = (index, number) => allClubs(index).find(club => club.code === clubCode(number));
  const assertNoPercentages = index => assert.ok(allClubs(index).every(club => club.selection_share_pct === null));
  const restoreFixtures = async () => {
    await db.exec(`update fixtures set result='home_win', winning_team_id=home_team_id
      where home_team_id in ('${teamId(1, 5)}','${teamId(3, 5)}');`);
  };

  await seedLeague(1, 8, { code: 'MARKPL' });
  await seedLeague(2, 9, { code: 'MARKV2', upcoming: true });
  await seedLeague(3, 8);
  await seedLeague(4, 8, { test: true });
  await seedLeague(5, 8, { name: 'Internal sandbox' });
  await seedLeague(7, 10, { locked: true });
  await addPick(1, 1, 1, 'through');
  await addPick(1, 2, 2, 'eliminated', 'loss');
  await addPick(1, 3, 3, 'eliminated', 'draw');
  await addPick(1, 4, null, 'no-pick', 'no-pick');
  await addPick(3, 1, 1, 'through');
  await addPick(3, 5, 2, 'eliminated', 'loss');
  await addPick(3, 6, 4, 'eliminated', 'draw');
  await addPick(3, 7, 5, 'no-pick', 'no-pick');
  for (const league of [4, 5, 7]) await addPick(league, 99, 1, 'through');
  await db.query("insert into memberships values($1,$2,true,'2026-10-28T12:00Z')", [identifier(2), identifier(10001)]);
  await db.exec(`insert into fixtures select * from fixtures where round_id='${roundId(1)}' and home_team_id='${teamId(1, 1)}';`);

  let index = await snapshot();
  assert.equal(index.status, 'available'); assert.equal(index.gameweek, 8);
  assert.equal(index.coverage.unique_fixtures, 10); assert.equal(index.coverage.stored_fixture_copies, 21);
  assert.equal(index.coverage.eligible_finalised_rounds, 2); assert.equal(allClubs(index).length, 20);
  assert.equal(index.groups.won.length, 9); assert.equal(index.groups.drew.length, 2); assert.equal(index.groups.lost.length, 9);
  assert.equal(index.groups.pending_unavailable.length, 0);
  assert.equal(index.totals.recorded_resolved_team_selections, 6);
  assert.equal(index.totals.verified_resolved_team_selections, 6);
  assert.equal(index.totals.survived_selections, 2); assert.equal(index.totals.eliminated_selections, 4);
  assert.equal(index.totals.no_pick_eliminations, 2); assert.equal(index.totals.unique_accounts_with_team_selections, 5);
  assert.equal(findClub(index, 1).resolved_selections, 2); assert.equal(findClub(index, 1).selection_share_pct, 33.33);
  assert.equal(findClub(index, 1).badge_url, 'https://assets.example.test/club-1.svg');
  assert.equal(findClub(index, 2).badge_url, null, 'placeholder logos are not club badges');
  assert.equal(findClub(index, 3).selection_share_pct, 16.67);
  assert.equal(findClub(index, 5).resolved_selections, 0, 'legacy no-pick team IDs do not assign missing picks to clubs');
  assert.equal(findClub(index, 5).selection_share_pct, 0, 'known zero share with positive denominator');

  await seedLeague(6, 9, { fixtures: 8 }); await addPick(6, 20, 1, 'through');
  index = await snapshot(); assert.equal(index.gameweek, 8);
  assert.equal(index.coverage.newer_incomplete_gameweeks, 1, 'prefer latest complete week over newer partial week');
  await db.exec(`update fixtures set result='not_set',winning_team_id=null
    where home_team_id in ('${teamId(1, 5)}','${teamId(3, 5)}');`);
  index = await snapshot(); assert.equal(index.gameweek, 9); assert.match(index.status, /^incomplete:/);
  assert.equal(index.fixtures_fully_confirmed, false); assert.equal(index.groups.pending_unavailable.length, 4);
  assertNoPercentages(index);
  await db.exec(`update rounds set finalized_at=null where id='${roundId(6)}';`);
  index = await snapshot(); assert.equal(index.gameweek, 8); assert.equal(index.groups.pending_unavailable.length, 2);
  assertNoPercentages(index);

  await restoreFixtures();
  await db.exec(`update fixtures set result='away_win',winning_team_id=away_team_id where home_team_id='${teamId(3, 5)}';`);
  index = await snapshot(); assert.equal(index.groups.pending_unavailable.length, 2, 'conflicting copies cannot choose an arbitrary winner');
  assertNoPercentages(index);
  await restoreFixtures();
  await db.exec(`update fixtures set kickoff_utc='2026-10-26T15:00Z' where home_team_id='${teamId(3, 5)}';`);
  index = await snapshot(); assert.equal(index.fixtures_fully_confirmed, false, 'conflicting fixture dates require review');
  await db.exec("update fixtures set kickoff_utc='2026-10-25T15:00Z'");
  await db.exec(`update fixtures set kickoff_utc=null where home_team_id='${teamId(3, 5)}';`);
  index = await snapshot(); assert.equal(index.fixtures_fully_confirmed, false, 'missing fixture dates cannot verify completion');
  await db.exec("update fixtures set kickoff_utc='2026-10-25T15:00Z'");

  await db.exec(`update picks set status='through',reason=null where league_id='${identifier(3)}' and team_id='${teamId(3, 2)}';`);
  index = await snapshot(); assert.equal(index.fixtures_fully_confirmed, true);
  assert.match(index.status, /^unavailable:/); assert.equal(index.totals.unverified_team_selections, 1);
  assertNoPercentages(index);
  await db.exec(`update picks set status='eliminated',reason='loss' where league_id='${identifier(3)}' and team_id='${teamId(3, 2)}';`);
  await addPick(1, 88, 1, 'pending');
  index = await snapshot(); assert.equal(index.coverage.eligible_finalised_rounds, 1);
  assert.equal(index.totals.verified_resolved_team_selections, 3, 'invalid completed rounds excluded in full');
  await db.exec(`delete from picks where player_id='${identifier(10088)}'; delete from memberships where player_id='${identifier(10088)}';`);

  await db.exec(`insert into fixtures values('${roundId(1)}','${teamId(1, 1)}','${teamId(1, 3)}','2026-10-25T15:00Z','home_win','${teamId(1, 1)}');`);
  index = await snapshot(); assert.equal(index.coverage.unique_fixtures, 11);
  assert.equal(index.fixtures_fully_confirmed, false); assertNoPercentages(index);
  await db.exec(`delete from fixtures where home_team_id='${teamId(1, 1)}' and away_team_id='${teamId(1, 3)}';`);

  await db.exec("delete from picks where status <> 'no-pick'");
  index = await snapshot(); assert.equal(index.status, 'available');
  assert.equal(index.totals.recorded_resolved_team_selections, 0); assert.equal(index.totals.no_pick_eliminations, 2);
  assert.ok(allClubs(index).every(club => club.resolved_selections === 0)); assertNoPercentages(index);
  await db.exec(`update teams set code=null where id in ('${teamId(1, 20)}','${teamId(3, 20)}');`);
  index = await snapshot(); assert.equal(index.coverage.clubs, 19); assert.equal(index.fixtures_fully_confirmed, false);
  assertNoPercentages(index);
  await db.exec('alter table teams drop column logo_url');
  index = await snapshot(); assert.ok(allClubs(index).every(club => club.badge_url === null), 'optional badge column can be absent');
  await db.exec('update leagues set fpl_start_event=null');
  index = await snapshot(); assert.match(index.status, /^unavailable:/); assert.equal(index.gameweek, null);
  assert.equal(index.totals, null); assert.equal(allClubs(index).length, 0);
  console.log('PASS: Survival Index read-only SQL, all 20 clubs, W/D/L, fixture deduplication/conflicts, no-picks, zero denominators, exclusions, incomplete data, badges, privacy and every legacy output unchanged.');
} finally { await db.close(); }
