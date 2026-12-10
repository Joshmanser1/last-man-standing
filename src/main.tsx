import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
import { NotificationsProvider } from "./components/Notifications";

// === Sentry (v8) setup — only needs @sentry/react ===
import * as Sentry from "@sentry/react";

// Drop monitoring events that could contain a prospect URL or bearer token,
// including navigation breadcrumbs recorded before a document navigation.
function containsDemoSecret(value: unknown) {
  try { return /\/demo(?:\/|[#?]|$)|[a-f0-9]{64}/i.test(JSON.stringify(value)); }
  catch { return true; }
}
const SENTRY_DSN = import.meta.env.VITE_SENTRY_DSN as string | undefined;

if (import.meta.env.PROD && SENTRY_DSN && !/^\/(?:demo(?:\/|$)|admin\/prospect-demos(?:\/|$))/.test(window.location.pathname)) {
  Sentry.init({
    dsn: SENTRY_DSN,
    beforeSend: event => containsDemoSecret(event) ? null : event,
    beforeSendTransaction: event => containsDemoSecret(event) ? null : event,
    beforeBreadcrumb: breadcrumb => containsDemoSecret(breadcrumb) ? null : breadcrumb,
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate: 0.3,
    environment: import.meta.env.MODE || "production",
    release: `fantasy-command-centre@${import.meta.env.VITE_APP_VERSION || "1.0.0"}`,
  });
  // Expose for console testing in prod
  (window as any).Sentry = Sentry;
}

const rootElement = document.getElementById("root") as HTMLElement;

ReactDOM.createRoot(rootElement).render(
  <React.StrictMode>
    <Sentry.ErrorBoundary
      fallback={
        <div style={{ padding: "2rem", textAlign: "center" }}>
          <h2>Something went wrong 😬</h2>
          <p>The team’s been notified — please refresh the page.</p>
        </div>
      }
    >
      <NotificationsProvider>
        <App />
      </NotificationsProvider>
    </Sentry.ErrorBoundary>
  </React.StrictMode>
);
