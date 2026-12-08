import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { build } from "esbuild";
import { createClient } from "@supabase/supabase-js";

const LEAGUE_ID = "b457c805-f460-497c-8ed5-a7864d61f822";
const SURVEY_URL = "https://forms.gle/b7nS3iv12w6BTbDK9";
const SURVEY_KEY = "mark-fpl-feedback-v1";
const STATE_URL = new URL("./send-mark-survey.sent.local", import.meta.url);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const args = process.argv.slice(2);
const send = args.includes("--send");
const emailArgument = args.find(argument => argument.startsWith("--email="));
const unknown = args.filter(argument => argument !== "--send" && !argument.startsWith("--email="));
if (unknown.length) throw new Error(`Unknown argument: ${unknown.join(", ")}`);

const testEmail = emailArgument?.slice("--email=".length).trim().toLowerCase() ?? null;
if (testEmail !== null && !EMAIL_RE.test(testEmail)) throw new Error("--email must contain a valid email address.");

function requiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function recipientHash(email) {
  return createHash("sha256").update(email).digest("hex");
}

async function loadState() {
  try {
    const parsed = JSON.parse(await readFile(STATE_URL, "utf8"));
    return parsed?.survey === SURVEY_KEY && parsed?.sent && typeof parsed.sent === "object"
      ? parsed
      : { survey: SURVEY_KEY, sent: {} };
  } catch (error) {
    if (error?.code === "ENOENT") return { survey: SURVEY_KEY, sent: {} };
    throw error;
  }
}

