-- Apply after the prospect_demos creation migration. No rows are deleted.
alter table public.prospect_demos add column if not exists revoked_at timestamptz;
grant update (revoked_at) on public.prospect_demos to service_role;
