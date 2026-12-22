import { dataService } from "../data/service";
import { validDisplayName } from "../lib/displayName";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { supa } from "../lib/supabaseClient";
import { authorizePrivateJoin, cancelPrivateJoin, clearPendingPrivateJoin, retainPrivateJoin } from "../lib/pendingPrivateJoin";
import {
  clearLegacyPendingAuthRedirect,
  consumePendingAuthRedirect,
  getNextParamRedirect,
  rememberPendingAuthRedirect,
} from "../lib/authRedirect";
import {
  captureInviteAttributionFromPath,
  hasTrackedInviteEvent,
  trackInviteEventOnce,
} from "../lib/analytics";

type Notice = {
  tone: "error" | "info";
  text: string;
} | null;

const PENDING_DISPLAY_NAME_KEY = "fcc_pending_display_name";

function getRedirectTarget(search: string) {
  const next = getNextParamRedirect(search);
  const pending = consumePendingAuthRedirect();
  return next || pending || "/my-games";
}

function normalizeOtp(value: string) {
  return value.replace(/\D/g, "").slice(0, 6);
}

function isCompetitionInvite(search: string, code: string) {
  const next = getNextParamRedirect(search);
  if (!next) return false;
  try {
    const url = new URL(next, window.location.origin);
    return url.origin === window.location.origin && url.pathname === "/private/join" &&
      url.searchParams.get("code")?.trim().toUpperCase() === code;
  } catch {
    return false;
  }
}

function getFriendlyAuthError(error: unknown, action: "send" | "verify") {
  const message =
    error instanceof Error ? error.message.toLowerCase() : String(error || "").toLowerCase();

  if (message.includes("rate limit")) {
    return "Too many attempts. Please wait a minute before trying again.";
  }
  if (message.includes("failed to fetch") || message.includes("network")) {
    return "Network error. Check your connection and try again.";
  }
  if (
    action === "verify" &&
    (message.includes("token") ||
      message.includes("otp") ||
      message.includes("expired") ||
      message.includes("invalid"))
  ) {
    return "That code is invalid or has expired. Request a new code and try again.";
  }
  if (action === "send") {
    return "We couldn't send a code right now. Please check the email address and try again.";
  }
  return "We couldn't verify that code. Please try again.";
}

