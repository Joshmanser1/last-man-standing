import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";

type Req = { method?: string; headers?: Record<string, string | string[] | undefined>; body?: unknown };
type Res = { statusCode: number; setHeader: (key: string, value: string) => void; end: (body: string) => void };
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const string = (v: unknown) => typeof v === "string" ? v.trim() : "";
function send(res: Res, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.end(JSON.stringify(body));
}
export default async function handler(req: Req, res: Res) {
  if (req.method !== "POST") return send(res, 405, { error: "Method not allowed" });
  const body = record(req.body) ? req.body : {};
  const url = process.env.SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY)?.trim();
  if (!url || !serviceKey || !anonKey) return send(res, 500, { error: "Server configuration unavailable" });
  const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  if (body.action === "view") {
    const token = string(body.token);
    if (!/^[a-f0-9]{64}$/.test(token)) return send(res, 404, { error: "Demo unavailable or expired" });
    const { data, error } = await db.from("prospect_demos").select("prospect_name,logo_url,primary_colour,secondary_colour,prize,expires_at").eq("token", token).is("revoked_at", null).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error) return send(res, 502, { error: "Unable to load demo" });
    if (!data) return send(res, 404, { error: "Demo unavailable or expired" });
    return send(res, 200, { demo: data });
  }
  const authorization = req.headers?.authorization;
  const match = typeof authorization === "string" ? /^Bearer (.+)$/i.exec(authorization) : null;
  if (!match) return send(res, 401, { error: "Unauthorized" });
  const auth = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: { user }, error: authError } = await auth.auth.getUser(match[1]);
  if (authError || !user) return send(res, 401, { error: "Unauthorized" });
  const { data: admin, error: adminError } = await db.from("site_admins").select("user_id").eq("user_id", user.id).maybeSingle();
  if (adminError) return send(res, 502, { error: "Unable to verify access" });
  if (!admin) return send(res, 403, { error: "Forbidden" });
  if (body.action === "list") {
    const { data, error } = await db.from("prospect_demos").select("prospect_name,token,expires_at,created_at,revoked_at").order("created_at", { ascending: false }).limit(1000);
    return error ? send(res, 502, { error: "Unable to list demos" }) : send(res, 200, { demos: data });
  }
  if (body.action === "revoke") {
    const token = string(body.token);
    if (!/^[a-f0-9]{64}$/.test(token)) return send(res, 400, { error: "Invalid demo" });
    const { data, error } = await db.from("prospect_demos").update({ revoked_at: new Date().toISOString() }).eq("token", token).is("revoked_at", null).select("prospect_name,token,expires_at,created_at,revoked_at").maybeSingle();
    if (error) return send(res, 502, { error: "Unable to revoke demo" });
    return data ? send(res, 200, { demo: data }) : send(res, 404, { error: "Demo unavailable or already revoked" });
  }
  if (body.action !== "create") return send(res, 400, { error: "Invalid action" });
  const names = Array.isArray(body.names) ? body.names.map(string) : [];
  const logo = string(body.logoUrl), primary = string(body.primaryColour), secondary = string(body.secondaryColour), prize = string(body.prize);
  const days = Number(body.expiryDays);
  let validLogo = !logo;
  try {
    if (logo) {
      const parsed = new URL(logo), base = new URL(url);
      validLogo = parsed.protocol === "https:" && parsed.origin === base.origin && !parsed.username && !parsed.password && !parsed.search && !parsed.hash && /^\/storage\/v1\/object\/public\/managed-branding\/managed-league-branding\/[a-z0-9-]+\/logo-[a-z0-9-]+\.(?:png|jpg|webp)$/i.test(parsed.pathname) && logo.length <= 2048;
    }
  } catch { validLogo = false; }
  if (!names.length || names.length > 100 || names.some(n => !n || n.length > 120) || !validLogo || (primary && !/^#[0-9a-f]{6}$/i.test(primary)) || (secondary && !/^#[0-9a-f]{6}$/i.test(secondary)) || prize.length > 200 || !Number.isInteger(days) || days < 1 || days > 365) return send(res, 400, { error: "Invalid demo details" });
  const expires_at = new Date(Date.now() + days * 86400000).toISOString();
  const rows = names.map(prospect_name => ({ prospect_name, token: randomBytes(32).toString("hex"), logo_url: logo || null, primary_colour: primary || null, secondary_colour: secondary || null, prize: prize || null, expires_at, created_by: user.id }));
  const { data, error } = await db.from("prospect_demos").insert(rows).select("prospect_name,token,expires_at,created_at");
  return error ? send(res, 502, { error: "Unable to create demos" }) : send(res, 200, { demos: data });
}
