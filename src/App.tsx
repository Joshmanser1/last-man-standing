// src/App.tsx
import { BrowserRouter, Routes, Route, useLocation, Navigate, Link } from "react-router-dom";
import { EmailPreferences } from "./pages/EmailPreferences";
import { useEffect, useMemo } from "react";
import { Header } from "./components/Header";
import { ToastProvider } from "./components/Toast";
import { RequireAuth } from "./components/RequireAuth";
import { RequireAdmin } from "./components/RequireAdmin";
import { captureAttribution } from "./lib/attribution";
import { AdvertisingConsent } from "./components/AdvertisingConsent";
import { Privacy } from "./pages/Privacy";
import { ProspectDemo, ProspectDemoAdmin } from "./pages/ProspectDemo";

// Pages
import LandingPage from "./pages/LandingPage";
import { Home } from "./pages/Home";
import { Login } from "./pages/Login";
import { MakePick } from "./pages/MakePick";
import { LiveGames } from "./pages/LiveGames";
import { Results } from "./pages/Results";
import { Stats } from "./pages/Stats";
import { Admin } from "./pages/Admin";
import { MyGames } from "./pages/MyGames";
import { Leaderboard } from "./pages/Leaderboard";
import { LeagueSummary } from "./pages/LeagueSummary";
import { PrivateLeagueCreate } from "./pages/PrivateLeagueCreate";
import PrivateLeagueJoin from "./pages/PrivateLeagueJoin";
import { OutboundRedirect } from "./pages/OutboundRedirect";

// Dev-only switcher
import { DevUserSwitcher } from "./components/DevUserSwitcher";

// Env flag still supported
const DEV_FLAG =
  import.meta.env.VITE_DEV_SWITCHER_ENABLED === "true" || import.meta.env.DEV;

function AppInner() {
  const location = useLocation();

  useEffect(() => {
    if (!/^\/(?:demo(?:\/|$)|admin\/prospect-demos(?:\/|$))/.test(location.pathname)) captureAttribution(location.pathname, location.search);
  }, [location.pathname, location.search]);

  // One-time: allow ?dev=1 to enable switcher for this browser and clean URL
  useEffect(() => {
    if (typeof window === "undefined") return;
    const search = new URLSearchParams(location.search);
    if (search.get("dev") === "1") {
      try {
        localStorage.setItem("dev_switcher", "1");
        search.delete("dev");
        const qs = search.toString();
        const url = `${location.pathname}${qs ? `?${qs}` : ""}`;
        window.history.replaceState({}, "", url);
      } catch {
        /* noop */
      }
    }
  }, [location.pathname, location.search]);


  // Switcher is enabled if env OR local toggle is set
  const SWITCHER_ENABLED = useMemo(() => {
    if (DEV_FLAG) return true;
    if (typeof window === "undefined") return false;
    return localStorage.getItem("dev_switcher") === "1";
  }, []);

  const isMakePickDevPreview =
    import.meta.env.DEV && new URLSearchParams(location.search).get("devPreview") === "1";
  const isMyGamesDevPreview =
    import.meta.env.DEV && new URLSearchParams(location.search).get("devPreview") === "1";
  const isLeaderboardDevPreview =
    import.meta.env.DEV && new URLSearchParams(location.search).get("devPreview") === "1";
  const isDevPreview =
    (location.pathname === "/make-pick" && isMakePickDevPreview) ||
    (location.pathname === "/my-games" && isMyGamesDevPreview) ||
    (location.pathname === "/leaderboard" && isLeaderboardDevPreview);

  // The preview stays isolated from header data/auth work in local development.
  const noChromeRoutes = ["/login"];
  const isOutboundRedirect = location.pathname.startsWith("/t/");
  const isDemo = /^\/demo(?:\/|$)/.test(location.pathname);
  const isNoChrome = noChromeRoutes.includes(location.pathname) || isDevPreview || isOutboundRedirect || isDemo;

  // Routes that are full-bleed (no container wrapper)
  const fullBleedRoutes = ["/", "/login"];
  const isFullBleed = fullBleedRoutes.includes(location.pathname) || isOutboundRedirect || isDemo;
  const isAdminRoute = location.pathname === "/admin";

  return (
    <>
      {/* Header everywhere except no-chrome routes */}
      {!isNoChrome && <Header />}

      <main className={isFullBleed ? "" : `app-main ${isAdminRoute ? "app-main-admin" : ""} container-page py-4 sm:py-6`}>
        <Routes>
          {/* Public */}
          <Route path="/" element={<LandingPage />} />
          <Route path="/home" element={<Home />} />
          <Route path="/demo" element={<ProspectDemo />} />
          <Route path="/demo/:token" element={<ProspectDemo />} />
          <Route path="/admin/prospect-demos" element={<RequireAdmin><ProspectDemoAdmin /></RequireAdmin>} />
          <Route path="/login" element={<Login />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/t/:slug" element={<OutboundRedirect />} />
          <Route path="/email-preferences" element={<RequireAuth><EmailPreferences /></RequireAuth>} />
          <Route path="/public" element={<LiveGames />} />
          <Route path="/live" element={<Navigate to="/public" replace />} />
          <Route path="/results" element={<Results />} />
          <Route path="/leaderboard" element={<Leaderboard />} />
          <Route path="/eliminations" element={<Navigate to="/leaderboard?view=eliminations" replace />} />
          <Route path="/stats" element={<Stats />} />

          {/* Protected (Supabase OR dev auth) */}
          <Route
            path="/my-games"
            element={
              isMyGamesDevPreview ? (
                <MyGames />
              ) : (
                <RequireAuth>
                  <MyGames />
                </RequireAuth>
              )
            }
          />
          <Route
            path="/make-pick"
            element={
              isMakePickDevPreview ? (
                <MakePick />
              ) : (
                <RequireAuth>
                  <MakePick />
                </RequireAuth>
              )
            }
          />
          <Route
            path="/league/:leagueId"
            element={
              <RequireAuth>
                <LeagueSummary />
              </RequireAuth>
            }
          />
          <Route
            path="/league"
            element={
              <RequireAuth>
                <LeagueSummary />
              </RequireAuth>
            }
          />
          <Route
            path="/private"
            element={
              <RequireAuth>
                <PrivateLeagueCreate />
              </RequireAuth>
            }
          />
          <Route
            path="/private/create"
            element={
              <RequireAuth>
                <PrivateLeagueCreate />
              </RequireAuth>
            }
          />
          <Route
            path="/private/join"
            element={<PrivateLeagueJoin />}
          />
          <Route
            path="/admin"
            element={
              <RequireAdmin>
                <Admin />
              </RequireAdmin>
            }
          />
        </Routes>
      </main>

      {/* Footer hidden on landing & /login */}
      {!isFullBleed && !isNoChrome && (
        <footer className="border-t border-emerald-300/10 bg-[#07100f] text-white/55">
          <div className="container-page flex items-center justify-between py-4 text-xs">
            <span>© {new Date().getFullYear()} Fantasy Command Centre</span>
            <Link to="/email-preferences" className="text-white/70 hover:underline">Email Preferences</Link>
            {SWITCHER_ENABLED && (
              <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800">
                Dev mode
              </span>
            )}
          </div>
        </footer>
      )}

      {/* Dev switcher visible on every route (incl. /login) */}
      {SWITCHER_ENABLED && !isDevPreview && !isDemo && <DevUserSwitcher />}
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AppInner />
        {!/^\/(?:demo(?:\/|$)|admin\/prospect-demos(?:\/|$))/.test(window.location.pathname) && <AdvertisingConsent />}
      </ToastProvider>
    </BrowserRouter>
  );
}

