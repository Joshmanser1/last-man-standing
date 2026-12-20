# Draft: aggregate tracked-link measurement

Status: implementation review; do not deploy or apply the migration until the
controller has reviewed this assessment and the production settings below.

## Findings and recommendation

Keep the locally implemented aggregate redirect-request counter. It records a
number on each tracking-link row, with no visitor ID, cookie or IP in the counter.
It counts requests to active links whose code matches exactly one non-deleted
league, not people; bots, retries and previews
can increase it, while counter errors can make it incomplete. It cannot recover
historical traffic. A request is counted even after joining closes, so a count is
neither a join nor evidence that joining remains open. Link revocation uses the
existing active flag; there is no automatic expiration.
The handler stops waiting after 250 ms and attempts to abort the request; it does
not retry. A timed-out request may already have committed, so its outcome is
uncertain and totals can be incomplete. The existing link lookup is unchanged.

Do not implement confirmed-join attribution under the current constraints. Both
links redirect to the same invitation code and the join request contains no
reliable source. Existing UTM parameters, a matching slug or a referrer are
client-supplied or incomplete: none proves which redirect led to a membership.
Server-side state alone cannot associate an unauthenticated redirect with the
later authenticated request without a correlation value carried between them or
another reliable shared identifier. Reusing the OTP return URL or pending-join
session storage to carry such a value adds a measurement purpose to existing
storage/access; a new cookie, token, fingerprint or user identifier would likewise
conflict with the requested constraints. A server-issued signed proof would make
claims harder to forge, but would still have to survive the browser/OTP flow, may
be forwarded or replayed, and needs separate privacy review.

If a lawful and reliable continuation is later approved, a transaction should
validate the link and target league and increment the aggregate only when it
successfully inserts a genuinely new membership. Preserve existing join checks,
uniqueness, failure behaviour and ordinary links; retries, existing members and
uncertain sources must not increment. Verify deployed constraints. Never backfill
unknown sources or retain a player-to-link association merely to deduplicate.
The data path, logs and transient correlation could still be personal data even
when the final output is aggregate.

## Privacy, retention and logs

The controller must determine the legal basis and assess the exact purpose and
technology before enabling measurement. The ICO describes a statistical purposes
exception with conditions including a sole qualifying purpose, clear information
and a simple free objection; do not assume it applies to the multipurpose OTP
storage or to this counter. Device access and UK GDPR processing must be assessed
separately, including whether a combination of fields remains identifiable.

Review aggregate counts at least annually and remove or reset them when no longer
needed; this is a manual review, not an automatic deletion mechanism. Link rows
are restricted to the service role. Direct privacy objections to the published
FCC contact; no per-visit deletion is possible from a non-identifying counter.
The controller must assess whether additional objection arrangements are legally
required, since the counter does not recognise a prior objection automatically.
Locally verified: the handler passes only the link slug to the counter RPC; the
counter stores only a number. The checked-in Vercel configuration declares the
redirect rewrite and no log drain, but cannot establish dashboard settings.
Before release, check the Vercel project's production request/function log fields,
retention, access and all configured drains; check Supabase's production API and
Postgres log fields, retention, access, exports and backups. Specifically check
whether request paths, query strings, IPs and timestamps are retained. The counter
itself adds no IP data, but providers may log request metadata independently.

## Public notice and deployment review

The proposed release notice is in src/pages/Privacy.tsx. It describes the
counter, annual manual review, objection contact and separately retained provider
logs. Do not publish the notice as a current practice before the feature is
enabled. Controller review must establish the applicable lawful basis and whether
the contact-based objection process suffices. Confirm production provider log
contents, retention, access and drains; no claim of IP-free hosting is made.
Existing optional Umami analytics and browser campaign attribution are unchanged.

The active flag is the validity control. No automatic expiration is introduced.
Check that the deployed schema supports the migration and that the controller
performs the promised annual review and handles objections via the privacy contact.

Sources: ICO [storage and access exceptions](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guidance-on-the-use-of-storage-and-access-technologies/what-are-the-exceptions/) and [PECR and UK GDPR](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guidance-on-the-use-of-storage-and-access-technologies/How-Do-the-pecr-rules-relate-to-the-uk-gdpr/).