async function saveState(state) {
  await writeFile(STATE_URL, `${JSON.stringify(state, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
}

async function loadMembershipPlayerIds(supabase) {
  const playerIds = [];
  for (let from = 0;; from += 500) {
    const { data, error } = await supabase.from("memberships")
      .select("player_id")
      .eq("league_id", LEAGUE_ID)
      .order("player_id")
      .range(from, from + 499);
    if (error) throw new Error(`Mark league membership lookup failed: ${error.message}`);
    const page = data ?? [];
    playerIds.push(...page.map(row => row.player_id).filter(Boolean));
    if (page.length < 500) break;
  }
  return playerIds;
}

async function mapWithConcurrency(values, concurrency, mapper) {
  const results = new Array(values.length);
  let next = 0;
  async function worker() {
    for (;;) {
      const index = next++;
      if (index >= values.length) return;
      results[index] = await mapper(values[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, worker));
  return results;
}

async function loadCohort() {
  const supabaseUrl = process.env.SUPABASE_URL?.trim()
    || process.env.VITE_SUPABASE_URL?.trim()
    || requiredEnv("SUPABASE_URL");
  const supabase = createClient(supabaseUrl, requiredEnv("SUPABASE_SERVICE_ROLE_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const membershipPlayerIds = await loadMembershipPlayerIds(supabase);
  const uniquePlayerIds = [...new Set(membershipPlayerIds)];
  const resolved = await mapWithConcurrency(uniquePlayerIds, 8, async playerId => {
    const { data, error } = await supabase.auth.admin.getUserById(playerId);
    if (error) throw new Error(`Supabase Auth lookup failed for a Mark league member: ${error.message}`);
    const user = data?.user;
    const email = typeof user?.email === "string" ? user.email.trim().toLowerCase() : "";
    return user?.email_confirmed_at && EMAIL_RE.test(email) ? email : null;
  });
  const missingAuthEmails = resolved.filter(email => !email).length;
  const recipients = [...new Set(resolved.filter(Boolean))];
  return {
    membershipCount: membershipPlayerIds.length,
    uniquePlayerCount: uniquePlayerIds.length,
    missingAuthEmails,
    recipients,
  };
}

const escapeHtml = value => value.replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[character]));

function renderSurveyEmail() {
  const subject = "Quick feedback on Fantasy Command Centre";
  const text = `Thanks for taking part in the recent Last Man Standing competition on Fantasy Command Centre.

We’re making a few improvements before the next competitions and would really appreciate some quick feedback on how you found it.

It takes less than a minute.

GIVE FEEDBACK: ${SURVEY_URL}

Thanks for helping us improve it.

Fantasy Command Centre`;
  const html = `<!doctype html><html><body style="margin:0;background:#10201c;color:#10201c;font-family:Arial,sans-serif">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#10201c;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border-radius:18px;overflow:hidden">
<tr><td style="background:#162d27;padding:28px;text-align:center"><div style="color:#a7f3d0;font-size:12px;font-weight:700;letter-spacing:1.8px">FANTASY COMMAND CENTRE</div><h1 style="color:#fff;font-size:30px;line-height:1.15;margin:12px 0 0">QUICK FEEDBACK</h1></td></tr>
<tr><td style="padding:30px 28px;font-size:17px;line-height:1.55"><p>Thanks for taking part in the recent Last Man Standing competition on Fantasy Command Centre.</p><p>We’re making a few improvements before the next competitions and would really appreciate some quick feedback on how you found it.</p><p><strong>It takes less than a minute.</strong></p><p style="margin:28px 0;text-align:center"><a href="${escapeHtml(SURVEY_URL)}" style="display:inline-block;background:#16a36a;color:#fff;text-decoration:none;font-weight:800;letter-spacing:.4px;padding:14px 24px;border-radius:9px">GIVE FEEDBACK</a></p><p>Thanks for helping us improve it.</p><p>Fantasy Command Centre</p></td></tr>
<tr><td style="background:#eef5f2;padding:18px 28px;text-align:center;color:#53645e;font-size:12px;line-height:1.5">You’re receiving this email because you took part in the Mark (FPL) competition on Fantasy Command Centre.</td></tr>
</table></td></tr></table></body></html>`;
  return { subject, html, text };
}

async function loadTransport() {
  const result = await build({
    entryPoints: ["server/email/resendTransport.ts"], bundle: true, write: false,
    platform: "node", format: "esm", logLevel: "silent",
  });
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`;
  return (await import(moduleUrl)).createResendTransport({
    apiKey: requiredEnv("RESEND_API_KEY"),
    from: requiredEnv("SERVICE_EMAIL_FROM"),
    replyTo: requiredEnv("SERVICE_EMAIL_REPLY_TO"),
  });
}

const cohort = testEmail
  ? { membershipCount: 0, uniquePlayerCount: 0, missingAuthEmails: 0, recipients: [testEmail] }
  : await loadCohort();
const state = await loadState();
const stateKey = email => `${testEmail ? "test:" : "cohort:"}${recipientHash(email)}`;
const pending = cohort.recipients.filter(email => !state.sent[stateKey(email)]);

console.log(`Mode: ${send ? "SEND" : "DRY RUN"}${testEmail ? " (one-address test)" : " (Mark league cohort)"}`);
if (!testEmail) {
  console.log(`Membership rows found: ${cohort.membershipCount}`);
  console.log(`Unique membership players: ${cohort.uniquePlayerCount}`);
  console.log(`Missing authoritative Auth email: ${cohort.missingAuthEmails}`);
}
console.log(`Deduplicated recipient count: ${cohort.recipients.length}`);
console.log(`Already recorded as sent: ${cohort.recipients.length - pending.length}`);
console.log(`${send ? "Pending send" : "Would send"}: ${pending.length}`);

if (!send) {
  console.log("Dry run complete. No provider calls were made.");
  process.exit(0);
}

if (!pending.length) {
  console.log("Nothing to send.");
  process.exit(0);
}

const transport = await loadTransport();
const rendered = renderSurveyEmail();
let sent = 0;
let failed = 0;
for (const [index, email] of pending.entries()) {
  const hash = recipientHash(email);
  const key = stateKey(email);
  try {
    const result = await transport.send({
      to: email,
      ...rendered,
      idempotencyKey: `${SURVEY_KEY}-${testEmail ? "test-" : ""}${hash}`,
    });
    state.sent[key] = { sentAt: new Date().toISOString(), providerMessageId: result.id };
    await saveState(state);
    sent++;
    console.log(`Sent ${index + 1}/${pending.length}`);
  } catch (error) {
    failed++;
    console.error(`Failed ${index + 1}/${pending.length}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(`Completed. Sent: ${sent}. Failed: ${failed}.`);
if (failed) process.exitCode = 1;
