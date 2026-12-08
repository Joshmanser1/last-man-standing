with report_window as (
  select statement_timestamp() as as_of, statement_timestamp() - interval '7 days' as since
), classified_leagues as (
  select league.*, case
    when league.deleted_at is not null then 'deleted'
    when league.is_test is true then 'test'
    when to_jsonb(league)->>'is_internal' = 'true'
      or coalesce(league.name, '') ~* '(^|[^[:alnum:]])(internal|sandbox|test|e2e|demo|staging)([^[:alnum:]]|$)'
      or coalesce(league.join_code, '') ~* '^(INTERNAL|SANDBOX|TEST|E2E|DEMO|STAGING)([0-9_-]|$)'
      then 'internal_label'
    else null end as exclusion
  from public.leagues league
), leagues as (
  select * from classified_leagues where exclusion is null
), members as (
  select membership.league_id, membership.player_id, min(membership.joined_at) as joined_at,
    bool_or(membership.is_active) as is_active, count(*) as source_rows
  from public.memberships membership join leagues on leagues.id = membership.league_id
  group by membership.league_id, membership.player_id
), rounds as (
  select round.* from public.rounds round join leagues on leagues.id = round.league_id
), round_counts as (
  select rounds.id, count(pick.id) as recorded_outcomes,
    count(distinct pick.player_id) as distinct_players,
    count(*) filter (where pick.status = 'through') as survived,
    count(*) filter (where pick.status = 'eliminated' and pick.reason = 'loss') as lost,
    count(*) filter (where pick.status = 'eliminated' and pick.reason = 'draw') as drew,
    count(*) filter (where pick.status = 'no-pick' and pick.reason = 'no-pick') as no_pick,
    count(*) filter (where pick.id is not null and (pick.league_id is distinct from rounds.league_id
      or member.player_id is null or not coalesce(
        (pick.status = 'through' and pick.team_id is not null)
        or (pick.status = 'eliminated' and pick.reason in ('loss', 'draw') and pick.team_id is not null)
        or (pick.status = 'no-pick' and pick.reason = 'no-pick'), false))) as invalid_outcomes
  from rounds left join public.picks pick on pick.round_id = rounds.id
  left join members member on member.league_id = rounds.league_id and member.player_id = pick.player_id
  group by rounds.id
), final_rounds as (
  select rounds.*, counts.recorded_outcomes, counts.survived, counts.lost, counts.drew, counts.no_pick,
    counts.lost + counts.drew + counts.no_pick as eliminated,
    round(100.0 * (counts.lost + counts.drew + counts.no_pick) / nullif(counts.recorded_outcomes, 0), 1) as eliminated_pct
  from rounds join round_counts counts on counts.id = rounds.id cross join report_window
  where rounds.status = 'completed' and rounds.finalized_at is not null
    and rounds.finalized_at <= report_window.as_of
    and counts.recorded_outcomes > 0 and counts.invalid_outcomes = 0
    and counts.recorded_outcomes = counts.distinct_players
), final_picks as (
  select pick.*, final_rounds.round_number, final_rounds.finalized_at
  from public.picks pick join final_rounds on final_rounds.id = pick.round_id
), member_results as (
  select members.*,
    exists (select 1 from final_picks pick where pick.league_id = members.league_id
      and pick.player_id = members.player_id and (pick.status = 'eliminated' or pick.status = 'no-pick')) as finalised_elimination,
    exists (select 1 from public.picks pick join rounds on rounds.id = pick.round_id
      where rounds.league_id = members.league_id and rounds.round_number = 1
        and pick.league_id = members.league_id and pick.player_id = members.player_id
        and pick.team_id is not null and pick.status <> 'no-pick') as first_round_selection
  from members
), league_metrics as (
  select leagues.id, leagues.name, leagues.join_code, leagues.status, leagues.current_round, leagues.fpl_start_event,
    count(member.player_id) as entrants,
    count(*) filter (where member.is_active) as active_memberships,
    count(*) filter (where member.is_active is false) as inactive_memberships,
    count(*) filter (where member.finalised_elimination) as finalised_eliminated_players,
    count(*) filter (where member.joined_at >= report_window.since and member.joined_at <= report_window.as_of) as joins_7d,
    count(*) filter (where member.player_id is not null and member.joined_at is null) as unknown_join_times,
    (select count(*) from rounds where rounds.league_id = leagues.id and rounds.status = 'completed'
      and rounds.finalized_at is not null) as finalised_rounds,
    first_round.id as first_round_id, first_round.pick_deadline_utc as first_deadline,
    count(*) filter (where member.player_id is not null and first_round.id is not null
      and (member.joined_at is null or member.joined_at <= first_round.pick_deadline_utc)) as first_round_entrants,
    count(*) filter (where member.first_round_selection and first_round.id is not null
      and (member.joined_at is null or member.joined_at <= first_round.pick_deadline_utc)) as first_round_pickers
  from leagues cross join report_window
  left join member_results member on member.league_id = leagues.id
  left join rounds first_round on first_round.league_id = leagues.id and first_round.round_number = 1
  group by leagues.id, leagues.name, leagues.join_code, leagues.status, leagues.current_round, leagues.fpl_start_event,
    first_round.id, first_round.pick_deadline_utc
), recent_rounds as (
  select final_rounds.* from final_rounds cross join report_window
  where final_rounds.finalized_at >= report_window.since
), recent_teams as (
  select team.code as team, team.name, count(*) as selections,
    count(distinct pick.player_id) as unique_players,
    count(*) filter (where pick.status = 'through') as survived,
    count(*) filter (where pick.status = 'eliminated') as eliminated
  from final_picks pick join recent_rounds on recent_rounds.id = pick.round_id
  join public.teams team on team.id = pick.team_id and team.league_id = pick.league_id
  where pick.team_id is not null and pick.status <> 'no-pick'
  group by team.code, team.name
), repeat_players as (
  select player_id from members group by player_id having count(distinct league_id) > 1
), mark_source as (
  select * from leagues where upper(btrim(join_code)) = 'MARKPL'
), mark_destination as (
  select * from leagues where upper(btrim(join_code)) = 'MARKV2'
), mark_reentry as (
  select count(*) as overlap,
    count(*) filter (where destination.joined_at >= source.joined_at) as chronological_reentries,
    count(*) filter (where source.joined_at is null or destination.joined_at is null) as unknown_chronology,
    count(*) filter (where destination.first_round_selection) as destination_first_round_pickers
  from member_results source join mark_source on mark_source.id = source.league_id
  join member_results destination on destination.player_id = source.player_id
  join mark_destination on mark_destination.id = destination.league_id
), index_rounds as (
  select final_rounds.*, leagues.fpl_start_event + final_rounds.round_number - 1 as gameweek
  from final_rounds join leagues on leagues.id = final_rounds.league_id
  where leagues.fpl_start_event is not null
), index_fixture_copies as (
  select index_rounds.gameweek, upper(nullif(btrim(home.code), '')) as home_code,
    upper(nullif(btrim(away.code), '')) as away_code, fixture.result, fixture.kickoff_utc,
    coalesce((fixture.result = 'home_win' and fixture.winning_team_id = fixture.home_team_id)
      or (fixture.result = 'away_win' and fixture.winning_team_id = fixture.away_team_id)
      or (fixture.result = 'draw' and fixture.winning_team_id is null), false) as valid_result
  from index_rounds join public.fixtures fixture on fixture.round_id = index_rounds.id
  left join public.teams home on home.id = fixture.home_team_id and home.league_id = index_rounds.league_id
  left join public.teams away on away.id = fixture.away_team_id and away.league_id = index_rounds.league_id
), index_fixtures as (
  select gameweek, home_code, away_code, count(*) as copies,
    case when home_code is not null and away_code is not null and home_code <> away_code
      and bool_and(valid_result) and count(distinct result) = 1
      and bool_and(kickoff_utc is not null and kickoff_utc <= (select as_of from report_window))
      and count(distinct kickoff_utc) <= 1 then min(result) else null end as confirmed_result
  from index_fixture_copies group by gameweek, home_code, away_code
), index_clubs as (
  select index_rounds.gameweek, upper(btrim(team.code)) as code, min(team.name) as name,
    min(to_jsonb(team)->>'logo_url') filter (where to_jsonb(team)->>'logo_url' ~ '^https://'
      and to_jsonb(team)->>'logo_url' !~* '(placeholder|placehold\.)') as badge_url
  from index_rounds join public.teams team on team.league_id = index_rounds.league_id
  where nullif(btrim(team.code), '') is not null
  group by index_rounds.gameweek, upper(btrim(team.code))
), index_club_results as (
  select gameweek, home_code as code, confirmed_result,
    case confirmed_result when 'home_win' then 'won' when 'away_win' then 'lost' when 'draw' then 'drew' end as outcome
  from index_fixtures
  union all
  select gameweek, away_code, confirmed_result,
    case confirmed_result when 'away_win' then 'won' when 'home_win' then 'lost' when 'draw' then 'drew' end
  from index_fixtures
), index_club_status as (
  select index_clubs.*, case when count(results.code) = 1 and count(results.confirmed_result) = 1
    then min(results.outcome) else 'pending_unavailable' end as outcome
  from index_clubs left join index_club_results results
    on results.gameweek = index_clubs.gameweek and results.code = index_clubs.code
  group by index_clubs.gameweek, index_clubs.code, index_clubs.name, index_clubs.badge_url
), index_coverage as (
  select gameweek, max(finalized_at) as latest_finalised_at,
    (select count(*) from index_clubs where index_clubs.gameweek = index_rounds.gameweek) as clubs,
    (select count(*) from index_fixtures where index_fixtures.gameweek = index_rounds.gameweek) as fixtures,
    (select count(*) from index_fixtures where index_fixtures.gameweek = index_rounds.gameweek and confirmed_result is not null) as confirmed_fixtures,
    (select count(*) from index_club_status where index_club_status.gameweek = index_rounds.gameweek and outcome <> 'pending_unavailable') as confirmed_clubs
  from index_rounds group by gameweek
), index_gameweeks as (
  select index_coverage.*, (clubs = 20 and fixtures = 10 and confirmed_fixtures = 10 and confirmed_clubs = 20) as fully_confirmed
  from index_coverage
), index_selected as (
  select * from index_gameweeks
  order by fully_confirmed desc, gameweek desc, latest_finalised_at desc limit 1
), index_selections as (
  select pick.*, upper(nullif(btrim(team.code), '')) as club_code, club.outcome as fixture_outcome
  from final_picks pick join index_rounds on index_rounds.id = pick.round_id
  join index_selected on index_selected.gameweek = index_rounds.gameweek
  left join public.teams team on team.id = pick.team_id and team.league_id = pick.league_id
  left join index_club_status club on club.gameweek = index_selected.gameweek and club.code = upper(btrim(team.code))
), index_totals as (
  select count(*) filter (where status in ('through', 'eliminated')) as resolved_team_selections,
    count(*) filter (where status = 'through') as survived,
    count(*) filter (where status = 'eliminated') as eliminated,
    count(*) filter (where status = 'no-pick') as no_pick_eliminations,
    count(distinct player_id) filter (where status in ('through', 'eliminated')) as unique_accounts_with_team_selections,
    count(*) filter (where status in ('through', 'eliminated') and not coalesce(
      (fixture_outcome = 'won' and status = 'through')
      or (fixture_outcome = 'drew' and status = 'eliminated' and reason = 'draw')
      or (fixture_outcome = 'lost' and status = 'eliminated' and reason = 'loss'), false)) as unverified_team_selections
  from index_selections
), index_team_counts as (
  select club.*, count(selection.id) filter (where selection.status in ('through', 'eliminated')) as resolved_selections,
    count(selection.id) filter (where selection.status = 'through') as survived_selections,
    count(selection.id) filter (where selection.status = 'eliminated') as eliminated_selections
  from index_club_status club join index_selected on index_selected.gameweek = club.gameweek
  left join index_selections selection on selection.club_code = club.code and selection.status <> 'no-pick'
  group by club.gameweek, club.code, club.name, club.badge_url, club.outcome
), index_team_json as (
  select team.outcome, team.code, jsonb_build_object('name', team.name, 'code', team.code,
    'badge_url', team.badge_url, 'outcome', team.outcome,
    'badge_status', case when team.badge_url is null then 'unavailable: no non-placeholder stored HTTPS logo' else 'stored_url_not_fetch_verified' end,
    'resolved_selections', team.resolved_selections,
    'selection_share_pct', case when index_selected.fully_confirmed and totals.unverified_team_selections = 0 then
      round(100.0 * team.resolved_selections / nullif(totals.resolved_team_selections, 0), 2) else null end,
    'survived_selections', team.survived_selections, 'eliminated_selections', team.eliminated_selections) as data
  from index_team_counts team cross join index_totals totals cross join index_selected
), dashboard_mapped_rounds as (
  select rounds.*, leagues.name as competition, leagues.current_round, leagues.status as league_status,
    leagues.fpl_start_event + rounds.round_number - 1 as gameweek
  from rounds join leagues on leagues.id = rounds.league_id
  where leagues.fpl_start_event is not null
), dashboard_anchor as (
  select mapped.gameweek, 'current_round_deadline'::text as selection_rule
  from dashboard_mapped_rounds mapped cross join report_window
  where mapped.round_number = mapped.current_round and mapped.status in ('upcoming', 'locked')
    and (mapped.league_status is null or mapped.league_status in ('upcoming', 'active', 'running'))
    and mapped.pick_deadline_utc is not null
  order by case when mapped.pick_deadline_utc between report_window.since and report_window.as_of then 0
      when mapped.pick_deadline_utc > report_window.as_of then 1 else 2 end,
    case when mapped.pick_deadline_utc <= report_window.as_of then mapped.pick_deadline_utc end desc,
    case when mapped.pick_deadline_utc > report_window.as_of then mapped.pick_deadline_utc end,
    mapped.gameweek desc, mapped.id
  limit 1
), dashboard_selected as (
  select * from dashboard_anchor
  union all
  (select mapped.gameweek, 'latest_passed_round_deadline'::text
    from dashboard_mapped_rounds mapped cross join report_window
    where not exists (select 1 from dashboard_anchor) and mapped.pick_deadline_utc <= report_window.as_of
    order by mapped.pick_deadline_utc desc, mapped.gameweek desc, mapped.id limit 1)
), dashboard_comparison_weeks as (
  select gameweek from dashboard_selected union select gameweek from index_selected
), dashboard_closed_rounds as (
  select mapped.* from dashboard_mapped_rounds mapped
  join dashboard_comparison_weeks comparison on comparison.gameweek = mapped.gameweek
  cross join report_window
  where mapped.pick_deadline_utc <= report_window.as_of and mapped.status in ('locked', 'completed')
), dashboard_records as (
  select pick.*, closed.gameweek, member.player_id is not null as has_member,
    upper(nullif(btrim(team.code), '')) as club_code, team.name as club_name,
    case when to_jsonb(team)->>'logo_url' ~ '^https://'
      and to_jsonb(team)->>'logo_url' !~* '(placeholder|placehold\.)' then to_jsonb(team)->>'logo_url' end as badge_url,
    coalesce(pick.league_id = closed.league_id and member.player_id is not null and (
      (pick.team_id is not null and (pick.status in ('pending', 'through')
        or (pick.status = 'eliminated' and pick.reason in ('loss', 'draw'))))
      or (pick.status = 'no-pick' and pick.reason = 'no-pick')), false) as valid_record
  from dashboard_closed_rounds closed join public.picks pick on pick.round_id = closed.id
  left join members member on member.league_id = closed.league_id and member.player_id = pick.player_id
  left join public.teams team on team.id = pick.team_id and team.league_id = closed.league_id
), dashboard_round_quality as (
  select closed.id, closed.gameweek, count(record.id) as recorded_rows,
    count(distinct record.player_id) as distinct_players,
    count(*) filter (where record.id is not null and not record.valid_record) as invalid_records
  from dashboard_closed_rounds closed left join dashboard_records record on record.round_id = closed.id
  group by closed.id, closed.gameweek
), dashboard_valid_rounds as (
  select closed.* from dashboard_closed_rounds closed join dashboard_round_quality quality on quality.id = closed.id
  where quality.invalid_records = 0 and quality.recorded_rows = quality.distinct_players
), dashboard_valid_records as (
  select record.* from dashboard_records record join dashboard_valid_rounds valid on valid.id = record.round_id
), dashboard_missing_records as (
  select valid.gameweek, valid.id as round_id, member.player_id
  from dashboard_valid_rounds valid join members member on member.league_id = valid.league_id
  where (member.joined_at is null or member.joined_at <= valid.pick_deadline_utc)
    and not exists (select 1 from dashboard_records record where record.round_id = valid.id and record.player_id = member.player_id)
    and not exists (select 1 from rounds prior where prior.league_id = valid.league_id
      and prior.round_number < valid.round_number and prior.status in ('locked', 'completed')
      and (member.joined_at is null or member.joined_at <= prior.pick_deadline_utc)
      and not exists (select 1 from public.picks previous_pick where previous_pick.round_id = prior.id
        and previous_pick.player_id = member.player_id and previous_pick.status = 'through'))
), dashboard_week_totals as (
  select comparison.gameweek,
    count(record.id) filter (where record.status <> 'no-pick') as valid_locked_selections,
    count(distinct record.player_id) filter (where record.status <> 'no-pick') as unique_players_with_selections,
    count(record.id) filter (where record.status = 'no-pick') as recorded_missed_pick_entries,
    count(distinct record.player_id) filter (where record.status = 'no-pick') as unique_players_missed_pick,
    count(record.id) filter (where record.status = 'pending') as pending_result_selections,
    count(record.id) filter (where record.status <> 'no-pick' and record.club_code is null) as unmapped_team_selections
  from dashboard_comparison_weeks comparison left join dashboard_valid_records record on record.gameweek = comparison.gameweek
  group by comparison.gameweek
), dashboard_clubs as (
  select valid.gameweek, upper(btrim(team.code)) as code, min(team.name) as name,
    min(to_jsonb(team)->>'logo_url') filter (where to_jsonb(team)->>'logo_url' ~ '^https://'
      and to_jsonb(team)->>'logo_url' !~* '(placeholder|placehold\.)') as badge_url
  from dashboard_valid_rounds valid join public.teams team on team.league_id = valid.league_id
  where nullif(btrim(team.code), '') is not null
  group by valid.gameweek, upper(btrim(team.code))
), dashboard_team_counts as (
  select club.*, count(record.id) as selections
  from dashboard_clubs club left join dashboard_valid_records record
    on record.gameweek = club.gameweek and record.club_code = club.code and record.status <> 'no-pick'
  group by club.gameweek, club.code, club.name, club.badge_url
), email_counts as (
  select delivery.event_type, delivery.status, count(*) as deliveries,
    count(*) filter (where delivery.created_at >= report_window.since and delivery.created_at <= report_window.as_of) as created_7d,
    count(*) filter (where delivery.sent_at >= report_window.since and delivery.sent_at <= report_window.as_of) as sent_7d
  from public.service_email_deliveries delivery join leagues on leagues.id = delivery.league_id
  cross join report_window group by delivery.event_type, delivery.status
)
select jsonb_build_object(
  'as_of_utc', to_char(report_window.as_of at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'window', jsonb_build_object('kind', 'rolling_7_days', 'since_utc',
    to_char(report_window.since at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')),
  'scope', jsonb_build_object('included_leagues', (select count(*) from leagues),
    'excluded_leagues', (select count(*) from classified_leagues where exclusion is not null),
    'exclusions', 'Soft-deleted, is_test=true, optional is_internal=true, and explicit test/internal/sandbox/demo/staging/e2e labels. Unlabelled internal leagues cannot be identified.',
    'history', 'Memberships and cumulative metrics include all retained scoped leagues; weekly outcomes use finalised_at, not fixture date.'),
  'growth', jsonb_build_object(
    'retained_memberships', (select count(*) from members),
    'unique_member_accounts', (select count(distinct player_id) from members),
    'new_memberships_7d', (select count(*) from members where joined_at between report_window.since and report_window.as_of),
    'accounts_joining_leagues_7d', (select count(distinct player_id) from members where joined_at between report_window.since and report_window.as_of),
    'accounts_in_multiple_leagues', (select count(*) from repeat_players)),
  'leagues', coalesce((select jsonb_agg(jsonb_build_object(
    'league_id', metrics.id, 'competition', metrics.name, 'status', metrics.status,
    'entrants', metrics.entrants, 'active_memberships', metrics.active_memberships,
    'inactive_memberships', metrics.inactive_memberships,
    'finalised_eliminated_players', metrics.finalised_eliminated_players,
    'active_survivors_after_latest_final', case when latest.id is not null then
      (select count(*) from members join final_picks pick on pick.league_id = members.league_id and pick.player_id = members.player_id
        where members.league_id = metrics.id and members.is_active and pick.round_id = latest.id and pick.status = 'through') else null end,
    'completed_finalised_rounds', metrics.finalised_rounds, 'new_memberships_7d', metrics.joins_7d,
    'current_round', (select jsonb_build_object('number', rounds.round_number, 'status', rounds.status,
      'fpl_gameweek', metrics.fpl_start_event + rounds.round_number - 1,
      'deadline_utc', rounds.pick_deadline_utc, 'finalised_at', rounds.finalized_at)
      from rounds where rounds.league_id = metrics.id and rounds.round_number = metrics.current_round),
    'latest_verified_final', case when latest.id is not null then jsonb_build_object('round', latest.round_number,
      'survived', latest.survived, 'eliminated', latest.eliminated, 'no_pick', latest.no_pick) else null end,
    'first_pick_participation', case when metrics.first_round_id is null then jsonb_build_object('status', 'unavailable: Round 1 missing')
      else jsonb_build_object('status', case when metrics.first_deadline > report_window.as_of then 'in_progress' else 'deadline_passed' end,
        'cohort_entrants', metrics.first_round_entrants, 'selected', metrics.first_round_pickers,
        'not_selected', metrics.first_round_entrants - metrics.first_round_pickers,
        'selected_pct', round(100.0 * metrics.first_round_pickers / nullif(metrics.first_round_entrants, 0), 1),
        'unknown_join_times', metrics.unknown_join_times) end
    ) order by metrics.status, metrics.name, metrics.id)
    from league_metrics metrics cross join report_window
    left join lateral (select * from final_rounds where final_rounds.league_id = metrics.id
      order by round_number desc limit 1) latest on true), '[]'::jsonb),
  'recent_finalised_rounds', coalesce((select jsonb_agg(jsonb_build_object(
    'competition', leagues.name, 'round', recent_rounds.round_number,
    'fpl_gameweek', leagues.fpl_start_event + recent_rounds.round_number - 1,
    'finalised_at', recent_rounds.finalized_at, 'recorded_outcomes', recent_rounds.recorded_outcomes,
    'survived', recent_rounds.survived, 'loss', recent_rounds.lost, 'draw', recent_rounds.drew,
    'no_pick', recent_rounds.no_pick, 'eliminated_pct', recent_rounds.eliminated_pct)
    order by recent_rounds.finalized_at desc, leagues.name)
    from recent_rounds join leagues on leagues.id = recent_rounds.league_id), '[]'::jsonb),
  'most_picked_teams_7d', coalesce((select jsonb_agg(to_jsonb(popular) order by popular.selections desc, popular.team, popular.name)
    from (select * from recent_teams order by selections desc, team, name limit 5) popular), '[]'::jsonb),
  'markpl_to_markv2', case when (select count(*) from mark_source) <> 1 or (select count(*) from mark_destination) <> 1
    then jsonb_build_object('status', 'unavailable: MARKPL/MARKV2 missing, excluded or non-unique')
    else (select jsonb_build_object('status', 'available',
      'source_entrants', (select count(*) from members join mark_source on mark_source.id = members.league_id),
      'destination_entrants', (select count(*) from members join mark_destination on mark_destination.id = members.league_id),
      'shared_member_accounts', mark_reentry.overlap, 'chronologically_verified_reentries', mark_reentry.chronological_reentries,
      'unknown_join_chronology', mark_reentry.unknown_chronology,
      'shared_accounts_with_destination_first_pick', mark_reentry.destination_first_round_pickers,
      'membership_overlap_pct', round(100.0 * mark_reentry.overlap / nullif(
        (select count(*) from members join mark_source on mark_source.id = members.league_id), 0), 1)) from mark_reentry) end,
  'survival_index', jsonb_build_object(
    'status', case when not exists (select 1 from index_selected) then 'unavailable: no validated finalised FCC rounds with an FPL gameweek'
      when (select fully_confirmed from index_selected) is not true then 'incomplete: fixture results or 20-club coverage unverified'
      when (select unverified_team_selections from index_totals) > 0 then 'unavailable: stored selections disagree with or lack confirmed club results'
      else 'available' end,
    'gameweek', (select gameweek from index_selected),
    'fixtures_fully_confirmed', coalesce((select fully_confirmed from index_selected), false),
    'coverage', (select jsonb_build_object('clubs', clubs, 'expected_clubs', 20,
      'unique_fixtures', fixtures, 'expected_fixtures', 10, 'confirmed_fixtures', confirmed_fixtures,
      'confirmed_clubs', confirmed_clubs,
      'stored_fixture_copies', (select coalesce(sum(copies), 0) from index_fixtures where gameweek = index_selected.gameweek),
      'eligible_finalised_rounds', (select count(*) from index_rounds where gameweek = index_selected.gameweek),
      'other_matching_rounds_excluded', (select count(*) from rounds join leagues on leagues.id = rounds.league_id
        where leagues.fpl_start_event + rounds.round_number - 1 = index_selected.gameweek
          and not exists (select 1 from index_rounds where index_rounds.id = rounds.id)),
      'newer_incomplete_gameweeks', (select count(*) from index_gameweeks candidate
        where not candidate.fully_confirmed and candidate.gameweek > index_selected.gameweek)) from index_selected),
    'totals', (select jsonb_build_object('recorded_resolved_team_selections', resolved_team_selections,
      'survived_selections', survived, 'eliminated_selections', eliminated,
      'no_pick_eliminations', no_pick_eliminations, 'unique_accounts_with_team_selections', unique_accounts_with_team_selections,
      'unverified_team_selections', unverified_team_selections,
      'verified_resolved_team_selections', case when exists (select 1 from index_selected where fully_confirmed)
        and unverified_team_selections = 0 then resolved_team_selections else null end) from index_totals
      where exists (select 1 from index_selected)),
    'groups', jsonb_build_object(
      'won', coalesce((select jsonb_agg(data order by code) from index_team_json where outcome = 'won'), '[]'::jsonb),
      'drew', coalesce((select jsonb_agg(data order by code) from index_team_json where outcome = 'drew'), '[]'::jsonb),
      'lost', coalesce((select jsonb_agg(data order by code) from index_team_json where outcome = 'lost'), '[]'::jsonb),
      'pending_unavailable', coalesce((select jsonb_agg(data order by code) from index_team_json where outcome = 'pending_unavailable'), '[]'::jsonb)),
    'limits', jsonb_build_array(
      'Latest fully confirmed FPL gameweek number represented by retained validated FCC rounds; falls back to latest incomplete represented week with unavailable percentages. This is not a live global Premier League feed or proof of the latest completed week outside FCC coverage.',
      'Legacy definitions_and_limits describe the pre-existing growth/elimination metrics; this additional section also validates persisted fixture results.',
      'Uses stored FPL start event + round number - 1. No season identifier is available; mixed-season or rescheduled copies may prevent verification. Fixture pairs are deduplicated by normalised club codes, never by league-local IDs.',
      'Full confirmation requires 20 clubs, ten consistent fixture pairs and exactly one confirmed fixture per club. Missing/conflicting results, multiple fixtures per club and missing, future or conflicting kickoff times prevent full confirmation.',
      'Selection share uses all resolved non-no-pick team selections in the selected gameweek, not unique accounts or only the last seven days. One account may contribute selections in multiple competitions.',
      'No-pick outcomes are separate and excluded from team counts and the percentage denominator, even if a legacy no-pick row has a team ID. Missing historical outcome rows cannot be reconstructed.',
      'Percentages are unavailable unless fixture coverage and selection outcomes verify. A known zero-selection club has 0% share when the denominator is positive; all shares are null when the denominator is zero. Rounded shares may not sum to exactly 100%.',
      'Badges use non-placeholder stored HTTPS logo URLs only; missing URLs remain null. No badge URLs or final scores are constructed, fetched or inferred.'
    )),
  'picks_dashboard', jsonb_build_object(
    'status', case when not exists (select 1 from dashboard_selected) then 'unavailable: no mapped current or past FCC round deadline'
      when not exists (select 1 from dashboard_closed_rounds closed join dashboard_selected selected on selected.gameweek = closed.gameweek)
        then 'awaiting_locked_rounds'
      when exists (select 1 from dashboard_mapped_rounds mapped join dashboard_selected selected on selected.gameweek = mapped.gameweek
        where not exists (select 1 from dashboard_valid_rounds valid where valid.id = mapped.id))
        or exists (select 1 from dashboard_missing_records missing join dashboard_selected selected on selected.gameweek = missing.gameweek)
        or exists (select 1 from dashboard_week_totals totals join dashboard_selected selected on selected.gameweek = totals.gameweek
          where totals.unmapped_team_selections > 0) then 'partial: withheld competitions or incomplete records; see coverage'
      else 'available' end,
    'gameweek', (select gameweek from dashboard_selected),
    'selection_rule', (select selection_rule from dashboard_selected),
    'as_of_utc', to_char(report_window.as_of at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'coverage', (select jsonb_build_object(
      'matching_competitions', (select count(distinct league_id) from dashboard_mapped_rounds where gameweek = selected.gameweek),
      'included_competitions', (select count(distinct league_id) from dashboard_valid_rounds where gameweek = selected.gameweek),
      'locked_deadline_passed_rounds', (select count(*) from dashboard_closed_rounds where gameweek = selected.gameweek),
      'withheld_rounds', (select count(*) from dashboard_mapped_rounds mapped where mapped.gameweek = selected.gameweek
        and not exists (select 1 from dashboard_closed_rounds closed where closed.id = mapped.id)),
      'invalid_locked_rounds_excluded', (select count(*) from dashboard_round_quality where gameweek = selected.gameweek
        and (invalid_records > 0 or recorded_rows <> distinct_players)),
      'potentially_eligible_missing_records', (select count(*) from dashboard_missing_records where gameweek = selected.gameweek),
      'included_round_ids', coalesce((select jsonb_agg(id order by id) from dashboard_valid_rounds where gameweek = selected.gameweek), '[]'::jsonb)
    ) from dashboard_selected selected),
    'totals', (select to_jsonb(totals) - 'gameweek' from dashboard_week_totals totals
      join dashboard_selected selected on selected.gameweek = totals.gameweek),
    'teams', coalesce((select jsonb_agg(jsonb_build_object('name', team.name, 'code', team.code,
      'badge_url', team.badge_url, 'selections', team.selections,
      'selection_share_pct', case when totals.unmapped_team_selections = 0 then
        round(100.0 * team.selections / nullif(totals.valid_locked_selections, 0), 2) else null end)
      order by team.selections desc, team.code)
      from dashboard_team_counts team join dashboard_selected selected on selected.gameweek = team.gameweek
      join dashboard_week_totals totals on totals.gameweek = team.gameweek), '[]'::jsonb),
    'competitions', coalesce((select jsonb_agg(jsonb_build_object(
      'league_id', mapped.league_id, 'competition', mapped.competition, 'round_id', mapped.id,
      'round_number', mapped.round_number, 'deadline_utc', mapped.pick_deadline_utc, 'round_status', mapped.status,
      'cohort_status', case when valid.id is not null then 'included'
        when quality.id is null then 'withheld: deadline not passed or round not locked'
        else 'excluded: duplicate or invalid records' end,
      'classified_cohort_status', case when valid.id is null then 'not_in_valid_locked_cohort'
        when exists (select 1 from index_rounds final where final.id = mapped.id) then 'included'
        when mapped.status <> 'completed' then 'awaiting_round_completion'
        when mapped.finalized_at is null then 'missing_finalisation_marker'
        when mapped.finalized_at > report_window.as_of then 'finalisation_after_snapshot'
        when quality.recorded_rows = 0 then 'no_recorded_outcomes'
        else 'unresolved_or_invalid_final_outcomes' end,
      'valid_locked_selections', case when valid.id is not null then
        (select count(*) from dashboard_valid_records record where record.round_id = mapped.id and record.status <> 'no-pick') else null end,
      'recorded_missed_pick_entries', case when valid.id is not null then
        (select count(*) from dashboard_valid_records record where record.round_id = mapped.id and record.status = 'no-pick') else null end,
      'potentially_eligible_missing_records', case when valid.id is not null then
        (select count(*) from dashboard_missing_records missing where missing.round_id = mapped.id) else null end,
      'unmapped_team_selections', case when valid.id is not null then
        (select count(*) from dashboard_valid_records record where record.round_id = mapped.id
          and record.status <> 'no-pick' and record.club_code is null) else null end,
      'teams', case when valid.id is not null then coalesce((select jsonb_agg(to_jsonb(team) order by team.selections desc, team.code)
        from (select record.club_code as code, min(record.club_name) as name, min(record.badge_url) as badge_url,
          count(*) as selections,
          case when not exists (select 1 from dashboard_valid_records unmapped where unmapped.round_id = mapped.id
            and unmapped.status <> 'no-pick' and unmapped.club_code is null) then
            round(100.0 * count(*) / nullif((select count(*) from dashboard_valid_records denominator
              where denominator.round_id = mapped.id and denominator.status <> 'no-pick'), 0), 2) else null end as selection_share_pct
          from dashboard_valid_records record where record.round_id = mapped.id and record.status <> 'no-pick'
            and record.club_code is not null group by record.club_code) team), '[]'::jsonb) else null end)
      order by mapped.competition, mapped.id)
      from dashboard_mapped_rounds mapped join dashboard_selected selected on selected.gameweek = mapped.gameweek
      left join dashboard_round_quality quality on quality.id = mapped.id
      left join dashboard_valid_rounds valid on valid.id = mapped.id), '[]'::jsonb),
    'classified_results_comparison', coalesce((select jsonb_agg(jsonb_build_object(
      'gameweek', comparison.gameweek,
      'is_dashboard_gameweek', exists (select 1 from dashboard_selected where gameweek = comparison.gameweek),
      'is_survival_index_gameweek', exists (select 1 from index_selected where gameweek = comparison.gameweek),
      'valid_locked_selections_now', totals.valid_locked_selections,
      'recorded_missed_pick_entries_now', totals.recorded_missed_pick_entries,
      'pending_result_selections', totals.pending_result_selections,
      'potentially_eligible_missing_records', (select count(*) from dashboard_missing_records where gameweek = comparison.gameweek),
      'valid_locked_rounds_not_yet_in_classified_cohort', (select count(*) from dashboard_valid_rounds valid
        where valid.gameweek = comparison.gameweek and not exists (select 1 from index_rounds final where final.id = valid.id)),
      'completed_locked_rounds_without_finalisation_marker', (select count(*) from dashboard_valid_rounds valid
        where valid.gameweek = comparison.gameweek and valid.status = 'completed' and valid.finalized_at is null),
      'classified_round_ids_in_locked_cohort', coalesce((select jsonb_agg(valid.id order by valid.id)
        from dashboard_valid_rounds valid join index_rounds final on final.id = valid.id
        where valid.gameweek = comparison.gameweek), '[]'::jsonb),
      'classified_rounds_outside_locked_deadline_cohort', (select count(*) from index_rounds final
        where final.gameweek = comparison.gameweek and not exists (select 1 from dashboard_valid_rounds valid where valid.id = final.id)),
      'invalid_locked_rounds_excluded', (select count(*) from dashboard_round_quality where gameweek = comparison.gameweek
        and (invalid_records > 0 or recorded_rows <> distinct_players)),
      'classified_resolved_selections_in_locked_cohort', (select count(*) from final_picks pick
        join dashboard_valid_rounds valid on valid.id = pick.round_id where valid.gameweek = comparison.gameweek and pick.status <> 'no-pick'),
      'classified_no_pick_entries_in_locked_cohort', (select count(*) from final_picks pick
        join dashboard_valid_rounds valid on valid.id = pick.round_id where valid.gameweek = comparison.gameweek and pick.status = 'no-pick')
    ) order by comparison.gameweek)
      from dashboard_comparison_weeks comparison join dashboard_week_totals totals on totals.gameweek = comparison.gameweek), '[]'::jsonb),
    'limits', jsonb_build_array(
      'Gameweek selection uses FCC current-round deadlines: most recent passed current deadline within seven days, otherwise nearest future current deadline, otherwise stale current or latest passed mapped deadline. No live FPL schedule or season registry is queried.',
      'Only deadline-passed locked/completed rounds enter selection calculations. Unlocked/future competitions expose metadata only; their counts and team breakdown are withheld, even if selections exist.',
      'Uses the Classified Results retained-member, unique round/player and known status/reason definitions, additionally admitting pending results for Saturday. Invalid or duplicate records exclude the whole round; no current is_active filter is applied after lock.',
      'Confirmed misses are stored no-pick/no-pick outcomes, including legacy rows with a team ID; they never enter team counts or percentage denominators. Missing rows are unknown. Potential missing rows use joined-by-deadline and prior-through eligibility, not an assumed missed-pick result.',
      'Selections across competitions are not unique players. Team shares use valid recorded locked team selections only; missing team metadata makes shares unavailable. Known zero shares require a positive denominator; a zero denominator yields null shares.',
      'Comparisons report current locked and finalised cohorts for both the dashboard and Survival Index gameweeks. Pending outcomes, late finalisation, invalid rounds and missing records are explicit; do not compare different gameweeks or silently replace Saturday totals with Monday totals.',
      'No historical Saturday snapshot is stored or reconstructed. Save this JSON at posting time and compare included round IDs and counts with Monday JSON to establish actual changes, including subsequent deletions, exclusions or membership changes.',
      'Badges follow the Survival Index stored non-placeholder HTTPS policy. No personal identities, email data, new integrations or provisional football results are returned by this section.'
    )),
  'service_emails', coalesce((select jsonb_agg(to_jsonb(email_counts) order by event_type, status) from email_counts), '[]'::jsonb),
  'content_highlights', coalesce((select jsonb_agg(to_jsonb(highlight) order by highlight.eliminated desc, highlight.competition, highlight.round)
    from (select leagues.name as competition, recent_rounds.round_number as round,
      case when survived = 0 then 'zero_survivors'
        when survived = 1 and leagues.status = 'completed' and leagues.current_round = recent_rounds.round_number then 'competition_winner_confirmed_no_identity'
        when survived = 1 then 'single_survivor' else 'elimination_event' end as kind,
      recorded_outcomes, survived, eliminated, lost, drew, no_pick, eliminated_pct
      from recent_rounds join leagues on leagues.id = recent_rounds.league_id
      where recent_rounds.eliminated > 0 or recent_rounds.survived <= 1
      order by eliminated desc, eliminated_pct desc, leagues.name, recent_rounds.round_number limit 5) highlight), '[]'::jsonb),
  'data_quality', jsonb_build_object(
    'duplicate_membership_pairs', (select count(*) from members where source_rows > 1),
    'completed_rounds_without_finalisation_marker', (select count(*) from rounds where status = 'completed' and finalized_at is null),
    'marked_final_rounds_with_empty_duplicate_or_invalid_outcomes', (select count(*) from rounds join round_counts on round_counts.id = rounds.id
      where rounds.status = 'completed' and rounds.finalized_at is not null
        and (recorded_outcomes = 0 or invalid_outcomes > 0 or recorded_outcomes <> distinct_players)),
    'memberships_without_join_time', (select count(*) from members where joined_at is null)),
  'definitions_and_limits', jsonb_build_array(
    'Entrants are distinct retained league memberships, not paid entries or verified registrants. Active/inactive are stored membership flags, not inferred football results.',
    'Survival/elimination highlights require completed + finalized_at, nonempty unique member picks and resolved stored outcomes. No fixtures or provisional rounds are evaluated by this query.',
    'Missing historical no-pick rows are unknown, not inferred eliminations; inactive memberships may exceed finalised eliminated players. Pre-finalisation no-pick losses remain outside result highlights.',
    'First-pick cohort uses joined_at <= Round 1 deadline, including unknown join times as existing eligibility does. Only non-null-team, non-no-pick selections count. Not selected does not itself mean eliminated.',
    'Team popularity counts selections across competitions/rounds, not globally unique players. Unique-player totals use account IDs internally but never output them.',
    'MARKPL/MARKV2 overlap is observed shared membership, not proof that an email caused re-entry. Generic competition succession is unavailable: no verified lineage mapping.',
    'Visitor-to-registration conversion, campaign ROI, paid-entry revenue, prize/rollover amounts, email opens/clicks and inbox delivery are unavailable in this snapshot. Email sent means ledger/provider acceptance, not inbox receipt.',
    'League/team titles are competition metadata. No player IDs/names, recipient addresses, provider IDs, error text or raw attribution values are returned. No personal tables or external services are queried.'
  )
) as fcc_content_growth_snapshot
from report_window;
