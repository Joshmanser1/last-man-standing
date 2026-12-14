import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ADVERTISING_CONSENT_KEY, CONSENT_LIFETIME_MS, allowAdvertisingInBrowserFlow, blockAdvertisingInBrowserFlow, clearAdvertisingAttribution, clearAdvertisingCookies, readAdvertisingConsent, saveAdvertisingConsent, type AdvertisingChoice } from "../lib/advertisingConsent";
import { clearUmamiQueue, initializeUmami } from "../lib/umamiTracking";

export function AdvertisingConsent() {
  const location = useLocation();
  const [open, setOpen] = useState(() => !readAdvertisingConsent());
  const [choice, setChoice] = useState(() => readAdvertisingConsent()?.choice);
  const [error, setError] = useState("");
  const [expiry, setExpiry] = useState(0);
  const settings = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    if (readAdvertisingConsent()?.choice === "accepted") initializeUmami();
  }, [location.pathname, location.search, location.hash]);

  useEffect(() => {
    const sync = () => {
      const consent = readAdvertisingConsent();
      setChoice(consent?.choice);
      clearAdvertisingAttribution();
      clearAdvertisingCookies();
      if (consent?.choice === "accepted") initializeUmami();
      else clearUmamiQueue();
      if (!consent) setOpen(true);
      setExpiry(consent ? consent.updatedAt + CONSENT_LIFETIME_MS : 0);
    };
    const storage = (event: StorageEvent) => { if (event.key === ADVERTISING_CONSENT_KEY || event.key === null) sync(); };
    sync();
    window.addEventListener("storage", storage);
    window.addEventListener("pageshow", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.removeEventListener("storage", storage);
      window.removeEventListener("pageshow", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  useEffect(() => {
    if (!expiry) return;
    const timer = window.setInterval(() => {
      if (!readAdvertisingConsent()) { setChoice(undefined); setOpen(true); clearUmamiQueue(); }
    }, Math.min(60_000, Math.max(1, expiry - Date.now())));
    return () => window.clearInterval(timer);
  }, [expiry]);

  const choose = (next: AdvertisingChoice) => {
    if (next === "accepted" && !allowAdvertisingInBrowserFlow()) {
      setError("Your browser could not enable analytics safely.");
      return;
    }
    const saved = saveAdvertisingConsent(next);
    if (next === "rejected") {
      if (!saved) blockAdvertisingInBrowserFlow();
      clearUmamiQueue();
    }
    if (!saved) {
      blockAdvertisingInBrowserFlow();
      clearUmamiQueue();
      setError("Your browser could not save this preference. Analytics is blocked in this tab. Allow site storage to save your choice.");
      return;
    }
    setChoice(next);
    setExpiry(Date.now() + CONSENT_LIFETIME_MS);
    setError("");
    setOpen(false);
    if (next === "accepted") {
      const url = new URL(window.location.href);
      if (url.searchParams.get("fcc_ads") === "off") { url.searchParams.delete("fcc_ads"); window.history.replaceState(window.history.state, "", url.href); }
      if (!allowAdvertisingInBrowserFlow()) { setError("Your browser could not enable analytics safely."); return; }
      initializeUmami();
      window.dispatchEvent(new Event("fcc:advertising-consent"));
    }
    settings.current?.focus();
  };

  const actionClass = "min-h-11 flex-1 rounded-xl border border-emerald-300/50 bg-emerald-950 px-4 py-2 font-semibold text-white hover:bg-emerald-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300";
  return <div className={`relative z-[70] border-t border-emerald-300/20 bg-[#07100f] px-3 py-3 text-sm text-white sm:px-6${open ? " fcc-advertising-panel-open" : ""}`}>
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-col">
      <div className="fcc-advertising-controls flex shrink-0 flex-wrap items-center justify-between gap-3">
        <button ref={settings} type="button" aria-expanded={open} aria-controls="fcc-advertising-settings" className="min-h-11 rounded-lg px-2 underline underline-offset-4 focus-visible:outline focus-visible:outline-emerald-300" onClick={() => { setOpen(!open); if (!open) requestAnimationFrame(() => panel.current?.focus()); }}>Privacy settings</button>
        <Link to="/privacy" className="px-2 py-3 underline underline-offset-4">Privacy notice</Link>
      </div>
      {open && <section ref={panel} tabIndex={-1} id="fcc-advertising-settings" aria-labelledby="fcc-advertising-title" className="flex min-h-0 flex-col pb-2 pt-3">
        <h2 id="fcc-advertising-title" className="shrink-0 text-lg font-bold">Your analytics privacy</h2>
        <div tabIndex={0} role="region" aria-label="Analytics privacy details" className="min-h-0 overflow-y-auto overscroll-contain">
          <p className="mt-2 leading-6 text-white/80">With your permission, FCC uses Umami to measure visits and use of the site. Analytics is optional and your choice does not affect playing. FCC does not load the X advertising pixel.</p>
          <p className="mt-2 text-sm text-white/70">Analytics: {choice === "accepted" ? "on" : "off"}. Your choice lasts 180 days and can be changed here. Email preferences are separate.</p>
          {error && <p role="alert" className="mt-3 text-amber-200">{error}</p>}
        </div>
        <div className="fcc-advertising-actions mt-4 flex shrink-0 flex-wrap gap-3">
          <button type="button" className={actionClass} onClick={() => choose("accepted")}>Accept analytics</button>
          <button type="button" className={actionClass} onClick={() => choose("rejected")}>Reject analytics</button>
        </div>
      </section>}
    </div>
  </div>;
}
