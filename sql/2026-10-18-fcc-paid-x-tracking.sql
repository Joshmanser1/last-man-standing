-- Run once in the Supabase SQL Editor as an administrative database role.
-- Safe to rerun: upserts only these three slugs; no league/membership changes.
-- Prerequisite: existing 2026-09-30-attribution-tracking.sql schema.
-- No application deployment required. Do not rerun the prerequisite migration.
--
-- X ad destination URLs (leave X's additional URL/UTM parameters empty):
-- https://lms.fantasycommandcentre.co.uk/j/fcc-paid-proveit
-- https://lms.fantasycommandcentre.co.uk/j/fcc-paid-whiteboard
-- https://lms.fantasycommandcentre.co.uk/j/fcc-paid-original
--
-- Redirect validation after applying (GET, without following the redirect):
-- curl.exe -sS -D - -o NUL https://lms.fantasycommandcentre.co.uk/j/fcc-paid-proveit
-- Repeat for whiteboard and original. Expect HTTP 302, Cache-Control: no-store,
-- and Location: /private/join?code=FCCLMS&utm_source=twitter&utm_medium=paid
--   &utm_campaign=fcc_100_oct26&utm_content=proveit (matching each creative).
--
-- Umami validation: use a fresh browser session per creative on the production
-- hostname, with tracking allowed and no dev/test-user override. Inspect events:
-- league_landing_view -> join_clicked -> auth_started -> auth_completed
--   -> league_joined -> first_pick_submitted.
-- Auth events require a logged-out visitor completing login; join/first-pick
-- events require an eligible new membership and successful first pick.
-- Filter event properties by invite_code=FCCLMS, utm_source=twitter,
-- utm_medium=paid, utm_campaign=fcc_100_oct26, and matching utm_content.
-- Complete the flow in the same browser/tab: funnel attribution uses sessionStorage.
-- New memberships also persist join_utm_* in Supabase; first_utm_* preserves
-- any earlier browser first touch. Existing memberships are not overwritten.
-- A closed league still rejects joins/picks; do not change deadlines to validate.

begin;

do $$
begin
  if (
    select count(*) from public.leagues
    where join_code = 'FCCLMS' and deleted_at is null
  ) <> 1 then
    raise exception 'Expected exactly one existing, non-deleted FCCLMS league; no tracking rows changed';
  end if;
end;
$$;

insert into public.league_tracking_links
  (slug, join_code, utm_source, utm_medium, utm_campaign, utm_content, active)
values
  ('fcc-paid-proveit',    'FCCLMS', 'twitter', 'paid', 'fcc_100_oct26', 'proveit',    true),
  ('fcc-paid-whiteboard', 'FCCLMS', 'twitter', 'paid', 'fcc_100_oct26', 'whiteboard', true),
  ('fcc-paid-original',   'FCCLMS', 'twitter', 'paid', 'fcc_100_oct26', 'original',   true)
on conflict (slug) do update set
  join_code = excluded.join_code,
  utm_source = excluded.utm_source,
  utm_medium = excluded.utm_medium,
  utm_campaign = excluded.utm_campaign,
  utm_content = excluded.utm_content,
  active = excluded.active
where (
  league_tracking_links.join_code,
  league_tracking_links.utm_source,
  league_tracking_links.utm_medium,
  league_tracking_links.utm_campaign,
  league_tracking_links.utm_content,
  league_tracking_links.active
) is distinct from (
  excluded.join_code, excluded.utm_source, excluded.utm_medium,
  excluded.utm_campaign, excluded.utm_content, excluded.active
);

-- Verify all three mappings in the SQL Editor result grid.
select slug, join_code, utm_source, utm_medium, utm_campaign, utm_content, active
from public.league_tracking_links
where slug in ('fcc-paid-proveit', 'fcc-paid-whiteboard', 'fcc-paid-original')
order by slug;

commit;
