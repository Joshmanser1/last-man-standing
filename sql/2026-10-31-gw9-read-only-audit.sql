with expected(code) as (
  values ('FCCLMS'), ('MARKV2'), ('THE44'), ('FORTY4')
)
select expected.code, league.name as competition, league.status as league_status,
  league.is_test, league.deleted_at,
  round.round_number, round.status as round_status,
  round.pick_deadline_utc, round.finalized_at,
  round.pick_deadline_utc = timestamptz '2026-10-31 11:00:00+00'
    as matches_announced_deadline,
  round.pick_deadline_utc <= statement_timestamp()
    and round.status in ('locked', 'completed') as locked_and_due
from expected
left join public.leagues league on upper(btrim(league.join_code)) = expected.code
left join public.rounds round on round.league_id = league.id
  and league.fpl_start_event + round.round_number - 1 = 9
order by expected.code, round.round_number;

with scoped as (
  select league.id, upper(btrim(league.join_code)) as code
  from public.leagues league
  where league.deleted_at is null and league.is_test is not true
    and coalesce(to_jsonb(league)->>'is_internal', 'false') <> 'true'
    and coalesce(league.name, '') !~* '(^|[^[:alnum:]])(internal|sandbox|test|e2e|demo|staging)([^[:alnum:]]|$)'
    and coalesce(league.join_code, '') !~* '^(INTERNAL|SANDBOX|TEST|E2E|DEMO|STAGING)([0-9_-]|$)'
), link as (
  select active, upper(btrim(join_code)) as code,
    nullif(btrim(utm_source), '') as source,
    nullif(btrim(utm_medium), '') as medium,
    nullif(btrim(utm_campaign), '') as campaign,
    nullif(btrim(utm_content), '') as content
  from public.league_tracking_links where slug = 'mark-fpl-rollover'
), target as (
  select scoped.id from scoped join link on link.code = scoped.code
), cohort as (
  select membership.league_id, membership.player_id,
    (num_nonnulls(link.source, link.medium, link.campaign, link.content) > 0
      and nullif(btrim(membership.join_utm_source), '') is not distinct from link.source
      and nullif(btrim(membership.join_utm_medium), '') is not distinct from link.medium
      and nullif(btrim(membership.join_utm_campaign), '') is not distinct from link.campaign
      and nullif(btrim(membership.join_utm_content), '') is not distinct from link.content
    ) as matches_current_utm,
    exists (select 1 from public.picks pick
      where pick.league_id = membership.league_id
        and pick.player_id = membership.player_id
        and pick.team_id is not null and pick.status <> 'no-pick') as has_team_selection,
    exists (select 1 from public.picks pick join public.rounds round on round.id = pick.round_id
      where pick.league_id = membership.league_id and round.league_id = membership.league_id
        and pick.player_id = membership.player_id and round.round_number = 1
        and pick.team_id is not null and pick.status <> 'no-pick') as has_round_one_selection,
    exists (select 1 from public.memberships original
      join scoped on scoped.id = original.league_id and scoped.code = 'MARKPL'
      where original.player_id = membership.player_id) as original_mark_member
  from public.memberships membership join target on target.id = membership.league_id
  cross join link
)
select jsonb_build_object(
  'link_exists', exists (select 1 from link),
  'link_active', (select active from link),
  'target_is_markv2', (select code = 'MARKV2' from link),
  'eligible_target_leagues', (select count(*) from target),
  'has_utm_dimensions', (select num_nonnulls(source, medium, campaign, content) > 0 from link),
  'current_target_memberships', case when (select count(*) from target) = 1
    and (select code = 'MARKV2' from link) then (select count(*) from cohort) else null end,
  'current_target_members_with_team_selection', case when (select count(*) from target) = 1
    and (select code = 'MARKV2' from link) then
    (select count(*) from cohort where has_team_selection) else null end,
  'current_target_members_with_round_one_selection', case when (select count(*) from target) = 1
    and (select code = 'MARKV2' from link) then
    (select count(*) from cohort where has_round_one_selection) else null end,
  'utm_matched_memberships', case when (select count(*) from target) = 1
    and (select code = 'MARKV2' and num_nonnulls(source, medium, campaign, content) > 0 from link) then
    (select count(*) from cohort where matches_current_utm) else null end,
  'utm_matched_members_with_team_selection', case when (select count(*) from target) = 1
    and (select code = 'MARKV2' and num_nonnulls(source, medium, campaign, content) > 0 from link) then
    (select count(*) from cohort where matches_current_utm and has_team_selection) else null end,
  'utm_matched_returning_mark_members', case when (select count(*) from target) = 1
    and (select code = 'MARKV2' and num_nonnulls(source, medium, campaign, content) > 0 from link) then
    (select count(*) from cohort where matches_current_utm and original_mark_member) else null end
) as mark_link_audit;

select
  date_trunc('hour', created_at at time zone 'UTC') as hour_utc,
  payload->>'action' as auth_action,
  count(*) as recorded_auth_events
from auth.audit_log_entries
where created_at >= timestamptz '2026-10-30 00:00:00+00'
  and created_at < timestamptz '2026-10-31 00:00:00+00'
group by 1, 2
order by 1, 2;
