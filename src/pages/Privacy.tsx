export function Privacy() {
  return <article className="mx-auto max-w-3xl space-y-5 rounded-3xl border border-emerald-300/20 bg-[#10201d] p-5 text-white shadow-sm sm:p-8">
    <h1 className="text-3xl font-bold">Privacy at FCC</h1>
    <div className="space-y-2 rounded-xl border border-emerald-300/20 p-4">
      <p><strong>Data controller:</strong> Josh Manser, operating Fantasy Command Centre (FCC) personally.</p>
      <p><strong>Privacy contact:</strong> <a className="underline" href="mailto:josh@fantasycommandcentre.co.uk">josh@fantasycommandcentre.co.uk</a></p>
    </div>
    <h2 className="text-xl font-semibold">Accounts, competitions and retention</h2>
    <p>FCC uses account and competition information to sign you in, manage memberships, record picks and show league results. Where necessary to provide the account and competition services you request, we rely on contractual necessity under Article 6(1)(b) of the UK GDPR. Required sign-in and competition messages are separate from promotional emails.</p>
    <p>On account closure, personal identifiers should be deleted or anonymised when no longer needed, taking account of active competitions, outstanding prizes, disputes, security requirements and applicable legal obligations. Identifiable competition history is retained while necessary for account functionality, competition records and results. These criteria are applied through manual review, not automatic deletion. Contact us to request account closure or a retention review.</p>
    <p>Promotional emails rely on separate consent under Article 6(1)(a). Sending stops when that consent is withdrawn. Necessary consent and suppression records are retained to prevent unwanted contact, with an annual review of continued necessity.</p>
    <h2 className="text-xl font-semibold">Optional analytics</h2>
    <p>Only with your consent, FCC loads Umami to collect page and session activity and site-use events. FCC relies on consent under Article 6(1)(a) and applicable electronic-communications rules; the current tracker is not claimed to qualify for the statistical-purposes exception. Earlier actions are not replayed after you accept.</p>
    <p>Use Privacy settings below on this page and most FCC pages to accept or reject analytics. Settings are not shown on demo and prospect administration pages. No choice means analytics is off. Your choice, date and notice version are stored in this browser for 180 days; an expired record may remain until replaced or cleared. An existing valid choice is preserved. This choice is separate from promotional email consent and applies to this browser and origin.</p>
    <p>You can withdraw at any time using Privacy settings. FCC blocks subsequent Umami sends without reloading the page; a request already sent cannot be recalled. Other open tabs receive the change when their browser delivers the storage event, and suspended tabs recheck when resumed.</p>
    <p>Identifiable visitor records are retained only while necessary to understand site use and investigate problems, with a manual monthly review of retention necessity. This is not an automatic deletion schedule or a statement of Umami Cloud settings.</p>
    <h2 className="text-xl font-semibold">Advertising and essential storage</h2>
    <p>FCC no longer loads the X Pixel or records new browser advertising campaign attribution. Previously collected data and third-party cookies are not automatically erased; contact FCC or the relevant provider about data rights. FCC attempts to remove accessible cookies from the previous X integration.</p>
    <p>Essential storage such as your authentication session, invite code, return URL and pending join request remains available whether or not you accept analytics.</p>
    <p>FCC uses Supabase for authentication and league data, Vercel for hosting, and Resend for configured competition emails. Where configured, Sentry can receive diagnostic and performance information. Provider-side log and backup retention depends on the relevant service and FCC's account settings.</p>
    <p>For questions or requests to access, correct or delete information, contact <a className="underline" href="mailto:josh@fantasycommandcentre.co.uk">josh@fantasycommandcentre.co.uk</a>. You may also contact the <a className="underline" href="https://ico.org.uk/make-a-complaint/" target="_blank" rel="noopener noreferrer">ICO</a>.</p>
  </article>;
}
