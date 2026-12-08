import React, { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useToast } from "../components/Toast";
import { supa } from "../lib/supabaseClient";
import { dataService } from "../data/service";
import { postJsonWithAuth } from "../lib/apiAuth";
import { getAttributionForJoin } from "../lib/attribution";
import { clearPendingPrivateJoin, consumePrivateJoin, rememberPrivateJoin } from "../lib/pendingPrivateJoin";
import {
  bindInviteAttributionToLeague,
  captureInviteAttribution,
  inviteEventProperties,
  trackFunnelEvent,
  trackInviteEventOnce,
} from "../lib/analytics";

type LeaguePreview = {
  name: string;
  current_round: number;
  pick_deadline_utc: string | null;
  managed_theme: ManagedThemePreview | null;
  player_count: number;
  round_one_picked_count: number | null;
  round_one_joining_open: boolean;
};

type ManagedThemePreview = {
  hostName: string;
  displayName?: string;
  hostLogoUrl?: string;
  primaryColour?: string;
  secondaryColour?: string;
  eyebrow?: string;
  tagline?: string;
};

const THE44_PRIZE_GBP = 50;
const PENDING_DISPLAY_NAME_KEY = "fcc_pending_display_name";

function readPendingDisplayName() {
  return sessionStorage.getItem(PENDING_DISPLAY_NAME_KEY)?.trim() ?? "";
}

function isHexColour(value: string | undefined, fallback: string) {
  return value && /^#[0-9a-f]{3,8}$/i.test(value) ? value : fallback;
}

