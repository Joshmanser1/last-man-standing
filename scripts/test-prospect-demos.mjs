import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { build } from 'esbuild';
import { createRequire } from 'node:module';
import { readdir } from 'node:fs/promises';
const { outputFiles } = await build({ entryPoints: ['api/admin.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['@supabase/supabase-js'], logLevel: 'silent' });
const bundled = { exports: {} };
new Function('require', 'module', 'exports', outputFiles[0].text)(createRequire(import.meta.url), bundled, bundled.exports);
const handler = bundled.exports.default;

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SERVICE_ROLE_KEY = "service";
process.env.SUPABASE_ANON_KEY = "anon";
const rows = [];
globalThis.fetch = async (input, options = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url);
  const headers = new Headers(options.headers);
  const response = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  if (url.pathname === "/auth/v1/user") return headers.get("authorization") === "Bearer admin" ? response({ id: "admin-id" }) : headers.get("authorization") === "Bearer user" ? response({ id: "user-id" }) : response({ message: "bad token" }, 401);
  if (url.pathname.endsWith("/site_admins")) return response(url.searchParams.get("user_id") === "eq.admin-id" ? { user_id: "admin-id" } : null);
  if (url.pathname.endsWith("/prospect_demos")) {
    if (options.method === "POST") { const added = JSON.parse(options.body); rows.push(...added); return response(added, 201); }
    const token = url.searchParams.get("token");
    if (token) assert.equal(url.searchParams.get('revoked_at'), 'is.null');
    if (options.method === 'PATCH') {
      const row = rows.find(r => `eq.${r.token}` === token && !r.revoked_at);
      if (row) Object.assign(row, JSON.parse(options.body));
      return response(row || null);
    }
    if (token) return response(rows.find(r => `eq.${r.token}` === token && !r.revoked_at && new Date(r.expires_at) > new Date()) || null);
    return response(rows);
  }
  throw new Error(`Unexpected request ${url}`);
};
async function callRaw(body, token) {
  let output; const res = { statusCode: 0, headers: {}, setHeader(key, value) { this.headers[key] = value; }, end(value) { output = JSON.parse(value); } };
  await handler({ method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body }, res);
  return { status: res.statusCode, body: output, headers: res.headers };
}
async function call(body, token) {
  let output; const res = { statusCode: 0, setHeader() {}, end(value) { output = JSON.parse(value); } };
  const request = { method: 'POST', body: { ...body, action: `prospect-demo:${body.action}` } };
  Object.defineProperty(request, 'headers', { get: () => token ? { authorization: `Bearer ${token}` } : {} });
  await handler(request, res);
  return { status: res.statusCode, body: output };
}
assert.equal((await callRaw({ action: 'site-admin-status' })).status, 401);
assert.deepEqual((await callRaw({ action: 'site-admin-status' }, 'user')).body, { is_site_admin: false });
assert.equal((await callRaw({ action: 'list-leagues' }, 'user')).status, 403);
assert.equal((await call({ action: 'run-league-tick' }, 'admin')).status, 400);
assert.equal((await callRaw({ action: 'prospect-demo:view', token: 'a'.repeat(64) })).headers['Cache-Control'], 'no-store');
assert.equal((await call({ action: "create" })).status, 401);
assert.equal((await call({ action: "create" }, "user")).status, 403);
const created = await call({ action: "create", names: ["One", "Two"], expiryDays: 30 }, "admin");
assert.equal(created.status, 200); assert.equal(rows.length, 2); assert.notEqual(rows[0].token, rows[1].token);
assert.equal((await call({ action: "view", token: rows[0].token })).status, 200);
assert.equal((await call({ action: "view", token: "a".repeat(64) })).status, 404);
rows[0].expires_at = "2000-01-01T00:00:00Z";
assert.equal((await call({ action: "view", token: rows[0].token })).status, 404);
assert.equal((await call({ action: 'list' })).status, 401);
assert.equal((await call({ action: 'list' }, 'user')).status, 403);
assert.equal((await call({ action: 'revoke', token: rows[1].token })).status, 401);
assert.equal((await call({ action: 'revoke', token: rows[1].token }, 'user')).status, 403);
assert.equal((await call({ action: 'revoke', token: rows[1].token }, 'admin')).status, 200);
assert.equal((await call({ action: 'view', token: rows[1].token })).status, 404);
assert.equal((await call({ action: 'revoke', token: rows[1].token }, 'admin')).status, 404);
assert.equal((await call({ action: 'create', names: ['One'], expiryDays: 1, logoUrl: 'https://evil.example/logo.png' }, 'admin')).status, 400);
assert.equal((await call({ action: 'create', names: ['One'], expiryDays: 1, logoUrl: 'https://example.supabase.co/storage/v1/object/public/managed-branding/managed-league-branding/abc/logo-abc.png?redirect=https://evil.example' }, 'admin')).status, 400);
assert.equal((await call({ action: 'create', names: ['One'], expiryDays: 1, logoUrl: 'https://example.supabase.co/storage/v1/object/public/managed-branding/managed-league-branding/abc/logo-abc.png' }, 'admin')).status, 200);
assert.equal((await call({ action: "create", names: ["One"], expiryDays: 0 }, "admin")).status, 400);
const entries = (await readdir(new URL('../api/', import.meta.url), { withFileTypes: true, recursive: true })).filter(item => item.isFile() && /\.(ts|js|mjs|cjs)$/.test(item.name));
assert.equal(entries.length, 12, 'The deployed API must contain exactly 12 function entry points');
const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
const demoHeaders = config.headers.find(h => h.source === '/demo/:path*').headers;
for (const [key, value] of [['X-Robots-Tag', 'noindex, nofollow, noarchive'], ['Referrer-Policy', 'no-referrer'], ['Cache-Control', 'no-store']]) assert.equal(demoHeaders.find(h => h.key === key)?.value, value);
const demoCsp = demoHeaders.find(h => h.key === 'Content-Security-Policy').value;
assert.equal(demoCsp.match(/(?:^|;)\s*img-src\s+([^;]+)/)?.[1], "'self' data: https://resources.premierleague.com");
const db = new PGlite();
await db.exec("create schema auth; create table auth.users(id uuid primary key); create role anon; create role authenticated; create role service_role;");
await db.exec(await readFile(new URL("../sql/2026-12-10-prospect-demos.sql", import.meta.url), "utf8"));
await db.exec(await readFile(new URL("../sql/2026-12-10-prospect-demo-revocation.sql", import.meta.url), "utf8"));
const result = await db.query("select relrowsecurity from pg_class where oid = 'public.prospect_demos'::regclass");
assert.equal(result.rows[0].relrowsecurity, true);
const privileges = await db.query("select has_table_privilege('anon', 'public.prospect_demos', 'select') as anon, has_table_privilege('authenticated', 'public.prospect_demos', 'select') as authenticated, has_table_privilege('anon', 'public.prospect_demos', 'insert,update,delete') as writes");
assert.deepEqual(privileges.rows[0], { anon: false, authenticated: false, writes: false });
const grants = await db.query("select has_column_privilege('service_role', 'public.prospect_demos', 'revoked_at', 'update') as revoke, has_column_privilege('service_role', 'public.prospect_demos', 'prospect_name', 'update') as name_update");
assert.deepEqual(grants.rows[0], { revoke: true, name_update: false });
await db.close();
console.log("Prospect demo authorization, expiry, unique links and database isolation checks passed.");
