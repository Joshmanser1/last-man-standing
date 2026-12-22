import { useEffect, useState } from "react";
import { postJsonWithAuth } from "../lib/apiAuth";

type Props = { leagueId: string; name: string; code: string; additionalMembers: number | null; created?: boolean };

export function HostInvitePanel({ leagueId, name, code, additionalMembers, created = false }: Props) {
  const [deadline, setDeadline] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [showLink, setShowLink] = useState(false);
  const url = new URL("/private/join", window.location.origin);
  if (code) url.searchParams.set("code", code);
  const inviteUrl = code ? url.toString() : "";
  const inviteText = `Join my Last Man Standing league, ${name}! Pick a Premier League team to win each round. Join here: ${inviteUrl}`;

  useEffect(() => {
    let active = true;
    setDeadline(null);
    void (async () => {
      try {
        const response = await postJsonWithAuth("/api/league-state", { league_id: leagueId });
        if (!response.ok) throw new Error("Deadline unavailable");
        const data = await response.json();
        const firstRound = (data.rounds ?? []).find((round: any) => round.round_number === 1);
        const value = firstRound?.pick_deadline_utc;
        if (active && typeof value === "string" && Number.isFinite(Date.parse(value))) setDeadline(value);
      } catch { /* Do not guess a deadline if the authoritative read fails. */ }
    })();
    return () => { active = false; };
  }, [leagueId]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setMessage("Invitation link copied.");
      setShowLink(false);
    } catch {
      setShowLink(true);
      setMessage("Copy the invitation link below.");
    }
  }

  async function share() {
    if (!inviteUrl) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: `Join ${name}`, text: `Join my Last Man Standing league, ${name}! Pick a Premier League team to win each round.`, url: inviteUrl });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }
    await copyLink();
  }

  return <section className="card space-y-4 border-emerald-300/40 p-5" aria-label={created ? "League created" : "Invite players"}>
    <div>
      <p className="text-xs font-bold uppercase tracking-wide text-emerald-300">{created ? "League created" : "Your league"}</p>
      <h2 className="mt-1 text-xl font-bold">{name}</h2>
      <p className="mt-2 text-sm text-emerald-50/85">First-pick deadline: {deadline ? new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" }).format(new Date(deadline)) : "Unavailable — check your league before making a pick."}</p>
    </div>
    <div>
      <p className="font-semibold">Invite 5 players</p>
      <p className="mt-1 text-sm text-emerald-50/80">{additionalMembers === null ? "Confirmed player count unavailable until league details load." : `${additionalMembers} of 5 players joined (excluding you).`}</p>
    </div>
    {inviteUrl ? <>
      <details className="text-sm text-emerald-50/80">
        <summary className="cursor-pointer font-semibold">View invitation message</summary>
        <p className="mt-2 break-words">{inviteText}</p>
      </details>
      <div className="space-y-2">
        <button type="button" onClick={() => void share()} className="btn btn-primary w-full justify-center">Share invitation</button>
        <div className="grid gap-2" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 7rem), 1fr))" }}>
          <a href={`https://wa.me/?text=${encodeURIComponent(inviteText)}`} target="_blank" rel="noopener noreferrer" className="btn btn-ghost justify-center px-2 text-sm">WhatsApp</a>
          <button type="button" onClick={() => void copyLink()} className="btn btn-ghost justify-center px-2 text-sm">Copy invite link</button>
        </div>
      </div>
      {showLink && <input aria-label="League invitation link" value={inviteUrl} readOnly onFocus={event => event.currentTarget.select()} className="input w-full" />}
    </> : <p className="text-sm">The invite link is unavailable. Please reload this page.</p>}
    <p role="status" className="text-sm text-emerald-100">{message}</p>
  </section>;
}
