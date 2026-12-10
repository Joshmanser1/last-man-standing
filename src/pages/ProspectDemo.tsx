import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import ManagedLeagueHero from "../components/ManagedLeagueHero";
import { postJsonWithAuth } from "../lib/apiAuth";

type Demo = { prospect_name: string; token: string; expires_at: string; created_at: string; revoked_at: string | null };
type PublicDemo = { prospect_name: string; logo_url: string | null; primary_colour: string | null; secondary_colour: string | null; prize: string | null; expires_at: string };
const link = (token: string) => `${window.location.origin}/demo#${token}`;
const csvCell = (value: string) => `"${value.replace(/"/g, '""')}"`;

export function ProspectDemoAdmin() {
  const [names, setNames] = useState("");
  const [logoUrl, setLogo] = useState("");
  const [primaryColour, setPrimary] = useState("");
  const [secondaryColour, setSecondary] = useState("");
  const [prize, setPrize] = useState("");
  const [expiryDays, setDays] = useState(30);
  const [demos, setDemos] = useState<Demo[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function load() {
    try {
      const response = await postJsonWithAuth("/api/admin", { action: "prospect-demo:list" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setDemos(result.demos);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to load demos"); }
  }
  useEffect(() => { void load(); }, []);
  async function create(e: React.FormEvent) {
    e.preventDefault(); setError(""); setBusy(true);
    try {
      const response = await postJsonWithAuth("/api/admin", { action: "prospect-demo:create", names: names.split(/\r?\n/).map(n => n.trim()).filter(Boolean), logoUrl, primaryColour, secondaryColour, prize, expiryDays });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setNames(""); setDemos(previous => [...result.demos, ...previous]);
    } catch (e) { setError(e instanceof Error ? e.message : "Unable to create demos"); }
    finally { setBusy(false); }
  }
  async function revoke(demo: Demo) {
    if (!window.confirm('Revoke this demo link? It will stop working immediately.')) return;
    setError(''); setBusy(true);
    try {
      const response = await postJsonWithAuth('/api/admin', { action: 'prospect-demo:revoke', token: demo.token });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setDemos(previous => previous.map(item => item.token === demo.token ? result.demo : item));
    } catch (e) { setError(e instanceof Error ? e.message : 'Unable to revoke demo'); }
    finally { setBusy(false); }
  }
  function exportCsv() {
    const rows = [["Prospect", "Link", "Expires at (UTC)"], ...demos.map(d => [d.prospect_name.replace(/^[\s\t\r\n]*[=+@-]/, "'$&"), link(d.token), d.expires_at])];
    const blob = new Blob([rows.map(row => row.map(csvCell).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const href = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = href; a.download = "prospect-demo-links.csv"; a.click(); URL.revokeObjectURL(href);
  }
  const input = "w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-900";
  return <div className="mx-auto max-w-4xl space-y-6"><Link to="/admin" className="text-emerald-700 underline">Back to admin</Link><h1 className="text-3xl font-bold">Prospect demo builder</h1><p>Enter one prospect per line. Branding and expiry apply to the whole batch.</p>
    <form onSubmit={create} className="grid gap-4 rounded-2xl border bg-white p-6 text-slate-900">
      <label>Prospect names (one per line, maximum 100)<textarea required value={names} onChange={e => setNames(e.target.value)} className={input} rows={4} /></label>
      <label>Logo URL (optional, approved managed-branding image only)<input type="url" value={logoUrl} onChange={e => setLogo(e.target.value)} className={input} /></label>
      <div className="grid gap-4 sm:grid-cols-2"><label>Primary colour (optional, #RRGGBB)<input value={primaryColour} onChange={e => setPrimary(e.target.value)} placeholder="#0f766e" className={input} /></label><label>Secondary colour (optional, #RRGGBB)<input value={secondaryColour} onChange={e => setSecondary(e.target.value)} placeholder="#059669" className={input} /></label></div>
      <label>Illustrative prize (optional)<input maxLength={200} value={prize} onChange={e => setPrize(e.target.value)} className={input} /></label>
      <label>Expires after (days)<input type="number" min={1} max={365} required value={expiryDays} onChange={e => setDays(Number(e.target.value))} className={input} /></label>
      <button disabled={busy} className="btn btn-primary" type="submit">{busy ? "Creating…" : "Create demo links"}</button>
    </form>
    {error && <p role="alert" className="text-red-700">{error}</p>}
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-bold">Demo links</h2><button className="btn btn-primary" onClick={exportCsv} disabled={!demos.length}>Export CSV</button></div>
    <p>Showing up to 1,000 most recent links, including expired demos.</p><ul className="space-y-3">{demos.map(d => <li key={d.token} className="rounded-xl border bg-white p-4 text-slate-900"><strong>{d.prospect_name}</strong> <span> - {d.revoked_at ? "Revoked" : new Date(d.expires_at).getTime() <= Date.now() ? "Expired" : "Active"} - expires {new Date(d.expires_at).toLocaleString()}</span> {!d.revoked_at && <button type="button" disabled={busy} onClick={() => void revoke(d)} className="ml-2 underline">Revoke</button>}<div className="break-all"><a className="text-emerald-700 underline" href={link(d.token)}>{link(d.token)}</a></div></li>)}</ul>
  </div>;
}
const teams = ["Arsenal", "Aston Villa", "Bournemouth", "Brentford", "Brighton", "Chelsea", "Crystal Palace", "Everton", "Fulham", "Liverpool", "Manchester City", "Newcastle"];
export function ProspectDemo() {
  const { token: legacyToken } = useParams();
  const [token] = useState(() => { try { return sessionStorage.getItem("fcc_prospect_demo_token") || legacyToken || ""; } catch { return legacyToken || ""; } });
  const [demo, setDemo] = useState<PublicDemo | null>(null);
  const [error, setError] = useState("");
  const [screen, setScreen] = useState<"landing" | "pick" | "confirmed">("landing");
  const [team, setTeam] = useState("");
  const [logo, setLogo] = useState<string>();
  useEffect(() => {
    if (!demo?.logo_url) return;
    const controller = new AbortController();
    (async () => {
      try {
        const url = new URL(demo.logo_url!);
        const base = new URL(import.meta.env.VITE_SUPABASE_URL);
        if (url.protocol !== 'https:' || url.origin !== base.origin || url.username || url.password || url.search || url.hash || !/^\/storage\/v1\/object\/public\/managed-branding\/managed-league-branding\/[a-z0-9-]+\/logo-[a-z0-9-]+\.(?:png|jpg|webp)$/i.test(url.pathname)) return;
        const response = await fetch(url.href, { redirect: 'error', referrerPolicy: 'no-referrer', credentials: 'omit', cache: 'no-store', signal: controller.signal });
        if (!response.ok || !/^image\/(png|jpeg|webp)$/i.test(response.headers.get('content-type') || '')) return;
        const blob = await response.blob();
        if (blob.size > 5 * 1024 * 1024) return;
        const data = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(blob); });
        const image = new Image(); image.src = data; await image.decode();
        if (!controller.signal.aborted) setLogo(data);
      } catch { /* Use the text fallback for missing, redirected, invalid or broken images. */ }
    })();
    return () => controller.abort();
  }, [demo]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/admin", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "prospect-demo:view", token }), signal: controller.signal }).then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error); setDemo(data.demo); }).catch(e => { if (e.name !== "AbortError") setError(e.message || "Unable to load demo"); });
    return () => controller.abort();
  }, [token]);
  if (error) return <main className="container-page py-12" role="alert"><h1 className="text-2xl font-bold">Demo unavailable</h1><p>{error}</p></main>;
  if (!demo) return <main className="container-page py-12">Loading demo…</main>;
  const colour = demo.secondary_colour || "#059669";
  return <main className="fcc-landing-shell min-h-screen text-white"><div className="mx-auto max-w-5xl px-4 py-8"><p className="mb-4 text-sm font-bold uppercase tracking-widest">Fantasy Command Centre · Prospect demo</p>
    <ManagedLeagueHero league={{ id: "demo", name: `${demo.prospect_name} Last-Man-Standing`, status: "upcoming", current_round: 1 }} theme={{ enabled: true, hostName: demo.prospect_name, hostLogoUrl: logo, primaryColour: demo.primary_colour || undefined, eyebrow: "Your branded competition" }} />
    {demo.prize && <div className="mb-4 rounded-xl border border-white/30 bg-black/30 p-4"><p>Illustrative prize: <strong>{demo.prize}</strong></p><p className="mt-2 font-semibold">Example prize only. This is a demonstration competition. No prize is being offered or awarded.</p></div>}
    {screen === "landing" && <section className="fcc-landing-panel rounded-2xl border border-white/10 p-6"><h2 className="text-3xl font-bold">Host. Join. Survive.</h2><p className="mt-4">Pick one team each round. Win and survive. Draw or lose and you&apos;re out.</p><button onClick={() => setScreen("pick")} style={{ backgroundColor: colour }} className="mt-6 rounded-lg px-5 py-3 font-bold text-white">Try making a pick</button></section>}
    {screen === "pick" && <section className="fcc-landing-panel rounded-2xl border border-white/10 p-6"><h2 className="text-2xl font-bold">Make your pick</h2><p className="mt-2">Choose one team to win this round.</p><div className="mt-5 grid gap-3 sm:grid-cols-2 md:grid-cols-3">{teams.map(t => <button key={t} aria-pressed={team === t} onClick={() => setTeam(t)} className={`rounded-xl border p-4 text-left ${team === t ? "border-white bg-white/20" : "border-white/20"}`}>{t}</button>)}</div><button disabled={!team} onClick={() => setScreen("confirmed")} style={{ backgroundColor: colour }} className="mt-6 rounded-lg px-5 py-3 font-bold text-white disabled:opacity-50">Confirm pick</button></section>}
    {screen === "confirmed" && <section className="fcc-landing-panel rounded-2xl border border-white/10 p-6" role="status"><h2 className="text-2xl font-bold">Pick confirmed</h2><p className="mt-3">You picked {team}. This is a simulation; no real pick has been submitted.</p><button onClick={() => setScreen("pick")} className="mt-5 underline">Try another pick</button></section>}
    <p className="mt-6 text-sm text-white/70">Demonstration only · No account required</p></div></main>;
}
