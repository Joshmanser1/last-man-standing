import { displayNameOrFallback } from "../lib/displayName";
// src/pages/PrivateLeagueCreate.tsx
import React, { useEffect, useMemo, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { FplGwSelect } from "../components/FplGwSelect";
import { HostInvitePanel } from "../components/HostInvitePanel";
import { useToast } from "../components/Toast";
import { dataService } from "../data/service";
import { getEffectiveUserId, isCurrentUserSiteAdmin } from "../lib/auth";
import { postJsonWithAuth } from "../lib/apiAuth";

type PrivateLeague = {
  id: string;
  name: string;
  ownerId: string;
  createdAt: string;
  startDateUtc?: string;      // FPL GW deadline_time
  fplStartEvent?: number;     // FPL event id (1â€“38)
  inviteCode: string;         // unique, human-friendly
  managed: boolean;
};

type PrivateMembership = {
  leagueId: string;
  playerId: string;
  joinedAt: string;
  displayName?: string;
};

type PrivateStore = {
  leagues: PrivateLeague[];
  memberships: PrivateMembership[];
};

type PostJoinState = {
  leagueId: string;
  leagueName: string;
  roundNumber?: number;
  deadlineUtc?: string;
};

// --------- helpers ---------

function generateInviteCode(existing: Set<string>): string {
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
  while (true) {
    let code = "";
    for (let i = 0; i < 6; i++) code += alphabet[Math.floor(Math.random() * alphabet.length)];
    if (!existing.has(code)) return code;
  }
}

function getPlayerId() {
  return localStorage.getItem("player_id") || "anon-player";
}

function getShareUrl(code: string) {
  const url = new URL(window.location.origin);
  url.pathname = "/private/join";
  url.searchParams.set("code", code);
  return url.toString();
}

function formatUkDeadline(value: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" }).format(new Date(value));
}

// --------- main page ---------

export function PrivateLeagueCreate() {
  const navigate = useNavigate();
  const location = useLocation();
  const createMode = location.pathname === "/private/create";
  const toast = useToast();
  const [store, setStore] = useState<PrivateStore>({ leagues: [], memberships: [] });

  const [name, setName] = useState("");
  const [startEventId, setStartEventId] = useState<number | null>(null);
  const [startDeadlineISO, setStartDeadlineISO] = useState<string | null>(null);

  const [joinCode, setJoinCode] = useState("");
  const [activeLeagueId, setActiveLeagueId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string>("");
  const [authUserId, setAuthUserId] = useState<string | null>(null);
  const [isSiteAdmin, setIsSiteAdmin] = useState(false);
  const [myLeagueIds, setMyLeagueIds] = useState<Set<string>>(new Set());
  const [joining, setJoining] = useState(false);
  const [postJoin, setPostJoin] = useState<PostJoinState | null>(null);
  const [createdLeague, setCreatedLeague] = useState<PrivateLeague | null>(null);
  const [creating, setCreating] = useState(false);

  const playerId = getPlayerId();

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    if (code) setJoinCode(code.toUpperCase());
  }, []);

  const reloadStore = async () => {
    const uid = (await getEffectiveUserId()) || localStorage.getItem("player_id");
    setAuthUserId(uid);
    setIsSiteAdmin(await isCurrentUserSiteAdmin());
    if (!uid) {
      setMyLeagueIds(new Set());
      setStore({ leagues: [], memberships: [] });
      return;
    }

    const leaguesResp = await postJsonWithAuth("/api/user-leagues", { user_id: uid });
    if (!leaguesResp.ok) throw new Error("Failed to load visible leagues");
    const leaguesData = (await leaguesResp.json()) as Array<any>;

    const leagueIds = Array.from(
      new Set((leaguesData ?? []).map((l: any) => l.id as string).filter(Boolean))
    );
    setMyLeagueIds(new Set(leagueIds));
    if (leagueIds.length === 0) {
      setStore({ leagues: [], memberships: [] });
      return;
    }

    const privateLeagues = (leaguesData ?? [])
      .filter((l: any) => l.is_public !== true)
      .map((l: any) => ({
        id: l.id as string,
        name: l.name as string,
        ownerId: (l.created_by as string) ?? "",
        createdAt: (l.created_at as string) ?? new Date().toISOString(),
        startDateUtc: (l.start_date_utc as string) ?? undefined,
        fplStartEvent: (l.fpl_start_event as number) ?? undefined,
        inviteCode: (l.join_code as string) ?? "",
        managed: l.managed_theme?.managed === true,
      })) as PrivateLeague[];

    const memberBatches = await Promise.all(
      privateLeagues.map(async (l) => {
        const resp = await postJsonWithAuth("/api/league-members", {
          league_id: l.id,
        });
        if (!resp.ok) throw new Error("Failed to load league members");
        return (await resp.json()) as Array<any>;
      })
    );

    const memberships = memberBatches
      .flat()
      .map((m: any) => ({
        leagueId: m.league_id as string,
        playerId: m.player_id as string,
        joinedAt: m.joined_at as string,
        displayName: (m.display_name as string | null) ?? undefined,
      })) as PrivateMembership[];

    setStore({ leagues: privateLeagues, memberships });
  };

  useEffect(() => {
    let mounted = true;
    const load = async () => {
      try {
        await reloadStore();
      } catch (err: any) {
        if (mounted) showFeedback(err?.message ?? "Failed to load private leagues.", "error");
      }
    };
    load();
    return () => {
      mounted = false;
    };
  }, []);

  const myLeagues = useMemo(() => {
    const leagues = store.leagues.filter(l => myLeagueIds.has(l.id));
    if (!activeLeagueId && leagues.length) setActiveLeagueId(leagues[0].id);
    return leagues;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, myLeagueIds]);

  useEffect(() => {
    if (!myLeagues.length) return;
    const stillValid = activeLeagueId && myLeagues.some((l) => l.id === activeLeagueId);
    if (!stillValid) setActiveLeagueId(myLeagues[0].id);
  }, [myLeagues, activeLeagueId]);

  const activeLeague = useMemo(
    () => store.leagues.find(l => l.id === activeLeagueId) || null,
    [store.leagues, activeLeagueId]
  );

  const membersForActive = useMemo(() => {
    if (!activeLeague) return [];
    return store.memberships.filter(m => m.leagueId === activeLeague.id);
  }, [store.memberships, activeLeague]);

  // --------- actions ---------

  function showFeedback(
    msg: string,
    variant: "info" | "success" | "error" = "info"
  ) {
    setFeedback(variant === "success" ? "" : msg);
    toast(msg, { variant });
    if (variant !== "success") {
      setTimeout(() => setFeedback(""), 4000);
    }
  }

  // Create: allow if player does NOT already own a league (they may still have joined one).
  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (creating) return;
    if (!name.trim()) {
      showFeedback("Name your private league first.", "error");
      return;
    }

    const alreadyOwner = store.leagues.some(l => l.ownerId === (authUserId ?? playerId));
    if (alreadyOwner && !isSiteAdmin) {
      showFeedback("Youâ€™ve already created a private league. Limit is one owned league per player.", "error");
      return;
    }

    if (!startEventId || !startDeadlineISO) {
      showFeedback("Choose a gameweek before creating your league.", "error");
      return;
    }

    const inviteCodes = new Set(store.leagues.map(l => l.inviteCode));
    const code = generateInviteCode(inviteCodes);

    try {
      setCreating(true);
      const created = await (dataService as any).createGame(name.trim(), startDeadlineISO, {
        joinCode: code,
        fplStartEvent: startEventId,
      });

      setName("");
      setStartEventId(null);
      setStartDeadlineISO(null);
      setCreatedLeague({ id: created.id, name: created.name, ownerId: authUserId ?? playerId,
        createdAt: new Date().toISOString(), inviteCode: created.join_code ?? code, managed: false });
      setActiveLeagueId(created.id);
      try { localStorage.setItem("active_league_id", created.id); } catch { /* Creation has already succeeded. */ }
      setPostJoin(null);
      showFeedback("League created", "success");

      try { await reloadStore(); setActiveLeagueId(created.id); } catch { showFeedback("League created, but player details could not be loaded. Refresh to try again.", "error"); }
    } catch (err: any) {
      showFeedback(err?.message ?? "Failed to create private league.", "error");
    } finally {
      setCreating(false);
    }
  }

  // Joining eligibility is enforced by the server.
  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    if (joining) return;
    const authUid = await getEffectiveUserId();
    if (!authUid) {
      showFeedback("You must be logged in to join a private league.", "error");
      return;
    }

    const code = joinCode.trim().toUpperCase();
    if (!code) {
      showFeedback("Enter an invite code first.", "error");
      return;
    }

    try {
      setJoining(true);
      const targetLeague =
        store.leagues.find((l) => l.inviteCode.toUpperCase() === code) ??
        ((await (async () => {
          const resp = await fetch("/api/league-by-code", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ join_code: code }),
          });
          if (!resp.ok) return null;
          return (await resp.json()) as any;
        })()) as any);

      if (!targetLeague) {
        showFeedback("League not found for that invite code.", "error");
        return;
      }

      const joinRes = await postJsonWithAuth("/api/join-league", {
        join_code: code,
        preserve_existing_membership: true,
      });
      if (!joinRes.ok) {
        try {
          const err = await joinRes.json();
          if (err?.error) {
            showFeedback(err.error, "error");
            return;
          }
        } catch {}
        throw new Error("Failed to join league");
      }
      await reloadStore();
      if (targetLeague?.id) {
        setActiveLeagueId(targetLeague.id);
        localStorage.setItem("active_league_id", targetLeague.id);
      }
      let joinedRound: any = null;
      if (targetLeague?.id) {
        try {
          joinedRound = await dataService.getCurrentRound(targetLeague.id);
        } catch {
          joinedRound = null;
        }
        setPostJoin({
          leagueId: targetLeague.id,
          leagueName: targetLeague.name ?? "League",
          roundNumber: joinedRound?.round_number,
          deadlineUtc: joinedRound?.pick_deadline_utc,
        });
      }
      showFeedback(`Joined ${targetLeague?.name ?? "League"}`, "success");
    } catch (err: any) {
      showFeedback(err?.message ?? "Failed to join league.", "error");
    } finally {
      setJoining(false);
    }
  }

  function handleCopy(text: string, label: string) {
    navigator.clipboard
      .writeText(text)
      .then(() =>
        showFeedback(label === "Invite code" ? "Invite code copied" : "Share link copied", "success")
      )
      .catch(() => showFeedback(`Could not copy ${label}.`, "error"));
  }

  const isOwner = activeLeague && activeLeague.ownerId === authUserId;
  const additionalMembers = (league: PrivateLeague) => store.leagues.some(item => item.id === league.id)
    ? new Set(store.memberships.filter(member => member.leagueId === league.id && member.playerId !== league.ownerId).map(member => member.playerId)).size
    : null;

  function goToPick(leagueId: string) {
    setActiveLeagueId(leagueId);
    localStorage.setItem("active_league_id", leagueId);
    navigate("/make-pick");
  }

  function renderMyPrivateLeaguesSection() {
    return (
      <section className="card p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-lg font-semibold">My private leagues</h2>
          {myLeagues.length > 0 && (
            <span className="text-xs text-slate-500">{myLeagues.length} total</span>
          )}
        </div>

        {myLeagues.length === 0 ? (
          <p className="text-sm text-slate-600">
            You're not in any private leagues yet. Create one or join using an invite code.
          </p>
        ) : (
          <div className="space-y-3">
            {myLeagues.length > 1 ? (
              <div className="mb-4">
                <label htmlFor="private-league-selection" className="label">Selected league</label>
                <select id="private-league-selection" className="input mt-1 w-full" value={activeLeagueId ?? ""} onChange={event => setActiveLeagueId(event.target.value)}>
                  {myLeagues.map(lg => <option key={lg.id} value={lg.id}>{lg.name}</option>)}
                </select>
              </div>
            ) : <p className="mb-4 font-semibold">{myLeagues[0].name}</p>}

            {activeLeague ? (
              <div className="space-y-4 border-t pt-4">
                {isOwner && !activeLeague.managed && <HostInvitePanel leagueId={activeLeague.id} name={activeLeague.name} code={activeLeague.inviteCode} additionalMembers={additionalMembers(activeLeague)} />}
                <details className="rounded-lg border border-emerald-200/20 p-3">
                <summary className="cursor-pointer text-sm font-semibold">League details and members</summary>
                <div className="mt-4 space-y-4">
                <div className="flex flex-col items-start justify-between gap-3 sm:flex-row">
                  <div className="min-w-0 break-words">
                    <div className="text-sm font-semibold">{activeLeague.name}</div>
                    <div className="text-xs text-slate-600 mt-1 space-y-0.5">
                      <div>
                        Owner: {activeLeague.ownerId === playerId ? "You" : "Another manager"}
                      </div>
                      <div>Created: {new Date(activeLeague.createdAt).toLocaleString()}</div>
                      {activeLeague.fplStartEvent && activeLeague.startDateUtc && (
                        <div>
                          Start gameweek: <b>Gameweek {activeLeague.fplStartEvent}</b>{" "}
                          <span className="text-[11px] text-slate-500">
                            ({formatUkDeadline(activeLeague.startDateUtc)})
                          </span>
                        </div>
                      )}
                      {!activeLeague.fplStartEvent && activeLeague.startDateUtc && (
                        <div>Start date: {formatUkDeadline(activeLeague.startDateUtc)}</div>
                      )}
                      <div>Invite code: {activeLeague.inviteCode}</div>
                    </div>
                  </div>

                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      className="btn btn-ghost text-xs"
                      onClick={() => handleCopy(activeLeague.inviteCode, "Invite code")}
                    >
                      Copy code
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost text-xs"
                      onClick={() => handleCopy(getShareUrl(activeLeague.inviteCode), "Share link")}
                    >
                      Copy share link
                    </button>
                  </div>
                </div>

                <div className="space-y-2 border-t pt-4">
                  <div className="text-xs font-semibold text-slate-700">
                    Members ({membersForActive.length})
                  </div>
                  {membersForActive.length === 0 ? (
                    <div className="text-xs text-slate-500">No one has joined yet.</div>
                  ) : (
                    <ul className="space-y-1 text-xs">
                      {membersForActive.map((m, i) => (
                        <li key={m.playerId + "-" + i} className="flex items-center gap-2">
                          <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-[11px] font-semibold text-slate-700">
                            {displayNameOrFallback(m.displayName).slice(0, 2).toUpperCase()}
                          </span>
                          <span className="min-w-0 truncate">
                            {displayNameOrFallback(m.displayName)}
                          </span>
                          {m.playerId === activeLeague.ownerId && (
                            <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                              Owner
                            </span>
                          )}
                          {m.playerId === getPlayerId() && m.playerId !== activeLeague.ownerId && (
                            <span className="ml-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium text-emerald-800">
                              You
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                </div>
                </details>
              </div>
            ) : (
              <p className="text-sm text-slate-600">
                Select a private league above to view details and members.
              </p>
            )}
          </div>
        )}
      </section>
    );
  }

  // --------- render ---------

  return (
    <div className="max-w-6xl mx-auto p-4 md:p-6 space-y-6">
      <header className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold">Private Leagues</h1>
          <p className="text-sm text-slate-600">
            Limit: <b>own 1</b> + <b>join 1</b> (max two total).
          </p>
        </div>
      </header>

      {feedback && (
        <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-sm text-emerald-800">
          {feedback}
        </div>
      )}

      {createMode && createdLeague && <>
        <HostInvitePanel leagueId={createdLeague.id} name={createdLeague.name} code={createdLeague.inviteCode} additionalMembers={additionalMembers(createdLeague)} created />
        <button type="button" className="btn btn-primary w-full justify-center sm:w-auto" onClick={() => navigate("/private")}>View My League</button>
      </>}

      {postJoin && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-4">
          <div className="text-base font-semibold text-emerald-900">
            Joined {postJoin.leagueName}
          </div>
          <div className="mt-2 text-sm text-emerald-900">
            Next step:
          </div>
          <div className="text-sm text-emerald-800">
            Make your Round {postJoin.roundNumber ?? 1} pick
            {postJoin.deadlineUtc
              ? ` before ${formatUkDeadline(postJoin.deadlineUtc)}.`
              : "."}
          </div>
          <div className="mt-3">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => goToPick(postJoin.leagueId)}
            >
              Make Pick
            </button>
          </div>
        </div>
      )}

      {!(createMode && createdLeague) && <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {!createMode && (
          <div className="space-y-4">
            <button type="button" className="btn btn-primary w-full justify-center sm:w-auto" onClick={() => { setCreatedLeague(null); navigate("/private/create"); }}>Create League</button>
            {renderMyPrivateLeaguesSection()}
          </div>
        )}

        <div className="space-y-5">
          {createMode && <section className="card p-5 space-y-4">
            <div>
              <h2 className="text-lg font-semibold">Create a private league</h2>
              <p className="text-xs text-slate-600">
                You can <b>own one</b> private league.
              </p>
            </div>

            <form onSubmit={handleCreate} className="space-y-3">
              <div>
                <label htmlFor="private-league-name" className="label">League name</label>
                <input
                  id="private-league-name"
                  className="input mt-1"
                  placeholder="e.g. Saturday Sweepstake, Office LMS"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div>
                <FplGwSelect
                  label="When should your league start?"
                  onlyUpcoming
                  value={startEventId ?? undefined}
                  onChange={(id, ev) => {
                    setStartEventId(id || null);
                    setStartDeadlineISO(ev?.deadline_time ?? null);
                  }}
                  className="mt-1"
                />
                <p className="mt-1 text-xs text-slate-600">Your first pick locks at the selected gameweek's official FPL deadline.</p>
              </div>

              <button type="submit" className="btn btn-primary" disabled={creating}>
                {creating ? "Creating…" : "Create private league"}
              </button>
            </form>
          </section>}

          {!createMode && <section className="card p-5 space-y-3">
            <div>
              <h2 className="text-lg font-semibold">Join by invite code</h2>
              <p className="text-xs text-slate-600">
                You can <b>join one</b> private league (in addition to one you own).
              </p>
            </div>

            <form onSubmit={handleJoin} className="space-y-3">
              <div>
                <label className="label">Invite code</label>
                <input
                  className="input mt-1 uppercase"
                  placeholder="ABC123"
                  value={joinCode}
                  onChange={(e) =>
                    setJoinCode(e.target.value.toUpperCase().slice(0, 10))
                  }
                />
              </div>
              <button type="submit" className="btn btn-ghost" disabled={joining}>
                {joining ? "Joining..." : "Join league"}
              </button>
            </form>
          </section>}
        </div>
      </div>}
    </div>
  );
}

export default PrivateLeagueCreate;
