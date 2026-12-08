// One-off local sender. Load the existing configuration with --env-file=.env.local.
// Preview: node --env-file=.env.local scripts/send-mark-telegram-update.mjs --preview
// Test: add --send-test --test-email=you@example.com (never combined with --send-all).
// Full cohort: add --send-all. No deployment is needed.
import { createHash } from "node:crypto";
import { open, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { createClient } from "@supabase/supabase-js";

const LEAGUE_ID = "b457c805-f460-497c-8ed5-a7864d61f822";
const CAMPAIGN = "mark-telegram-update-v1";
const CTA_URL = "https://lms.fantasycommandcentre.co.uk/t/telegram-mark";
const STATE_URL = new URL("./send-mark-telegram-update.sent.local", import.meta.url);
const TEMP_URL = new URL("./send-mark-telegram-update.sent.tmp.local", import.meta.url);
const LOCK_URL = new URL("./send-mark-telegram-update.lock.local", import.meta.url);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function parseArgs(args) {
  const allowed = new Set(["--preview", "--send-test", "--send-all"]);
  if (args.some(arg => !allowed.has(arg) && !arg.startsWith("--test-email="))) {
    throw new Error("Unknown argument. Use --preview, --send-test --test-email=ADDRESS, or --send-all.");
  }
  if (new Set(args).size !== args.length || args.filter(arg => arg.startsWith("--test-email=")).length > 1) {
    throw new Error("Duplicate arguments are not allowed.");
  }
  const testArg = args.find(arg => arg.startsWith("--test-email="));
  const testEmail = testArg?.slice("--test-email=".length).trim().toLowerCase();
  const sendTest = args.includes("--send-test");
  const sendAll = args.includes("--send-all");
  const preview = args.includes("--preview");
  if (testArg && !EMAIL_RE.test(testEmail)) throw new Error("Supply a valid --test-email address.");
  if (sendAll && (sendTest || testArg)) throw new Error("--send-all cannot be combined with test arguments.");
  if (sendTest && !testEmail) throw new Error("--send-test requires --test-email=ADDRESS.");
  if (testArg && !sendTest) throw new Error("--test-email requires --send-test.");
  if (preview && (sendTest || sendAll)) throw new Error("--preview cannot be combined with send flags.");
  return { testEmail, sendTest, sendAll, preview };
}

function requiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export async function loadCohort(supabase) {
  const players = [];
  // Deliberately no is_active filter: eliminated players are part of this update.
  for (let from = 0;; from += 500) {
    const { data, error } = await supabase.from("memberships").select("player_id")
      .eq("league_id", LEAGUE_ID).order("player_id").range(from, from + 499);
    if (error) throw new Error(`Mark membership lookup failed: ${error.message}`);
    const rows = data ?? [];
    players.push(...rows.map(row => row.player_id).filter(Boolean));
    if (rows.length < 500) break;
  }
  const uniquePlayers = [...new Set(players)];
  const emails = [];
  let missingAuthEmails = 0;
  for (const playerId of uniquePlayers) {
    // Auth is authoritative; do not use profiles, membership email fields or caller input.
    const { data, error } = await supabase.auth.admin.getUserById(playerId);
    if (error) throw new Error(`Authoritative Auth lookup failed: ${error.message}`);
    const email = data?.user?.email?.trim().toLowerCase() ?? "";
    if (EMAIL_RE.test(email)) emails.push(email);
    else missingAuthEmails++;
  }
  return { membershipCount: players.length, uniquePlayerCount: uniquePlayers.length,
    missingAuthEmails, duplicateEmails: emails.length - new Set(emails).size,
    recipients: [...new Set(emails)].sort() };
}

export function renderEmail() {
  const subject = "Only 2 remain in Mark's Last Man Standing 👀";
  const text = `Hi,

Just 2 players remain in Mark’s Last Man Standing. 👀

From 91 players at the start, we’re now one result away from potentially crowning the winner.

A quick FCC update while we’re here: we’ve now opened our managed competitions up so existing players can enter more than one at the same time.

So playing in Mark’s league won’t stop you joining future FCC competitions.

We’ve already got another £100 Last Man Standing starting this weekend, with more competitions planned.

The easiest way to hear about new leagues, deadlines and results is through the FCC Telegram:

Join the FCC Telegram →
${CTA_URL}

Good luck to the final two — and thanks to everyone who’s taken part.

Fantasy Command Centre`;
  const html = `<!doctype html><html><body style="margin:0;background:#10201c;font-family:Arial,sans-serif;color:#10201c">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border-radius:18px">
<tr><td style="padding:30px 28px;font-size:17px;line-height:1.55">
<p>Hi,</p>
<p><strong>Just 2 players remain in Mark’s Last Man Standing.</strong> 👀</p>
<p>From 91 players at the start, we’re now one result away from potentially crowning the winner.</p>
<p>A quick FCC update while we’re here: we’ve now opened our managed competitions up so existing players can enter more than one at the same time.</p>
<p>So playing in Mark’s league won’t stop you joining future FCC competitions.</p>
<p>We’ve already got another <strong>£100 Last Man Standing</strong> starting this weekend, with more competitions planned.</p>
<p>The easiest way to hear about new leagues, deadlines and results is through the FCC Telegram:</p>
<p style="margin:28px 0;text-align:center"><a href="${CTA_URL}" style="display:inline-block;background:#16a36a;color:#fff;text-decoration:none;font-weight:700;padding:14px 24px;border-radius:9px">Join the FCC Telegram →</a></p>
<p>Good luck to the final two — and thanks to everyone who’s taken part.</p>
<p>Fantasy Command Centre</p>
</td></tr></table></td></tr></table></body></html>`;
  return { subject, text, html };
}

async function loadState() {
  try {
    const state = JSON.parse(await readFile(STATE_URL, "utf8"));
    if (state?.campaign !== CAMPAIGN || !state.deliveries || typeof state.deliveries !== "object"
      || Array.isArray(state.deliveries)) throw new Error("Invalid delivery ledger; refusing to send.");
    return state;
  } catch (error) {
    if (error.code === "ENOENT") return { campaign: CAMPAIGN, deliveries: {} };
    throw error;
  }
}

async function saveState(state) {
  await writeFile(TEMP_URL, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  await rename(TEMP_URL, STATE_URL);
}

async function loadTransport() {
  const result = await build({
    entryPoints: [fileURLToPath(new URL("../server/email/resendTransport.ts", import.meta.url))],
    bundle: true, write: false, platform: "node", format: "esm", logLevel: "silent",
  });
  const moduleUrl = `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`;
  return (await import(moduleUrl)).createResendTransport({
    apiKey: requiredEnv("RESEND_API_KEY"), from: requiredEnv("SERVICE_EMAIL_FROM"),
    replyTo: requiredEnv("SERVICE_EMAIL_REPLY_TO"),
  });
}

export async function main(args = process.argv.slice(2)) {
  const options = parseArgs(args);
  const supabase = createClient(process.env.SUPABASE_URL?.trim() || requiredEnv("VITE_SUPABASE_URL"),
    requiredEnv("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
  const cohort = await loadCohort(supabase);
  const rendered = renderEmail();
  console.log(`Mode: ${options.sendAll ? "SEND ALL" : options.sendTest ? "SINGLE TEST" : "DRY RUN"}`);
  console.log(`Mark membership rows: ${cohort.membershipCount}; unique players: ${cohort.uniquePlayerCount}`);
  console.log(`Unique authoritative recipient count: ${cohort.recipients.length}`);
  console.log(`Missing/invalid Auth email: ${cohort.missingAuthEmails}; duplicate emails removed: ${cohort.duplicateEmails}`);
  console.log(`Subject: ${rendered.subject}`);
  console.log("Provider: Resend (existing FCC service email transport)");
  console.log(`From: ${requiredEnv("SERVICE_EMAIL_FROM")}`);
  console.log(`Reply-to: ${requiredEnv("SERVICE_EMAIL_REPLY_TO")}`);
  console.log("Test command: node --env-file=.env.local scripts/send-mark-telegram-update.mjs --send-test --test-email=you@example.com");
  console.log("Full-send command: node --env-file=.env.local scripts/send-mark-telegram-update.mjs --send-all");
  if (options.preview) console.log(`\nPlain text:\n${rendered.text}\n\nHTML:\n${rendered.html}`);

  let lock;
  try {
    if (options.sendAll || options.sendTest) {
      lock = await open(LOCK_URL, "wx", 0o600);
      await lock.writeFile(`PID ${process.pid}\n`);
    }
    const state = await loadState();
    const recipients = options.sendTest ? [options.testEmail] : cohort.recipients;
    const keyFor = email => `${options.sendTest ? "test" : "cohort"}:${createHash("sha256").update(email).digest("hex")}`;
    // Every attempted send is retained, including ambiguous failures. Never automatically
    // resend an attempt: inspect the ledger/provider manually before any recovery.
    const pending = recipients.filter(email => !Object.hasOwn(state.deliveries, keyFor(email)));
    const skipped = recipients.length - pending.length;
    console.log(`Selected recipients: ${recipients.length}; already attempted/skipped: ${skipped}; pending: ${pending.length}`);
    if (!options.sendAll && !options.sendTest) {
      console.log(`Dry run: accepted=0 failed=0 skipped=${skipped} would-send=${pending.length}. No provider calls or local ledger writes.`);
      return;
    }
    let accepted = 0;
    let failed = 0;
    if (pending.length) {
      const transport = await loadTransport();
      for (const email of pending) {
        const key = keyFor(email);
        state.deliveries[key] = { status: "attempting", attemptedAt: new Date().toISOString() };
        await saveState(state); // Stop before contacting the provider if persistence fails.
        let result;
        try {
          result = await transport.send({ to: email, ...rendered,
            idempotencyKey: `${CAMPAIGN}-${key.replace(":", "-")}` });
        } catch (error) {
          failed++;
          state.deliveries[key].status = "failed";
          await saveState(state);
          console.error(`Failed attempt ${accepted + failed}/${pending.length}: ${error.message}`);
          continue;
        }
        accepted++;
        state.deliveries[key] = { ...state.deliveries[key], status: "accepted", providerMessageId: result.id };
        await saveState(state); // Abort on a ledger error; do not continue with uncertain state.
        console.log(`Accepted ${accepted + failed}/${pending.length}`);
      }
    }
    console.log(`Completed: accepted=${accepted} failed=${failed} skipped=${skipped}`);
    if (failed) process.exitCode = 1;
  } finally {
    if (lock) {
      await lock.close();
      await unlink(LOCK_URL);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