function formatDeadline(value: string | null) {
  if (!value) return "To be confirmed";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "To be confirmed"
    : date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function formatUkDeadline(value: string | null) {
  if (!value || Number.isNaN(Date.parse(value))) return "To be confirmed";
  return `${new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long",
    hour: "numeric", minute: "2-digit", hour12: true,
  }).format(new Date(value))} UK time`;
}

function getInitials(value: string) {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "FCC";
}

export function PrivateLeagueJoin() {
  const [code, setCode] = useState(() => (new URLSearchParams(window.location.search).get("code") || "").toUpperCase());
  const [preview, setPreview] = useState<LeaguePreview | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(true);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [profileName, setProfileName] = useState(readPendingDisplayName);
  const [profileRequired, setProfileRequired] = useState(false);
  const landingTrackedForCode = useRef<string>("");
  const joinInFlight = useRef(false);

  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();

  useEffect(() => {
    const trimmed = code.trim().toUpperCase();
    if (!trimmed) {
      clearPendingPrivateJoin();
      setPreview(null);
      setLoadingPreview(false);
      setError("This invite link is missing a join code.");
      return;
    }

    let active = true;
    let consentListener: (() => void) | undefined;

    const loadPreview = async () => {
      setLoadingPreview(true);
      setError(null);
      try {
        const resp = await fetch("/api/league-by-code", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ join_code: trimmed }),
        });

        let body: any = null;
        try {
          body = await resp.json();
        } catch {}

        if (!active) return;

        if (!resp.ok || !body?.league?.name) {
          clearPendingPrivateJoin();
          setPreview(null);
          setError(
            resp.status === 404
              ? "This invite link is invalid or unavailable."
              : body?.error || "We couldn't load this invite preview."
          );
          return;
        }

        const loadedPreview = body.league as LeaguePreview;
        setPreview(loadedPreview);
        const trackLanding = () => {
          if (!active || landingTrackedForCode.current === trimmed) return;
          const attribution = captureInviteAttribution(window.location.search);
          const tracked = trackFunnelEvent(
            "league_landing_view",
            inviteEventProperties(attribution, {
              managed: !!loadedPreview.managed_theme,
              current_round: loadedPreview.current_round,
              ...(loadedPreview.managed_theme?.hostName
                ? { host_name: loadedPreview.managed_theme.hostName }
                : {}),
              ...(loadedPreview.managed_theme?.displayName
                ? { display_name: loadedPreview.managed_theme.displayName }
                : {}),
            })
          );
          if (tracked) landingTrackedForCode.current = trimmed;
        };
        trackLanding();
        consentListener = trackLanding;
        window.addEventListener("fcc:advertising-consent", consentListener);
        const path = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        const resumeUserId = consumePrivateJoin(location.state?.pendingPrivateJoin, path, trimmed);
        if (resumeUserId) void joinLeague(loadedPreview, trimmed, resumeUserId);
      } catch (err: any) {
        if (!active) return;
        clearPendingPrivateJoin();
        setPreview(null);
        setError(err?.message || "Failed to load this invite.");
      } finally {
        if (active) setLoadingPreview(false);
      }
    };

    void loadPreview();
    return () => {
      active = false;
      if (consentListener) window.removeEventListener("fcc:advertising-consent", consentListener);
    };
  }, [code]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (joinInFlight.current) return;
    setError(null);

    const trimmed = code.trim().toUpperCase();
    if (!trimmed) {
      setError("Enter an invite code first.");
      return;
    }

    if (!preview) {
      setError("This invite link is invalid or expired.");
      return;
    }

    try {
      const attribution = captureInviteAttribution(window.location.search);
      trackFunnelEvent(
        "join_clicked",
        inviteEventProperties(attribution, {
          managed: !!preview.managed_theme,
          current_round: preview.current_round,
          ...(preview.managed_theme?.hostName
            ? { host_name: preview.managed_theme.hostName }
            : {}),
          ...(preview.managed_theme?.displayName
            ? { display_name: preview.managed_theme.displayName }
            : {}),
        })
      );
    } catch { /* Analytics storage must not block the explicit join action. */ }

    await joinLeague(preview, trimmed);
  }

  async function joinLeague(leaguePreview: LeaguePreview, trimmed: string, resumeUserId?: string) {
    if (joinInFlight.current) return;
    joinInFlight.current = true;
    setError(null);
    try {
      setJoining(true);
      const { data } = await supa.auth.getUser();
      const user = data.user;
      if (resumeUserId && user?.id !== resumeUserId) {
        throw new Error("Your sign-in could not be confirmed. Please click Join to try again.");
      }
      if (!user?.id) {
        const next = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        const pendingPrivateJoin = rememberPrivateJoin(next);
        navigate(`/login?next=${encodeURIComponent(next)}`, { state: pendingPrivateJoin ? { pendingPrivateJoin } : null });
        return;
      }

      clearPendingPrivateJoin();
      const displayName = profileName.trim();
      if (profileRequired && !displayName) {
        setError("Choose a display name to continue.");
        return;
      }
      const joinRes = await postJsonWithAuth("/api/join-league", {
        join_code: trimmed,
        preserve_existing_membership: true,
        ...(displayName ? { display_name: displayName } : {}),
        ...getAttributionForJoin(trimmed),
      });

      let body: any = null;
      try {
        body = await joinRes.json();
      } catch {}

      if (!joinRes.ok) {
        if (body?.code === "profile_required") {
          setProfileRequired(true);
          setError(null);
          return;
        }
        setError(body?.error || "Failed to join league.");
        return;
      }

      const joinedLeagueId = typeof body?.league_id === "string" ? body.league_id : "";
      if (!joinedLeagueId) {
        setError("Joined the league, but we couldn't open it. Please try again from My Games.");
        return;
      }

      if (body?.membership_created === true) {
        try {
          const boundAttribution = bindInviteAttributionToLeague(joinedLeagueId);
          trackInviteEventOnce("league_joined", boundAttribution, {
            managed: !!leaguePreview.managed_theme,
            current_round: leaguePreview.current_round,
            ...(leaguePreview.managed_theme?.hostName
              ? { host_name: leaguePreview.managed_theme.hostName }
              : {}),
            ...(leaguePreview.managed_theme?.displayName
              ? { display_name: leaguePreview.managed_theme.displayName }
              : {}),
          });
        } catch { /* A committed membership must not appear to fail because of analytics. */ }
      }

      sessionStorage.removeItem(PENDING_DISPLAY_NAME_KEY);
      localStorage.setItem("active_league_id", joinedLeagueId);
      try {
        await dataService.getCurrentRound(joinedLeagueId);
      } catch {
        // active league selection does not depend on current-round lookup succeeding
      }

      toast(`Joined ${leaguePreview.name}`, { variant: "success" });
      navigate("/make-pick", { replace: true });
    } catch (err: any) {
      setError(err?.message || "Failed to join league.");
    } finally {
      joinInFlight.current = false;
      setJoining(false);
    }
  }

  const theme = preview?.managed_theme ?? null;
  // Scope by the successfully resolved invite code, never by a tracking slug.
  const isFccLms = !!preview && code.trim().toUpperCase() === "FCCLMS";
  const isMarkV2 = !!preview && code.trim().toUpperCase() === "MARKV2";
  const isThe44 = !!preview && code.trim().toUpperCase() === "T44LMS";
  const isConversionLanding = isFccLms || isMarkV2;
  const primary = isMarkV2 ? "#210747" : isHexColour(theme?.primaryColour, "#0f766e");
  const secondary = isMarkV2 ? "#F7E600" : isHexColour(theme?.secondaryColour, "#0f172a");
  const title = isMarkV2 ? "£50 Rollover" : theme?.displayName || preview?.name || "Private league";
  const ctaLabel = isMarkV2 ? "Join Mark's £50 LMS" : isFccLms ? "PLAY FREE — MAKE YOUR PICK" : theme?.hostName ? `JOIN ${theme.hostName.toUpperCase()}'S LEAGUE` : "JOIN LEAGUE";
  const joinForm = (
    <form onSubmit={handleSubmit} className="mt-4 space-y-3">
      {profileRequired && (
        <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
          <label className="label text-slate-900">Choose your display name</label>
          <p className="mt-1 text-xs text-slate-600">This is how other players will see you in the league.</p>
          <input
            className="input mt-3 w-full"
            value={profileName}
            onChange={(e) => setProfileName(e.target.value)}
            placeholder="Your display name"
            autoComplete="nickname"
            autoFocus
          />
        </div>
      )}
      <button type="submit" className={`btn w-full border-0 font-bold ${isMarkV2 ? "text-[#210747] hover:brightness-105" : "bg-emerald-500 text-slate-950 hover:bg-emerald-400"}`} style={isMarkV2 ? { backgroundColor: secondary } : undefined} disabled={joining}>
        {joining ? "Joining..." : ctaLabel}
      </button>
      {error && <div className="rounded-lg border border-rose-100 bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</div>}
    </form>
  );

  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 px-0 py-1 sm:py-4">
      {loadingPreview && (
        <section className="rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-xl font-bold text-slate-900">Loading your league invite...</h1>
          <p className="mt-2 text-sm text-slate-600">Checking the league details.</p>
        </section>
      )}

      {!loadingPreview && !preview && (
        <section className="rounded-3xl border border-slate-200 bg-white p-6 text-center shadow-sm">
          <h1 className="text-xl font-bold text-slate-900">Invite unavailable</h1>
          <p className="mt-2 text-sm text-slate-600">{error || "Enter a valid invite code to view this league."}</p>
          <div className="mx-auto mt-5 max-w-xs text-left">
            <label className="label">Invite code</label>
            <input className="input mt-1 w-full uppercase" placeholder="ABC123" value={code} onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 10))} autoFocus />
          </div>
        </section>
      )}

      {preview && (
        <>
          <section
            className="overflow-hidden rounded-3xl border border-slate-200 shadow-sm"
            style={{ background: `linear-gradient(145deg, ${primary} 0%, ${isMarkV2 ? "#120426" : secondary} 100%)` }}
          >
            <div className="bg-black/50 px-4 py-4 text-white sm:px-8 sm:py-6">
              <div className="flex min-w-0 items-center gap-3">
                {theme?.hostLogoUrl ? (
                  <img src={theme.hostLogoUrl} alt={`${theme.hostName} logo`} className="h-14 w-14 flex-none rounded-2xl border border-white/25 bg-white/10 object-cover" />
                ) : (
                  <div className="flex h-14 w-14 flex-none items-center justify-center rounded-2xl border border-white/25 bg-white/10 text-lg font-bold">{getInitials(theme?.hostName || "FCC")}</div>
                )}
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-white/75">{theme?.eyebrow || (theme ? "Community league" : "Fantasy Command Centre")}</p>
                  <p className="text-base font-bold leading-tight tracking-wide">{theme?.hostName || "Fantasy Command Centre"}</p>
                </div>
              </div>
              <h1 className="mt-3 text-2xl font-bold uppercase leading-tight tracking-[0.04em] sm:text-4xl">{title}</h1>
              {!isConversionLanding && !/last man standing/i.test(title) && <p className="mt-1 text-sm font-semibold uppercase tracking-wide text-white/90">Last Man Standing</p>}
              {isThe44 && <div className="mt-3 inline-block rounded-xl border border-emerald-200/50 bg-emerald-400 px-3 py-2 text-slate-950"><p className="text-lg font-extrabold leading-tight">£{THE44_PRIZE_GBP} prize pot</p><p className="text-xs font-bold">Free to enter</p></div>}
              {isMarkV2 && <p className="mt-1 text-sm font-semibold text-white/85">{theme?.displayName || preview.name}</p>}
              {isConversionLanding ? (
                <>
                  <p className={`mt-2 text-xs font-bold uppercase tracking-wide ${isMarkV2 ? "text-[#F7E600]" : "text-emerald-100"}`}>{isMarkV2 ? "Free Entry · Starts FPL GW9" : "FREE TO ENTER · NO CARD REQUIRED"}</p>
                  <p className="mt-2 text-sm text-white/85">{isMarkV2 ? "Pick a Premier League team to win each round. Survive and progress." : "Think you know Premier League football?"}</p>
                  {joinForm}
                  <p className="mt-3 text-sm text-white/85">
                    {preview.current_round === 1 ? "First picks lock:" : "Picks lock:"}{" "}
                    <span className="font-semibold">{formatUkDeadline(preview.pick_deadline_utc)}</span>
                  </p>
                </>
              ) : (
                <p className="mt-2 max-w-xl text-sm leading-5 text-white/90 sm:text-base">{theme?.tagline || "One team. One win. Survive and go again."}</p>
              )}
            </div>
          </section>

          <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
            {isFccLms && <p className="mb-4 text-sm leading-6 text-slate-600">{theme?.tagline || "One team. One win. Survive and go again."}</p>}
            {isMarkV2 && <p className="mb-4 text-sm leading-6 text-slate-600">91 entered the last competition. After five rounds, nobody won. We're going again.</p>}
            <div className="grid grid-cols-2 gap-2 sm:gap-4">
              <div className="min-w-0 rounded-xl bg-slate-50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Current round</p><p className="mt-1 text-base font-bold text-slate-900">Round {preview.current_round}</p></div>
              <div className="min-w-0 rounded-xl bg-slate-50 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Pick deadline</p><p className="mt-1 text-sm font-semibold leading-5 text-slate-900">{formatDeadline(preview.pick_deadline_utc)}</p></div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-slate-600">
              <span><strong className="font-semibold text-slate-900">Players:</strong> {preview.player_count}</span>
              {preview.round_one_joining_open && (
                <span><strong className="font-semibold text-slate-900">Picked:</strong> {preview.round_one_picked_count ?? 0}</span>
              )}
            </div>
            {!isConversionLanding && joinForm}
            <div className="mt-5 border-t border-slate-100 pt-5">
              <h2 className="text-base font-bold text-slate-900">Last Man Standing</h2>
              <ul className="mt-2 space-y-1 text-sm leading-6 text-slate-600"><li>Pick one Premier League team each round.</li><li>Win and you survive.</li><li>Draw, lose or miss your pick and you're out.</li><li>You can't reuse a team.</li></ul>
            </div>
            {isThe44 && <div className="mt-5 border-t border-slate-100 pt-5"><h2 className="text-base font-bold text-slate-900">Prize &amp; Payment</h2><p className="mt-2 text-sm leading-6 text-slate-600">The £{THE44_PRIZE_GBP} prize pot is jointly funded by The 44 and FCC. The prize can be paid via bank transfer, PayPal or an agreed gift voucher.</p><p className="mt-2 text-sm leading-6 text-slate-600">If no players survive a round, there is no winner and the competition awaits a rollover decision.</p></div>}
          </section>
        </>
      )}
    </div>
  );
}

export default PrivateLeagueJoin;