export function Login() {
  const navigate = useNavigate();
  const location = useLocation();

  const [formName, setFormName] = useState("");
  const [formEmail, setFormEmail] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [stage, setStage] = useState<"request" | "verify" | "profile">("request");

  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [hasSession, setHasSession] = useState<boolean | null>(null);
  const isFccLms = isCompetitionInvite(location.search, "FCCLMS");
  const isMarkV2 = isCompetitionInvite(location.search, "MARKV2");
  const isCompetitionLanding = isFccLms || isMarkV2;

  const didPostAuthNavigate = useRef(false);
  const resolvingProfile = useRef(false);
  const codeInputRef = useRef<HTMLInputElement | null>(null);

  function trackInviteAuthCompleted() {
    const inviteAttribution = captureInviteAttributionFromPath(
      getNextParamRedirect(location.search)
    );
    if (hasTrackedInviteEvent("auth_started", inviteAttribution)) {
      trackInviteEventOnce("auth_completed", inviteAttribution);
    }
  }

  useEffect(() => {
    if (!cooldown) return;
    const t = setInterval(() => setCooldown((s) => (s > 0 ? s - 1 : 0)), 1000);
    return () => clearInterval(t);
  }, [cooldown]);

  useEffect(() => {
    clearLegacyPendingAuthRedirect();
    const next = getNextParamRedirect(location.search);
    if (next) {
      rememberPendingAuthRedirect(next);
      captureInviteAttributionFromPath(next);
    }
    retainPrivateJoin(location.state?.pendingPrivateJoin, next);
    return () => {
      // StrictMode replays effects on /login; only cancel when actually leaving.
      if (window.location.pathname !== "/login") cancelPrivateJoin(location.state?.pendingPrivateJoin);
    };
  }, [location.search, location.state]);

  useEffect(() => {
    if (stage === "verify") {
      codeInputRef.current?.focus();
    }
  }, [stage]);

  async function completeSignIn() {
    if (didPostAuthNavigate.current || resolvingProfile.current) return;
    resolvingProfile.current = true;
    setChecking(true);
    try {
      const player = await dataService.upsertPlayer(sessionStorage.getItem(PENDING_DISPLAY_NAME_KEY) || "");
      localStorage.setItem("player_name", player.display_name);
      localStorage.setItem("player_id", player.id);
      sessionStorage.removeItem(PENDING_DISPLAY_NAME_KEY);
      didPostAuthNavigate.current = true;
      trackInviteAuthCompleted();
      const target = getRedirectTarget(location.search);
      const pendingPrivateJoin = authorizePrivateJoin(location.state?.pendingPrivateJoin, target, player.id);
      navigate(target, { replace: true, state: pendingPrivateJoin ? { pendingPrivateJoin } : null });
    } catch {
      setStage("profile");
      setNotice({ tone: "error", text: "We couldn't confirm your saved display name. Enter a valid name and continue to retry." });
    } finally {
      resolvingProfile.current = false;
      setChecking(false);
    }
  }

  useEffect(() => {
    let mounted = true;
    const timers = new Set<ReturnType<typeof setTimeout>>();
    // Defer Supabase calls until outside its auth notification callback.
    const scheduleCompletion = () => {
      const timer = setTimeout(() => {
        timers.delete(timer);
        if (mounted) void completeSignIn();
      }, 0);
      timers.add(timer);
    };
    void supa.auth.getSession().then(({ data }) => {
      if (mounted) setHasSession(!!data.session?.user?.id);
      if (mounted && data.session?.user?.id) scheduleCompletion();
    });
    const { data: sub } = supa.auth.onAuthStateChange((_event, session) => {
      if (mounted) setHasSession(!!session?.user?.id);
      if (mounted && session?.user?.id) scheduleCompletion();
    });
    return () => {
      mounted = false;
      timers.forEach(clearTimeout);
      sub.subscription.unsubscribe();
    };
  }, [location.search, navigate]);

  async function sendCode(e?: React.FormEvent) {
    e?.preventDefault();
    if (sending) return;

    const email = formEmail.trim();
    const name = formName.trim();
    if (!email) {
      setNotice({ tone: "error", text: "Enter your email address." });
      return;
    }
    if (!validDisplayName(name)) {
      setNotice({ tone: "error", text: "Enter your display name." });
      return;
    }

    try {
      setSending(true);
      setNotice(null);
      sessionStorage.setItem(PENDING_DISPLAY_NAME_KEY, name);
      rememberPendingAuthRedirect(getNextParamRedirect(location.search) || "/my-games");

      const { error } = await supa.auth.signInWithOtp({
        email,
        options: { shouldCreateUser: true },
      });

      if (error) {
        if (/rate limit/i.test(error.message)) {
          setCooldown(60);
        }
        setNotice({ tone: "error", text: getFriendlyAuthError(error, "send") });
        return;
      }

      const inviteAttribution = captureInviteAttributionFromPath(
        getNextParamRedirect(location.search)
      );
      trackInviteEventOnce("auth_started", inviteAttribution);

      setStage("verify");
      setOtpCode("");
      setCooldown(60);
      setNotice({
        tone: "info",
        text: `We've sent a six-digit code to ${email}.`,
      });
    } catch (error) {
      setNotice({ tone: "error", text: getFriendlyAuthError(error, "send") });
    } finally {
      setSending(false);
    }
  }

  async function verifyCode(e?: React.FormEvent) {
    e?.preventDefault();
    if (verifying) return;

    const email = formEmail.trim();
    const token = normalizeOtp(otpCode);

    if (!email) {
      setNotice({ tone: "error", text: "Enter your email address first." });
      setStage("request");
      return;
    }
    if (token.length < 6) {
      setNotice({ tone: "error", text: "Enter the full six-digit code." });
      return;
    }

    try {
      setVerifying(true);
      setNotice(null);
      sessionStorage.setItem(PENDING_DISPLAY_NAME_KEY, formName.trim());

      const { data, error } = await supa.auth.verifyOtp({
        email,
        token,
        type: "email",
      });

      if (error || !data.session?.user?.id) {
        setNotice({ tone: "error", text: getFriendlyAuthError(error, "verify") });
        return;
      }

      await completeSignIn();
    } catch (error) {
      setNotice({ tone: "error", text: getFriendlyAuthError(error, "verify") });
    } finally {
      setVerifying(false);
    }
  }

  function useDifferentEmail() {
    setStage("request");
    setOtpCode("");
    setNotice(null);
  }

  async function continueIfSignedIn() {
    if (checking) return;
    setChecking(true);
    try {
      const { data } = await supa.auth.getSession();
      const hasSupa = !!data.session?.user?.id;
      if (hasSupa) {
        await completeSignIn();
      } else {
        setNotice({ tone: "error", text: "No active session found. Request a new code to continue." });
      }
    } finally {
      setChecking(false);
    }
  }

  async function signOutEverywhere() {
    clearPendingPrivateJoin();
    try {
      await supa.auth.signOut();
    } catch {}
    localStorage.removeItem("player_id");
    localStorage.removeItem("player_name");
    sessionStorage.removeItem(PENDING_DISPLAY_NAME_KEY);
    localStorage.removeItem("is_admin");
    navigate("/login", { replace: true });
  }

  return (
    <div className="fcc-login-shell min-h-screen flex items-start justify-center p-4 pt-20 sm:items-center sm:p-6">
      <div className="fcc-login-topbar fixed top-0 left-0 right-0 flex items-center justify-between px-4 py-3 text-slate-200/90">
        <Link to="/" className="text-sm hover:underline">Back to landing</Link>
        <div className="flex items-center gap-2 text-xs font-semibold text-emerald-100">
          <img src="/fcc-logo.png" alt="" className="h-7 w-7 rounded-md" />
          <span>Fantasy Command Centre</span>
        </div>
      </div>

      <div className="fcc-login-panel card w-full max-w-xl p-6 sm:p-8 text-slate-100">
        <div className="mx-auto w-fit mb-5 flex items-center gap-2">
          <img
            src="/fcc-logo.png"
            width={36}
            height={36}
            alt="FCC"
            className="rounded-lg"
          />
          <span className="rounded-full bg-emerald-400/15 text-emerald-300 px-3 py-1 text-xs font-semibold">
            Fantasy Command Centre
          </span>
        </div>

        <h1 className="text-3xl font-bold text-center mb-2">{isMarkV2 ? "Join Mark's £50 LMS" : isFccLms ? "Join the £100 Last Man Standing" : "Login"}</h1>
        {isCompetitionLanding && <p className={`mb-3 text-center text-sm font-semibold ${isMarkV2 ? "text-[#F7E600]" : "text-emerald-200"}`}>Free entry. No card required.</p>}
        <p className="text-sm text-slate-300/80 text-center mb-6">
          {stage === "verify"
            ? `We've sent a six-digit code to ${formEmail.trim()}.`
            : stage === "profile" ? "Choose your display name to finish signing in."
            : isCompetitionLanding ? "Enter your email and we'll send you a sign-in code. Then you can make your first pick."
            : "Use your email to receive a six-digit sign-in code."}
        </p>

        {notice && (
          <div
            className={[
              "mb-4 rounded-lg border px-3 py-2 text-sm",
              notice.tone === "error"
                ? "border-rose-300/40 bg-rose-500/10 text-rose-100"
                : "border-emerald-300/30 bg-emerald-500/10 text-emerald-100",
            ].join(" ")}
          >
            {notice.text}
          </div>
        )}

        {stage === "profile" ? (
          <form onSubmit={(event) => {
            event.preventDefault();
            if (!validDisplayName(formName)) {
              setNotice({ tone: "error", text: "Choose a valid display name." });
              return;
            }
            sessionStorage.setItem(PENDING_DISPLAY_NAME_KEY, formName.trim());
            void completeSignIn();
          }} className="space-y-3">
            <label className="label text-slate-200" htmlFor="profile-name">Your display name</label>
            <input id="profile-name" className="input w-full bg-white/5 border-white/10 text-slate-100"
              value={formName} onChange={(e) => setFormName(e.target.value)} autoComplete="name" autoFocus />
            <button type="submit" className="btn btn-primary w-full" disabled={checking}>
              {checking ? "Saving..." : "Continue"}
            </button>
          </form>
        ) : stage === "request" ? (
          <form onSubmit={sendCode} className="space-y-3">
            <div>
              <label className="label text-slate-200">Your display name</label>
              <input
                className="input w-full bg-white/5 border-white/10 text-slate-100 placeholder:text-slate-400"
                placeholder="Your name"
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                autoComplete="name"
              />
            </div>

            <div>
              <label className="label text-slate-200">Email</label>
              <input
                className="input w-full bg-white/5 border-white/10 text-slate-100 placeholder:text-slate-400"
                placeholder="you@email.com"
                value={formEmail}
                onChange={(e) => setFormEmail(e.target.value)}
                type="email"
                autoComplete="email"
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary w-full"
              disabled={sending}
            >
              {sending ? "Sending..." : "Send code"}
            </button>
          </form>
        ) : (
          <form onSubmit={verifyCode} className="space-y-3">
            <div>
              <label className="label text-slate-200">Six-digit code</label>
              <input
                ref={codeInputRef}
                className="input w-full bg-white/5 border-white/10 text-slate-100 placeholder:text-slate-400 tracking-[0.3em]"
                placeholder="123456"
                value={otpCode}
                onChange={(e) => setOtpCode(normalizeOtp(e.target.value))}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary w-full"
              disabled={verifying}
            >
              {verifying ? "Verifying..." : "Verify code"}
            </button>

            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <button
                type="button"
                className="btn btn-ghost border-white/10 text-slate-100 hover:bg-white/10"
                onClick={() => void sendCode()}
                disabled={sending || cooldown > 0}
              >
                {sending ? "Sending..." : cooldown > 0 ? `Resend in ${cooldown}s` : "Resend code"}
              </button>

              <button
                type="button"
                className="btn btn-ghost border-white/10 text-slate-100 hover:bg-white/10"
                onClick={useDifferentEmail}
              >
                Use a different email
              </button>
            </div>
          </form>
        )}

        {!(isCompetitionLanding && hasSession === false) && <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <button
            className="btn btn-ghost border-white/10 text-slate-100 hover:bg-white/10"
            onClick={continueIfSignedIn}
            disabled={checking}
            title="Use existing session (if any)"
          >
            {checking ? "Checking..." : "Continue"}
          </button>

          <button
            className="btn btn-ghost border-white/10 text-slate-100 hover:bg-white/10"
            onClick={signOutEverywhere}
          >
            Sign out
          </button>
        </div>}

        <p className="mt-3 text-[11px] text-slate-300/70 text-center">
          Enter the code from your email here to finish signing in.
        </p>

        <div className="mt-6 flex items-center justify-center gap-6 text-xs text-slate-300/80">
          <Link to="/" className="hover:underline">Home</Link>
          <Link to="/my-games" className="hover:underline">Explore games</Link>
          <Link to="/private/create" className="hover:underline">Host a league</Link>
        </div>
      </div>
    </div>
  );
}

export default Login;
