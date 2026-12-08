-- SELECT-only reporting. "sent" means provider acceptance, not inbox delivery.
begin transaction read only;

with reminded as (
  select d.*, exists (
    select 1 from public.picks p
    where p.league_id = d.league_id and p.round_id = d.round_id and p.player_id = d.player_id
      and p.team_id is not null and p.status in ('pending', 'through', 'eliminated')
      and p.created_at >= d.sent_at
  ) as subsequently_picked
  from public.service_email_deliveries d
  where d.event_type = 'pick_reminder_2h' and d.status = 'sent'
)
select l.id as league_id, l.name as league_name, r.id as round_id, r.round_number,
  count(*) as reminders_sent,
  count(*) filter (where d.subsequently_picked) as subsequently_picked,
  min(d.sent_at) as first_sent_at, max(d.sent_at) as last_sent_at
from reminded d
join public.leagues l on l.id = d.league_id
join public.rounds r on r.id = d.round_id
group by l.id, l.name, r.id, r.round_number
order by l.name, r.round_number;

-- UUIDs stay in this administrator-only report; no email addresses are needed.
select d.league_id, d.round_id, d.player_id, d.sent_at,
  p.created_at as subsequent_pick_created_at, p.team_id, p.status as pick_status
from public.service_email_deliveries d
join public.picks p on p.league_id = d.league_id and p.round_id = d.round_id and p.player_id = d.player_id
where d.event_type = 'pick_reminder_2h' and d.status = 'sent'
  and p.team_id is not null and p.status in ('pending', 'through', 'eliminated')
  and p.created_at >= d.sent_at
order by d.league_id, d.round_id, d.sent_at;

rollback;
