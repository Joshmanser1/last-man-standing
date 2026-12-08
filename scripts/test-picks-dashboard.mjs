import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const source = await readFile('sql/content-growth-weekly-snapshot.sql', 'utf8');
assert.doesNotMatch(source, /\b(insert|update|delete|truncate|alter|create|drop|grant|revoke|call)\b/i);
const baseline = source.replace(/, dashboard_mapped_rounds as \([\s\S]*?(?=, email_counts as \()/, '')
  .replace(/  'picks_dashboard', jsonb_build_object\([\s\S]*?(?=  'service_emails',)/, '');
const identifier = number => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const roundId = league => identifier(league * 1000);
const teamId = (league, club) => identifier(league * 100 + club);
const clubCode = club => `T${String(club).padStart(2, '0')}`;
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
  const seedLeague = async (league, options = {}) => {
    await db.query('insert into leagues values($1,$2,$3,$4,$5,$6,$7,$8)',
      [identifier(league), options.name ?? `Competition ${league}`, options.code ?? `CODE${league}`,
        options.leagueStatus ?? 'active', options.round ?? 1, options.gameweek ?? 9, options.test ?? false, options.deleted ?? null]);
    await db.query('insert into rounds values($1,$2,$3,$4,$5,$6)',
      [roundId(league), identifier(league), options.round ?? 1, options.status ?? 'locked',
        options.deadline ?? '2026-10-31T10:00Z', options.finalised ?? null]);
    for (let club = 1; club <= 20; club++) await db.query('insert into teams values($1,$2,$3,$4,$5)',
      [teamId(league, club), identifier(league), `Club ${club}`, clubCode(club), club === 1
        ? 'https://assets.example.test/club-1.svg' : `https://via.placeholder.com/96?text=${clubCode(club)}`]);
  };
  const member = async (league, player, active = true) => db.query("insert into memberships values($1,$2,$3,'2026-10-01T12:00Z')",
    [identifier(league), identifier(10000 + player), active]);
  const pick = async (league, player, club, status = 'pending', reason = null, selectedRound = roundId(league)) =>
    db.query('insert into picks(league_id,round_id,player_id,team_id,status,reason) values($1,$2,$3,$4,$5,$6)',
      [identifier(league), selectedRound, identifier(10000 + player), club ? teamId(league, club) : null, status, reason]);
  const snapshot = async (at = '2026-10-31T12:00:00Z') => {
    const time = `timestamptz '${at}'`;
    await db.exec('begin read only');
    try {
      const current = (await db.query(source.replaceAll('statement_timestamp()', time))).rows[0].fcc_content_growth_snapshot;
      const { picks_dashboard: dashboard, ...unchanged } = current;
      assert.deepEqual(unchanged, (await db.query(baseline.replaceAll('statement_timestamp()', time))).rows[0].fcc_content_growth_snapshot,
        'all existing fields, Survival Index and MARKPL/MARKV2 calculations are unchanged');
      assert.doesNotMatch(JSON.stringify(dashboard), /player_id|@example\.test|provider-secret/);
      assert.ok(!JSON.stringify(dashboard).includes(identifier(10001)));
      return dashboard;
    } finally { await db.exec('rollback'); }
  };
  const competition = (dashboard, league) => dashboard.competitions.find(row => row.league_id === identifier(league));
  const club = (dashboard, number) => dashboard.teams.find(row => row.code === clubCode(number));
  const comparison = (dashboard, week) => dashboard.classified_results_comparison.find(row => row.gameweek === week);

  await seedLeague(1, { gameweek: 8, code: 'MARKPL', leagueStatus: 'completed', status: 'completed',
    deadline: '2026-10-24T10:00Z', finalised: '2026-10-26T12:00Z' });
  await seedLeague(2, { code: 'MARKV2' });
  await seedLeague(3, { deadline: '2026-10-31T10:30Z' });
  await seedLeague(4, { status: 'upcoming', deadline: '2026-10-31T14:00Z' });
  await seedLeague(5, { status: 'upcoming', deadline: '2026-10-31T09:00Z' });
  await seedLeague(6, { deadline: '2026-10-31T15:00Z' });
  await seedLeague(7);
  await seedLeague(8);
  await seedLeague(9, { test: true });
  await seedLeague(10, { name: 'Internal sandbox' });
  await seedLeague(11, { round: 2, gameweek: 8, deadline: '2026-10-31T10:45Z' });
  await seedLeague(12, { gameweek: 10, status: 'upcoming', deadline: '2026-11-07T10:00Z' });
  await seedLeague(13, { deleted: '2026-10-30T12:00Z' });
  await member(1, 1); await pick(1, 1, 1, 'through');
  await member(1, 2, false); await pick(1, 2, 2, 'eliminated', 'loss');
  await member(2, 1); await pick(2, 1, 1);
  await member(2, 2); await pick(2, 2, 2);
  await member(2, 3, false); await pick(2, 3, null, 'no-pick', 'no-pick');
  await member(3, 1); await pick(3, 1, 1);
  await member(3, 4); await pick(3, 4, 3);
  await member(3, 5, false); await pick(3, 5, 5, 'no-pick', 'no-pick');
  for (const league of [4, 5, 6, 9, 10, 13]) {
    await member(league, 500 + league); await pick(league, 500 + league, league === 5 ? 19 : 20);
  }
  await member(7, 70); await pick(7, 70, 1); await pick(7, 70, 2);
  await member(8, 80, false);
  await db.query("insert into rounds values($1,$2,1,'completed','2026-10-24T10:00Z','2026-10-26T12:00Z')",
    [identifier(11001), identifier(11)]);
  await member(11, 110, false); await pick(11, 110, 2, 'eliminated', 'loss', identifier(11001));
  await member(11, 111, false); await pick(11, 111, 1, 'through', null, identifier(11001));

  let dashboard = await snapshot();
  assert.equal(dashboard.gameweek, 9); assert.match(dashboard.status, /^partial:/);
  assert.equal(dashboard.coverage.matching_competitions, 8);
  assert.equal(dashboard.coverage.included_competitions, 4);
  assert.equal(dashboard.coverage.withheld_rounds, 3);
  assert.equal(dashboard.coverage.invalid_locked_rounds_excluded, 1);
  assert.equal(dashboard.coverage.potentially_eligible_missing_records, 2, 'absent records are unknown and prior eliminations are not re-entered');
  assert.equal(dashboard.totals.valid_locked_selections, 4);
  assert.equal(dashboard.totals.unique_players_with_selections, 3);
  assert.equal(dashboard.totals.recorded_missed_pick_entries, 2);
  assert.equal(dashboard.totals.unique_players_missed_pick, 2);
  assert.equal(dashboard.totals.pending_result_selections, 4);
  assert.equal(dashboard.teams.length, 20); assert.equal(dashboard.teams[0].code, 'T01');
  assert.equal(club(dashboard, 1).selections, 2); assert.equal(club(dashboard, 1).selection_share_pct, 50);
  assert.equal(club(dashboard, 2).selection_share_pct, 25);
  assert.equal(club(dashboard, 5).selections, 0, 'legacy no-pick team ID excluded');
  assert.equal(club(dashboard, 19).selections, 0); assert.equal(club(dashboard, 20).selections, 0, 'unlocked/future/excluded picks never enter totals');
  assert.equal(club(dashboard, 1).badge_url, 'https://assets.example.test/club-1.svg');
  assert.equal(club(dashboard, 2).badge_url, null);
  for (const league of [4, 5, 6]) {
    assert.match(competition(dashboard, league).cohort_status, /^withheld:/);
    assert.equal(competition(dashboard, league).valid_locked_selections, null);
    assert.equal(competition(dashboard, league).recorded_missed_pick_entries, null);
    assert.equal(competition(dashboard, league).teams, null);
  }
  assert.equal(competition(dashboard, 7).teams, null, 'duplicate round withheld in full');
  assert.equal(competition(dashboard, 2).teams[0].selection_share_pct, 50);
  assert.equal(competition(dashboard, 8).recorded_missed_pick_entries, 0, 'missing rows are not invented no-pick outcomes');
  assert.equal(competition(dashboard, 2).classified_cohort_status, 'awaiting_round_completion');
  assert.equal(comparison(dashboard, 9).classified_resolved_selections_in_locked_cohort, 0);
  assert.equal(comparison(dashboard, 9).valid_locked_rounds_not_yet_in_classified_cohort, 4);
  assert.equal(comparison(dashboard, 8).is_survival_index_gameweek, true);

  dashboard = await snapshot('2026-10-31T08:00:00Z');
  assert.equal(dashboard.gameweek, 9); assert.equal(dashboard.status, 'awaiting_locked_rounds');
  assert.equal(dashboard.totals.valid_locked_selections, 0); assert.deepEqual(dashboard.teams, []);
  assert.ok(dashboard.competitions.every(row => row.teams === null));
  dashboard = await snapshot('2026-10-31T10:00:00Z');
  assert.equal(dashboard.totals.valid_locked_selections, 2, 'exact deadline is passed only for already locked rounds');
  assert.equal(competition(dashboard, 3).teams, null, 'later competition remains sealed');

  await db.exec(`update teams set code=null where id='${teamId(3, 3)}';`);
  dashboard = await snapshot(); assert.equal(dashboard.totals.valid_locked_selections, 4);
  assert.equal(dashboard.totals.unmapped_team_selections, 1);
  assert.ok(dashboard.teams.every(row => row.selection_share_pct === null));
  assert.ok(competition(dashboard, 3).teams.every(row => row.selection_share_pct === null));
  await db.exec(`update teams set code='T03' where id='${teamId(3, 3)}';`);

  await db.exec(`update rounds set status='completed' where id='${roundId(8)}';`);
  dashboard = await snapshot();
  assert.equal(competition(dashboard, 8).classified_cohort_status, 'missing_finalisation_marker');
  assert.equal(comparison(dashboard, 9).completed_locked_rounds_without_finalisation_marker, 1);
  await db.exec(`update rounds set status='locked' where id='${roundId(8)}';
    delete from picks where league_id in ('${identifier(2)}','${identifier(3)}') and status='pending';`);
  dashboard = await snapshot(); assert.equal(dashboard.totals.valid_locked_selections, 0);
  assert.equal(dashboard.totals.recorded_missed_pick_entries, 2);
  assert.ok(dashboard.teams.every(row => row.selection_share_pct === null), 'zero selection denominator never produces invented shares');
  await pick(2, 1, 1); await pick(2, 2, 2); await pick(3, 1, 1); await pick(3, 4, 3);

  await db.exec(`update picks set status=case when team_id='${teamId(2, 1)}' then 'through' else 'eliminated' end,
    reason=case when team_id='${teamId(2, 1)}' then null else 'loss' end
    where league_id='${identifier(2)}' and status='pending';
    update rounds set status='completed',finalized_at='2026-11-01T18:00Z' where id='${roundId(2)}';`);
  dashboard = await snapshot('2026-11-02T12:00:00Z');
  assert.equal(dashboard.totals.valid_locked_selections, 5, 'newly locked future-deadline round is eligible only after that deadline');
  assert.equal(comparison(dashboard, 9).classified_resolved_selections_in_locked_cohort, 2);
  assert.equal(comparison(dashboard, 9).pending_result_selections, 3, 'late finalisation is explicit');
  assert.equal(comparison(dashboard, 9).is_survival_index_gameweek, true);

  await db.exec(`update picks set status='through',reason=null where league_id='${identifier(3)}' and status='pending';
    update rounds set status='completed',finalized_at='2026-11-02T13:00Z' where id='${roundId(3)}';
    update leagues set status='completed' where id in (${[2, 3, 4, 5, 6, 7, 8, 11].map(league => `'${identifier(league)}'`).join(',')});`);
  dashboard = await snapshot('2026-11-02T14:00:00Z');
  assert.equal(dashboard.gameweek, 10, 'moves to next current upcoming deadline without editing gameweeks');
  assert.equal(dashboard.status, 'awaiting_locked_rounds');
  assert.equal(comparison(dashboard, 9).classified_resolved_selections_in_locked_cohort, 4);
  assert.equal(comparison(dashboard, 9).is_dashboard_gameweek, false);
  assert.equal(comparison(dashboard, 9).is_survival_index_gameweek, true);
  assert.equal(comparison(dashboard, 10).is_dashboard_gameweek, true);

  await db.exec('alter table teams drop column logo_url; update leagues set fpl_start_event=null');
  dashboard = await snapshot(); assert.match(dashboard.status, /^unavailable:/);
  assert.equal(dashboard.gameweek, null); assert.equal(dashboard.totals, null); assert.deepEqual(dashboard.teams, []);
  console.log('PASS: locked/deadline gating, sealed competition breakdowns, gameweek selection, pending/resolved picks, no-picks, duplicates, missing records, shares, badges, account deduplication, late finalisation, cohort differences, privacy and all existing outputs unchanged.');
} finally { await db.close(); }
