create table public.prospect_demos (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  prospect_name text not null check (length(prospect_name) between 1 and 120),
  logo_url text,
  primary_colour text,
  secondary_colour text,
  prize text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id)
);
alter table public.prospect_demos enable row level security;
revoke all on public.prospect_demos from anon, authenticated;
grant select, insert on public.prospect_demos to service_role;
comment on table public.prospect_demos is 'Isolated prospect demonstrations; access only through the server API.';
