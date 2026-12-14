import { validDisplayName } from "../lib/displayName";
import React, { useEffect, useState } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { supa } from "../lib/supabaseClient";
import { devOn, localAuthed } from "../lib/auth";
import { rememberPendingAuthRedirect } from "../lib/authRedirect";

type RequireAuthProps = { children: React.ReactElement };
type Status = "loading" | "allowed" | "denied" | "error";

export function RequireAuth({ children }: RequireAuthProps) {
  const loc = useLocation();
  const [status, setStatus] = useState<Status>("loading");
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let mounted = true;
    let generation = 0;
    let currentUser: string | null | undefined;
    let currentStatus: Status = "loading";
    let receivedEvent = false;
    let timer: ReturnType<typeof setTimeout>;

    const check = (userId: string | null) => {
      if (!mounted) return;
      if (userId === currentUser && (currentStatus === "allowed" || currentStatus === "loading")) return;
      currentUser = userId;
      const request = ++generation;
      const update = (next: Status) => {
        if (!mounted || request !== generation) return;
        currentStatus = next;
        setStatus(next);
      };
      if (devOn() && localAuthed()) return update("allowed");
      if (!userId) return update("denied");
      update("loading");
      void (async () => {
        try {
          const { data, error } = await supa.from("profiles").select("display_name").eq("id", userId).maybeSingle();
          if (error) return update("error");
          update(validDisplayName(data?.display_name) ? "allowed" : "denied");
        } catch {
          update("error");
        }
      })();
    };

    void supa.auth.getSession().then(({ data, error }) => {
      if (!mounted || receivedEvent) return;
      if (error) { currentStatus = "error"; setStatus("error"); return; }
      check(data.session?.user?.id ?? null);
    }).catch(() => { if (mounted && !receivedEvent) setStatus("error"); });
    const { data: sub } = supa.auth.onAuthStateChange((event, session) => {
      // INITIAL_SESSION can report null when session loading failed. The
      // explicit getSession call retains the error needed for a safe retry.
      if (event === "INITIAL_SESSION") return;
      receivedEvent = true;
      const userId = session?.user?.id ?? null;
      // Invalidate immediately on identity changes, before any deferred work.
      if (currentUser !== userId) {
        currentUser = undefined;
        ++generation;
        setStatus("loading");
      }
      clearTimeout(timer);
      timer = setTimeout(() => check(userId), 0);
    });
    const onStore = () => {
      if (devOn() && localAuthed()) { currentStatus = "allowed"; setStatus("allowed"); }
    };
    window.addEventListener("lms:store-updated", onStore);
    window.addEventListener("focus", onStore);
    return () => {
      mounted = false;
      ++generation;
      clearTimeout(timer);
      sub.subscription.unsubscribe();
      window.removeEventListener("lms:store-updated", onStore);
      window.removeEventListener("focus", onStore);
    };
  }, [retry]);

  if (status === "loading") return null;
  if (status === "error") return <div role="alert">Unable to check your profile. Please check your connection and <button type="button" onClick={() => { setStatus("loading"); setRetry(value => value + 1); }}>try again</button>.</div>;
  if (status === "allowed") return children;

  const next = `${loc.pathname}${loc.search}${loc.hash}`;
  rememberPendingAuthRedirect(next);
  return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
}
