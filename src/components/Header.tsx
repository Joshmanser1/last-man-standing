// src/components/Header.tsx
import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import { supa } from "../lib/supabaseClient";
import { GameSelector } from "./GameSelector";
import { subscribeStore } from "../data/service";
import { getEffectiveUserId, isAdminNow } from "../lib/auth";
import { NotificationBell } from "./NotificationBell";
import { postJsonWithAuth } from "../lib/apiAuth";

const linkCls = ({ isActive }: { isActive: boolean }) =>
  `nav-link ${isActive ? "nav-link-active" : ""}`;

const mobileLinkCls = ({ isActive }: { isActive: boolean }) =>
  `fcc-mobile-link ${isActive ? "fcc-mobile-link-active" : ""}`;

export function Header() {
  const location = useLocation();
  // Dev switcher is enabled when this flag is set (via ?dev=1 or env in App.tsx)
  const devOn =
    typeof window !== "undefined" && localStorage.getItem("dev_switcher") === "1";

  const [authed, setAuthed] = useState<boolean>(() => {
    const supaAuthed = false; // will be set in effect
    const localAuthed = devOn && !!localStorage.getItem("player_id");
    return supaAuthed || localAuthed;
  });

  const [hasLeague, setHasLeague] = useState<boolean>(
    !!localStorage.getItem("active_league_id")
  );
  const [activeLeagueId, setActiveLeagueId] = useState<string | null>(
    localStorage.getItem("active_league_id")
  );

  const [admin, setAdmin] = useState<boolean>(isAdminNow());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);
  const drawerNavRef = useRef<HTMLElement | null>(null);
  const playerName = localStorage.getItem("player_name") || "";
  const navigate = useNavigate();
  const identityRef = useRef<string | null | undefined>(undefined);
  const identityVersionRef = useRef(0);
  const requestRef = useRef<{ uid: string; promise: Promise<void> } | null>(null);
  const lastRequestRef = useRef<{ uid: string; at: number } | null>(null);

  const syncLeagueAccess = useCallback(async (uid: string | null, force = false) => {
    const storedId = localStorage.getItem("active_league_id");

    if (!uid) {
      setHasLeague(false);
      setActiveLeagueId(null);
      return;
    }
    if (requestRef.current?.uid === uid) {
      await requestRef.current.promise;
      if (!force || identityRef.current !== uid) return;
    }
    if (!force && lastRequestRef.current?.uid === uid && Date.now() - lastRequestRef.current.at < 5000) return;
    const version = identityVersionRef.current;
    const run = async () => {
    try {
      const resp = await postJsonWithAuth("/api/user-leagues", { user_id: uid });
      if (!resp.ok) throw new Error("Failed to load user leagues");

      const visibleLeagues = (await resp.json()) as Array<any>;
      if (identityRef.current !== uid || identityVersionRef.current !== version) return;
      // A player may select or join another league while this request is pending.
      if (localStorage.getItem("active_league_id") !== storedId) return;
      lastRequestRef.current = { uid, at: Date.now() };
      const visibleIds = (visibleLeagues ?? [])
        .map((league: any) => (typeof league?.id === "string" ? league.id : ""))
        .filter(Boolean);

      if (visibleIds.length === 0) {
        localStorage.removeItem("active_league_id");
        setHasLeague(false);
        setActiveLeagueId(null);
        return;
      }

      const nextActiveId =
        storedId && visibleIds.includes(storedId) ? storedId : visibleIds[0];

      if (nextActiveId && nextActiveId !== storedId) {
        localStorage.setItem("active_league_id", nextActiveId);
      }

      setActiveLeagueId(nextActiveId ?? null);
      setHasLeague(!!nextActiveId);
    } catch {
      if (identityRef.current !== uid || identityVersionRef.current !== version) return;
      if (localStorage.getItem("active_league_id") !== storedId) return;
      setActiveLeagueId(storedId);
      setHasLeague(false);
    }
    };
    const promise = run();
    requestRef.current = { uid, promise };
    try { await promise; } finally {
      if (requestRef.current?.promise === promise) requestRef.current = null;
    }
  }, []);

  const recomputeAuth = useCallback(async (force = false) => {
    const version = identityVersionRef.current;
    const { data } = await supa.auth.getSession();
    const uid = data.session?.user?.id || (devOn ? await getEffectiveUserId() : null);
    if (version !== identityVersionRef.current) return;
    const isAuthed = !!uid;
    if (identityRef.current !== uid) {
      identityRef.current = uid;
      identityVersionRef.current++;
      requestRef.current = null;
      lastRequestRef.current = null;
      setHasLeague(false);
      setActiveLeagueId(null);
    }
    setAuthed(isAuthed);
    setAdmin(isAdminNow());
    await syncLeagueAccess(uid, force);
  }, [devOn, syncLeagueAccess]);

  useEffect(() => {
    // initial
    void recomputeAuth();

    // keep in sync with Supabase login state
    let timer: ReturnType<typeof setTimeout>;
    const { data: sub } = supa.auth.onAuthStateChange((_e, session) => {
      const uid = session?.user?.id || (devOn ? localStorage.getItem("player_id") : null);
      if (identityRef.current !== uid) {
        identityRef.current = uid;
        identityVersionRef.current++;
        requestRef.current = null;
        lastRequestRef.current = null;
        setHasLeague(false);
        setActiveLeagueId(null);
      }
      setAuthed(!!uid);
      setAdmin(isAdminNow());
      clearTimeout(timer);
      timer = setTimeout(() => void syncLeagueAccess(uid), 0);
    });

    let storeTimer: ReturnType<typeof setTimeout>;
    // Store changes can change league membership; coalesce a burst into one refresh.
    const onStore = () => {
      setAdmin(isAdminNow());
      clearTimeout(storeTimer);
      storeTimer = setTimeout(() => void recomputeAuth(true), 250);
    };

    // also catch cross-tab changes and focus
    const onStorage = () => onStore();
    const onFocus = () => { void recomputeAuth(); };

    const unsub = subscribeStore(onStore);
    window.addEventListener("storage", onStorage);
    window.addEventListener("focus", onFocus);

    return () => {
      sub.subscription.unsubscribe();
      clearTimeout(timer);
      clearTimeout(storeTimer);
      unsub();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("focus", onFocus);
    };
  }, [devOn, recomputeAuth, syncLeagueAccess]);

  useEffect(() => {
    const storedId = localStorage.getItem("active_league_id");
    const uid = identityRef.current;
    if (uid && storedId !== activeLeagueId) void syncLeagueAccess(uid, true);
    // Navigation may select a league without a store event.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!drawerOpen) return;

    const scrollY = window.scrollY;
    const previousBodyStyles = {
      overflow: document.body.style.overflow,
      position: document.body.style.position,
      top: document.body.style.top,
      left: document.body.style.left,
      right: document.body.style.right,
      width: document.body.style.width,
    };
    const previousDocumentOverflow = document.documentElement.style.overflow;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };

    // Fix the document in place so iOS cannot move the page behind the viewport-fixed drawer.
    document.body.style.overflow = "hidden";
    document.body.style.position = "fixed";
    document.body.style.top = `-${scrollY}px`;
    document.body.style.left = "0";
    document.body.style.right = "0";
    document.body.style.width = "100%";
    document.documentElement.style.overflow = "hidden";
    drawerNavRef.current?.scrollTo({ top: 0 });
    window.addEventListener("keydown", onKeyDown);
    window.setTimeout(() => drawerCloseRef.current?.focus(), 0);

    return () => {
      document.body.style.overflow = previousBodyStyles.overflow;
      document.body.style.position = previousBodyStyles.position;
      document.body.style.top = previousBodyStyles.top;
      document.body.style.left = previousBodyStyles.left;
      document.body.style.right = previousBodyStyles.right;
      document.body.style.width = previousBodyStyles.width;
      document.documentElement.style.overflow = previousDocumentOverflow;
      window.scrollTo(0, scrollY);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [drawerOpen]);

  async function logout() {
    try {
      await supa.auth.signOut();
    } finally {
      localStorage.removeItem("player_id");
      localStorage.removeItem("player_name");
      localStorage.removeItem("active_league_id");
      localStorage.removeItem("is_admin");
      setHasLeague(false);
      setActiveLeagueId(null);
      setAdmin(false);
      setAuthed(false);
      navigate("/login");
    }
  }

  return (
    <header className="sticky top-0 z-40 border-b border-emerald-300/15 bg-[radial-gradient(120%_120%_at_50%_-10%,#153129,#0b1715_42%,#060b0b_88%)] text-white/90 shadow-[0_10px_30px_rgba(0,0,0,0.18)] backdrop-blur-xl">
      <div className="container-page flex min-w-0 items-center gap-2 py-2 sm:gap-3">
        {/* Brand */}
        <NavLink to="/" className="mr-1 flex shrink-0 items-center gap-2.5 sm:mr-2">
          <img
            src="/fcc-logo.png"
            alt="Fantasy Command Centre"
            width={36}
            height={36}
            className="block h-9 w-9 rounded-lg border border-emerald-200/20 bg-emerald-200/5 shadow-[0_5px_16px_rgba(57,191,135,0.16)]"
          />
          <span className="fcc-brand-wordmark whitespace-nowrap text-xs font-bold tracking-tight text-emerald-100 sm:text-sm">
            Fantasy Command Centre
          </span>
        </NavLink>

        {/* Desktop nav */}
        <nav className="hidden items-center gap-0.5 md:flex">
          {authed && (
            <>
              <NavLink to="/my-games" className={linkCls}>
                My Games
              </NavLink>
              {hasLeague && (
                <>
                  <NavLink to="/make-pick" className={linkCls}>
                    Picks
                  </NavLink>
                  <NavLink to="/leaderboard" className={linkCls}>
                    Leaderboard
                  </NavLink>
                  <NavLink to="/league" className={linkCls}>
                    League
                  </NavLink>
                </>
              )}
              <NavLink to="/private" className={linkCls}>
                Private
              </NavLink>
              {admin && (
                <NavLink to="/admin" className={linkCls}>
                  Admin
                </NavLink>
              )}
            </>
          )}
        </nav>




        <div className="min-w-0 flex-1" />

        {/* Right side */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {authed && <NotificationBell />}
          {/* Game selector */}
          {authed && hasLeague && (
            <div className="hidden items-center gap-2 sm:flex">
              <GameSelector
                variant="header"
                value={activeLeagueId ?? undefined}
                onChange={(id) => {
                  setHasLeague(!!id);
                  setActiveLeagueId(id);
                }}
              />
            </div>
          )}

          {/* Auth */}
          {authed ? (
            <>
              {playerName ? (
                <span className="hidden max-w-[120px] truncate text-xs text-white/70 xl:inline">
                  Hi, {playerName}
                </span>
              ) : null}
              <button
                className="btn btn-ghost hidden shrink-0 border-white/15 bg-white/[0.04] px-3 text-white/90 hover:bg-white/10 sm:inline-flex"
                onClick={logout}
                title="Logout"
              >
                Logout
              </button>
              <button
                type="button"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-white/[0.04] text-lg text-white/90 transition hover:border-emerald-300/35 hover:bg-emerald-300/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 md:hidden"
                aria-label="Open navigation menu"
                aria-expanded={drawerOpen}
                aria-controls="fcc-mobile-navigation"
                onClick={() => setDrawerOpen(true)}
              >
                <span aria-hidden="true">☰</span>
              </button>
            </>
          ) : (
            <NavLink
              to="/login"
              className="btn btn-ghost text-white/90 border-white/15 hover:bg-white/10 shrink-0"
            >
              Login
            </NavLink>
          )}
        </div>
      </div>

      {authed && createPortal(
        <div
          className={`fixed inset-0 z-[70] transition ${drawerOpen ? "pointer-events-auto" : "pointer-events-none"}`}
          aria-hidden={!drawerOpen}
        >
          <button
            type="button"
            aria-label="Close navigation menu"
            className={`absolute inset-0 bg-black/65 transition-opacity duration-200 ${drawerOpen ? "opacity-100" : "opacity-0"}`}
            tabIndex={drawerOpen ? 0 : -1}
            onClick={() => setDrawerOpen(false)}
          />
          <aside
            id="fcc-mobile-navigation"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            inert={!drawerOpen}
            className={`fcc-tactics-surface fixed inset-y-0 right-0 flex h-[100dvh] w-[min(22rem,calc(100vw-1.25rem))] flex-col overflow-hidden border-l border-emerald-200/15 bg-[#0b1715] pb-[max(1rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] shadow-[-20px_0_50px_rgba(0,0,0,0.35)] transition duration-200 ease-out ${drawerOpen ? "translate-x-0 opacity-100" : "translate-x-full opacity-0"}`}
          >
            <div className="relative z-10 mx-5 flex shrink-0 items-center justify-between border-b border-white/10 pb-4">
              <div className="flex items-center gap-3">
                <img src="/fcc-logo.png" alt="" className="h-9 w-9 rounded-lg" />
                <div>
                  <div className="text-sm font-bold tracking-wide text-white">Fantasy Command Centre</div>
                  <div className="text-[10px] font-semibold uppercase tracking-[0.18em] text-emerald-300/75">Matchday menu</div>
                </div>
              </div>
              <button
                ref={drawerCloseRef}
                type="button"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/15 text-lg text-white/80 transition hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
                aria-label="Close navigation menu"
                onClick={() => setDrawerOpen(false)}
              >
                <span aria-hidden="true">×</span>
              </button>
            </div>

            <nav
              ref={drawerNavRef}
              className="relative z-10 mt-5 min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-5 pb-5"
              onClick={(event) => {
                if ((event.target as HTMLElement).closest("a")) setDrawerOpen(false);
              }}
            >
              <section className="space-y-2">
                <h2 className="px-1 text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-300/65">Your game</h2>
                <NavLink to="/my-games" className={mobileLinkCls}>My Games <span aria-hidden="true">›</span></NavLink>
                {hasLeague && (
                  <>
                    <NavLink to="/make-pick" className={mobileLinkCls}>Make a Pick <span aria-hidden="true">›</span></NavLink>
                    <NavLink to="/leaderboard" className={mobileLinkCls}>Leaderboard <span aria-hidden="true">›</span></NavLink>
                    <NavLink to="/league" className={mobileLinkCls}>League <span aria-hidden="true">›</span></NavLink>
                  </>
                )}
              </section>

              <section className="space-y-2">
                <h2 className="px-1 text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-300/65">Explore</h2>
                <NavLink to="/private" className={mobileLinkCls}>Private leagues <span aria-hidden="true">›</span></NavLink>
              </section>

              {admin && (
                <section className="space-y-2">
                  <h2 className="px-1 text-[10px] font-bold uppercase tracking-[0.2em] text-emerald-300/65">Operator</h2>
                  <NavLink to="/admin" className={mobileLinkCls}>Admin <span aria-hidden="true">›</span></NavLink>
                </section>
              )}
            </nav>

            <button
              type="button"
              className="relative z-10 mx-5 mt-1 inline-flex shrink-0 items-center justify-center rounded-xl border border-white/15 bg-white/[0.045] px-4 py-3 text-sm font-semibold text-white/80 transition hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300"
              onClick={logout}
            >
              Log out
            </button>
          </aside>
        </div>,
        document.body
      )}
    </header>
  );
}
