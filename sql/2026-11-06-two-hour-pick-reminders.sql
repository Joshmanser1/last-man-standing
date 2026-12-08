-- Local preparation only. Requires the 2026-09-28 ledger and 2026-10-26 retry migrations.
-- Apply before deploying/activating SERVICE_EMAIL_2H_REMINDERS_ENABLED.
-- No scheduler, membership, pick, result or existing delivery records are changed.
begin;

alter table public.service_email_deliveries
  drop constraint service_email_deliveries_event_type_check,
  drop constraint service_email_deliveries_check,
  add constraint service_email_deliveries_event_type_check
    check (event_type in ('pick_reminder', 'pick_reminder_2h', 'round_result')),
  add constraint service_email_deliveries_check
    check ((event_type in ('pick_reminder', 'pick_reminder_2h') and outcome is null)
      or (event_type = 'round_result' and outcome is not null));

create or replace function public.prepare_service_email_retries()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare expired_count integer;
begin
  update public.service_email_deliveries d set
    status = 'failed', retryable = false, expired_at = clock_timestamp(),
    next_attempt_at = null, claim_token = null, claimed_at = null,
    last_error = 'Pick reminder window expired', updated_at = clock_timestamp(),
    last_provider_error = jsonb_build_object('code', 'reminder_expired')
  from public.rounds r
  where d.round_id = r.id and d.event_type in ('pick_reminder', 'pick_reminder_2h') and d.expired_at is null and d.provider_message_id is null
    and (d.status = 'failed' or (d.status = 'processing' and d.claimed_at < clock_timestamp() - interval '15 minutes'))
    and (r.pick_deadline_utc < clock_timestamp() + case when d.event_type = 'pick_reminder_2h' then interval '105 minutes' else interval '20 hours' end
      or r.status <> 'upcoming' or r.finalized_at is not null);
  get diagnostics expired_count = row_count;

  update public.service_email_deliveries set
    retryable = false, updated_at = clock_timestamp(),
    last_error = 'Uncertain delivery outside safe idempotency retry window; reconcile with Resend before retrying'
  where retryable and status <> 'sent'
    and (uncertain_since < clock_timestamp() - interval '23 hours'
      or (status = 'processing' and claimed_at < clock_timestamp() - interval '23 hours'));

  return jsonb_build_object('expired', expired_count, 'blocked_until',
    (select blocked_until from public.service_email_provider_state
      where provider = 'resend' and blocked_until > clock_timestamp()));
end;
$$;

create or replace function public.claim_service_email_delivery(
  p_league_id uuid, p_round_id uuid, p_player_id uuid, p_event_type text, p_outcome text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare claimed public.service_email_deliveries%rowtype;
begin
  if p_event_type is null or p_event_type not in ('pick_reminder', 'pick_reminder_2h', 'round_result') or
     (p_event_type in ('pick_reminder', 'pick_reminder_2h') and p_outcome is not null) or
     (p_event_type = 'round_result' and p_outcome not in
       ('through', 'eliminated_loss', 'eliminated_draw', 'eliminated_no_pick')) then
    raise exception 'Invalid service email delivery';
  end if;

  if exists (select 1 from public.service_email_provider_state
    where provider = 'resend' and blocked_until > clock_timestamp()) then return null; end if;
  if p_event_type = 'pick_reminder' and not exists (
    select 1 from public.rounds where id = p_round_id and league_id = p_league_id
      and status = 'upcoming' and finalized_at is null
      and pick_deadline_utc between clock_timestamp() + interval '20 hours' and clock_timestamp() + interval '28 hours'
  ) then return null; end if;

  if p_event_type = 'pick_reminder_2h' then
    if not exists (
      select 1 from public.rounds r
      join public.leagues l on l.id = r.league_id
      join public.memberships m on m.league_id = l.id and m.player_id = p_player_id
      where r.id = p_round_id and r.league_id = p_league_id
        and r.round_number = l.current_round
        and l.status in ('upcoming', 'active', 'running') and l.is_test is not true and l.deleted_at is null
        and r.status = 'upcoming' and r.finalized_at is null
        and m.is_active and m.joined_at <= clock_timestamp()
        and r.pick_deadline_utc between clock_timestamp() + interval '105 minutes' and clock_timestamp() + interval '120 minutes'
        and not exists (select 1 from public.picks p where p.round_id = r.id and p.player_id = p_player_id)
    ) then return null; end if;
  end if;

  insert into public.service_email_deliveries
    (league_id, round_id, player_id, event_type, outcome, status, claim_token, claimed_at, attempt_count)
  values (p_league_id, p_round_id, p_player_id, p_event_type, p_outcome,
    'processing', gen_random_uuid(), clock_timestamp(), 1)
  on conflict (league_id, round_id, player_id, event_type) do update set
    outcome = excluded.outcome, status = 'processing', claim_token = gen_random_uuid(),
    uncertain_since = case when public.service_email_deliveries.status = 'processing'
      then coalesce(public.service_email_deliveries.uncertain_since, public.service_email_deliveries.claimed_at)
      else public.service_email_deliveries.uncertain_since end,
    claimed_at = clock_timestamp(), attempt_count = public.service_email_deliveries.attempt_count + 1,
    next_attempt_at = null, last_error = null, updated_at = clock_timestamp()
  where (public.service_email_deliveries.status = 'failed'
    or (public.service_email_deliveries.status = 'processing'
      and public.service_email_deliveries.claimed_at < clock_timestamp() - interval '15 minutes'
      and public.service_email_deliveries.claimed_at >= clock_timestamp() - interval '23 hours'))
    and public.service_email_deliveries.attempt_count < 5
    and public.service_email_deliveries.retryable and public.service_email_deliveries.expired_at is null
    and (public.service_email_deliveries.next_attempt_at is null or public.service_email_deliveries.next_attempt_at <= clock_timestamp())
    and (public.service_email_deliveries.uncertain_since is null or public.service_email_deliveries.uncertain_since >= clock_timestamp() - interval '23 hours')
  returning * into claimed;
  if not found then return null; end if;
  return jsonb_build_object('id', claimed.id, 'claim_token', claimed.claim_token, 'attempt_count', claimed.attempt_count);
end;
$$;

-- CREATE OR REPLACE preserves the existing function OIDs/permissions; reaffirm service-only access.
revoke all on function public.prepare_service_email_retries() from public, anon, authenticated;
revoke all on function public.claim_service_email_delivery(uuid, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.prepare_service_email_retries() to service_role;
grant execute on function public.claim_service_email_delivery(uuid, uuid, uuid, text, text) to service_role;

commit;
