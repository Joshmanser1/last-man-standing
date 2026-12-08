# Two-hour pick reminders

Prepared locally only. No new scheduler: the existing global tick runs discovery
after league lifecycle processing. Set `SERVICE_EMAIL_2H_REMINDERS_ENABLED=true`
only after applying `sql/2026-11-06-two-hour-pick-reminders.sql`. It defaults off;
the existing `SERVICE_EMAILS_ENABLED` master switch and pilot allowlist still apply.
Disabling the new switch leaves day-before and result emails enabled as before.

The additive migration requires the ledger and retry migrations from 28 September
and 26 October. Check that the two named ledger constraints match the definitions
in those migrations before applying it. It extends the event/outcome checks and
replaces only the claim and retry-preparation functions, preserving their OIDs,
service-only permissions, existing sent rows and keys. It does not schedule jobs,
send email, or change competition tables. Apply the migration before the code.

`pick_reminder_2h` has its own `(league, round, player, event_type)` key. Both
JavaScript and SQL permit 105–120 minutes remaining, inclusive, against the actual
UTC deadline. A delayed/missed tick beyond 105 minutes is skipped, never caught
up late. New-event discovery uses fresh time after lifecycle processing. Existing
day-before discovery, 20–28 hour guards, result cutoffs and templates are unchanged.

Eligibility requires an active, uniquely identified membership with a valid join
time, a current upcoming/unfinalised round, and a live non-test league. Every
previous round must exist exactly once, be completed and finalised, and contain
exactly one `through` pick with a known team and no elimination reason. The player
must have joined before those rounds' deadlines. Missing/contradictory or legacy
unfinalised history fails closed and needs review, not automatic repair. Any
current-round pick row suppresses the reminder, even a malformed/no-pick row.

The claim checks current round, membership, window and absence of any pick. A fresh
full eligibility check is followed by a targeted pick lookup immediately before rendering/sending. The
sender then checks the clock again. No marketing-preference lookup follows the
check and no promotional block appears, even if marketing consent is present.
Verified Auth email lookup, pilot restrictions and the Resend transport are reused.

The normal five-attempt/backoff/cooldown and stable provider key remain intact.
Every retry must still fit the short window. Late failed/stale claims expire;
sent or known-accepted messages are never automatically resent. Uncertain delivery
history remains subject to the existing reconciliation and 23-hour safeguards.
There is an unavoidable small race between the last database read and provider
acceptance. This does not lock or delay player submissions; it cannot promise that
an email will never arrive after a player subsequently makes a pick.

## Local validation

Run `npm.cmd run test:service-emails`, `npm.cmd run test:marketing`,
`npm.cmd run lint` and `npm.cmd run build`. The two-hour tests block real network
access, use synthetic Auth recipients and PGlite, and inject the same fake clock
into JavaScript and SQL. They exercise the actual repository/processor and SQL
functions. Test data changes are confined to that disposable database.

## Controlled rollout

1. Keep the new switch absent/false. Confirm cron health and deployed sender,
   `APP_ORIGIN`, Resend quota/rate allowance, master switch and pilot allowlist.
   A lifecycle `tick_runs.status=ok` is not proof of a successful email stage.
2. Capture ledger counts and function/constraint metadata, apply the reviewed
   additive migration, deploy with the new switch off, and verify existing emails.
   Leave existing result cutoffs and exception IDs unchanged.
3. Review a read-only recipient preview during a future upcoming round; enable a
   controlled pilot only after separate approval. Let the normal scheduler run.
   Do not invoke tick/email endpoints as a smoke test.
4. Monitor `twoHourRemindersSent`, email-stage logs, cooldowns and ledger records.
   Check cohort processing fits the 15-minute window and function time budget.
5. Roll back activation by setting only the new switch false. Keep the additive
   migration and delivery records; never reset sent records or rotate keys.

## Measurement

`sql/2026-11-06-two-hour-reminder-measurement.sql` reports sent counts per league
and round, and the reminded players with later valid pick rows. No analytics
service or new tracking data is introduced. This is an association, not proof
of causation or inbox delivery. `sent_at` is ledger completion time; a pick made
between provider acceptance and ledger completion can be undercounted. Do not
interpret legacy `profiles.email_opt_in` or advertising consent as eligibility.
