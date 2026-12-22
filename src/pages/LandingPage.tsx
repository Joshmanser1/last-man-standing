import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supa } from "../lib/supabaseClient";

const steps = [
  { number: "01", title: "Pick", text: "Choose one Premier League team to win each round. You can use each team only once." },
  { number: "02", title: "Survive", text: "If your team wins, you go through. A draw, loss or missed pick means you're out." },
  { number: "03", title: "Win", text: "Keep picking a different team each round. Be the last player standing to win." },
];

export default function LandingPage() {
  const [authed, setAuthed] = useState(false);

  useEffect(() => {
    supa.auth.getSession().then(({ data }) => setAuthed(!!data.session?.user?.id));
    const { data: sub } = supa.auth.onAuthStateChange((_event, session) =>
      setAuthed(!!session?.user?.id)
    );
    return () => sub.subscription.unsubscribe();
  }, []);

  const hostHref = authed ? "/private/create" : "/login?next=%2Fprivate%2Fcreate";
  const joinHref = "/private";

  return (
    <main className="fcc-landing-shell min-h-screen text-white">
      <section className="fcc-landing-hero relative overflow-hidden">
        <div className="mx-auto max-w-6xl px-4 py-14 sm:px-6 md:py-28">
          <div className="max-w-2xl">
            <p className="text-xs font-extrabold uppercase tracking-[0.22em] text-emerald-300/85">Last-Man-Standing</p>
            <h1 className="mt-3 text-4xl font-extrabold leading-tight tracking-tight sm:text-5xl md:text-6xl">
              Host. Join. <span className="text-emerald-400">Survive.</span>
            </h1>
            <p className="fcc-landing-description mt-4 max-w-xl text-base leading-relaxed text-emerald-50/90 sm:text-lg">
              Pick one Premier League team each round. Win and survive. Draw or lose and you&apos;re out.
            </p>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <Link to={hostHref} className="btn btn-primary justify-center px-6 py-3">Create a Free League</Link>
              <Link to={joinHref} className="btn btn-ghost justify-center border-emerald-300/35 px-6 py-3 text-emerald-100 hover:border-emerald-200 hover:bg-emerald-400/10">Join a League</Link>
            </div>
            <details className="fcc-landing-guide mt-5 max-w-xl rounded-2xl border border-emerald-200/25 bg-[#081b16]/90 text-sm text-emerald-50">
              <summary className="cursor-pointer rounded-2xl px-4 py-3 font-semibold text-emerald-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300">New here? How to Play</summary>
              <div className="space-y-2 border-t border-white/10 px-4 py-3 leading-relaxed text-emerald-50/90">
                <p>Join a league or create one and invite your friends. Before each deadline, pick one team to win.</p>
                <p>A win keeps you in. A draw, loss or missed pick knocks you out. You cannot pick the same team twice in one league.</p>
                <p>The last player standing wins. If nobody survives a round, the league awaits a rollover decision.</p>
              </div>
            </details>
          </div>
        </div>
      </section>

      <section id="features" className="border-t border-white/10" aria-labelledby="steps-heading">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10 md:py-14">
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-300">The game plan</p>
          <h2 id="steps-heading" className="mt-2 text-2xl font-bold sm:text-3xl">Three steps. One goal.</h2>
          <div className="mt-5 grid gap-3 md:grid-cols-3 md:gap-4">
            {steps.map((step) => (
              <article key={step.title} className="fcc-landing-panel flex gap-4 rounded-2xl border p-4 sm:p-5">
                <span aria-hidden="true" className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-emerald-300/40 text-xs font-extrabold text-emerald-300">{step.number}</span>
                <div><h3 className="text-lg font-bold">{step.title}</h3><p className="mt-1 text-sm leading-relaxed text-emerald-50/80">{step.text}</p></div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="border-t border-white/10" aria-labelledby="host-heading">
        <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 md:py-14">
          <div className="fcc-landing-panel rounded-2xl border p-5 sm:p-7 md:flex md:items-center md:justify-between md:gap-10">
            <div className="max-w-2xl">
              <p className="text-xs font-bold uppercase tracking-[0.2em] text-emerald-300">Bring your people together</p>
              <h2 id="host-heading" className="mt-2 text-2xl font-bold sm:text-3xl">Your league, made easy.</h2>
              <p className="mt-3 text-sm leading-relaxed text-emerald-50/80 sm:text-base">Create a league, share the invite link and get your friends involved. FCC takes care of fixtures, eliminations and round progression.</p>
            </div>
            <Link to={hostHref} className="btn btn-primary mt-5 justify-center px-6 py-3 md:mt-0 md:shrink-0">Create a Free League</Link>
          </div>
        </div>
      </section>

      <section className="border-t border-white/10 px-4 py-10 text-center sm:px-6 md:py-14" aria-labelledby="final-heading">
        <h2 id="final-heading" className="text-2xl font-bold sm:text-3xl">Ready to get started?</h2>
        <p className="mt-2 text-sm text-emerald-50/80 sm:text-base">Start a league with friends or join one with an invite.</p>
        <div className="mx-auto mt-5 flex max-w-md flex-col gap-3 sm:flex-row sm:justify-center">
          <Link to={hostHref} className="btn btn-primary justify-center px-6 py-3">Create a Free League</Link>
          <Link to={joinHref} className="btn btn-ghost justify-center border-emerald-300/35 px-6 py-3 text-emerald-100">Join a League</Link>
        </div>
      </section>

      <footer className="border-t border-white/10">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 px-4 py-8 text-sm md:flex-row">
          <p className="opacity-70">© {new Date().getFullYear()} Fantasy Command Centre</p>
          <div className="flex items-center gap-6"><Link to="/terms" className="opacity-80 hover:opacity-100">Terms</Link><Link to="/privacy" className="opacity-80 hover:opacity-100">Privacy</Link><Link to="/contact" className="opacity-80 hover:opacity-100">Contact</Link></div>
        </div>
      </footer>
    </main>
  );
}
