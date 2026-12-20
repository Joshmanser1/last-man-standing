-- Aggregate redirect requests only. No visitor, IP, cookie or membership data.
begin;

alter table public.league_tracking_links
  add column if not exists redirect_request_count bigint not null default 0;

create or replace function public.record_league_tracking_redirect(p_slug text)
returns void language sql security definer set search_path = '' as $$
  update public.league_tracking_links
  set redirect_request_count = redirect_request_count + 1
  where slug = p_slug and active = true
    and (select count(*) from public.leagues l
         where l.join_code = league_tracking_links.join_code
           and l.deleted_at is null) = 1;
$$;

revoke all on function public.record_league_tracking_redirect(text) from public, anon, authenticated;
grant execute on function public.record_league_tracking_redirect(text) to service_role;

commit;
