import { test, expect, type Page } from "@playwright/test";
import { ADVERTISING_CONSENT_KEY, ADVERTISING_CONSENT_VERSION } from "../src/lib/advertisingConsent";

test.use({ timezoneId: "America/New_York" });

const user = {
  id: "11111111-1111-4111-8111-111111111111", email: "entrant@example.test",
  email_confirmed_at: "2026-10-01T12:00:00Z", aud: "authenticated", role: "authenticated",
  app_metadata: {}, user_metadata: {}, created_at: "2026-10-01T12:00:00Z",
};
const theme = {
  enabled: true, hostName: "Fantasy Command Centre", displayName: "£100 Last Man Standing",
  primaryColour: "#0f766e", secondaryColour: "#0f172a", tagline: "One team. One win. Survive and go again.",
};
const paidPath = (creative: string) => `/private/join?code=FCCLMS&utm_source=twitter&utm_medium=paid&utm_campaign=fcc_100_oct26&utm_content=${creative}`;
const markLeagueId = "e2894278-99e2-484d-bbb4-27f3dd86fd74";
const markTheme = {
  enabled: true, hostName: "Mark FPL", displayName: "Mark FPL v2", hostLogoUrl: "/favicon.png",
  primaryColour: "#210747", secondaryColour: "#F7E600",
};
const the44Theme = {
  enabled: true, hostName: "The 44", displayName: "The 44 - v2", hostLogoUrl: "/favicon.png",
  primaryColour: "#17211e", secondaryColour: "#080d0b",
};
const markPath = "/private/join?code=MARKV2&utm_source=twitter&utm_medium=creator&utm_campaign=mark_fpl_rollover_oct26&utm_content=mark_fpl_post";

for (const width of [320, 375, 390, 1280]) {
  test(`T44LMS ${width}px: prize and rules appear before joining`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await setup(page, "T44LMS");
    await page.goto("/j/the44v2");
    const banner = page.getByRole("heading", { name: "£50 prize pot" });
    await expect(banner).toBeVisible();
    await expect(page.getByText("Free to enter", { exact: true })).toBeVisible();
    await expect(page.getByText("The 44 - v2 · Last Man Standing")).toBeVisible();
    await expect(page.getByRole("img", { name: "The 44 logo" })).toBeVisible();
    await expect(page.getByText(/Friday 23 October.*6:30 pm UK time/)).toBeVisible();
    await expect(page.getByText("Round 1", { exact: true })).toBeVisible();
    await expect(page.getByText("Players:", { exact: true }).locator(".." )).toContainText("7");
    await expect(page.getByText("Picked:", { exact: true }).locator(".." )).toContainText("2");
    await expect(page.getByRole("heading", { name: "Prize & Payment" })).toBeVisible();
    await expect(page.getByText(/jointly funded by The 44 and FCC/)).toBeVisible();
    await expect(page.getByText(/bank transfer, PayPal or an agreed gift voucher/)).toBeVisible();
    await expect(page.getByText(/no players survive a round/)).toBeVisible();
    const bannerBox = await banner.boundingBox();
    const button = page.getByRole("button", { name: "Join The 44 v2" });
    await expect(banner.locator("xpath=ancestor::section").getByRole("button", { name: "Join The 44 v2" })).toBeVisible();
    const buttonBox = await button.boundingBox();
    expect(bannerBox!.y).toBeLessThan(buttonBox!.y);
    const rulesBox = await page.getByRole("heading", { name: "Prize & Payment" }).boundingBox();
    expect(buttonBox!.y).toBeLessThan(rulesBox!.y);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test("The 44 prize terms do not appear on other invites", async ({ page }) => {
  await setup(page, "OTHER");
  await page.goto("/private/join?code=OTHER");
  await expect(page.getByRole("heading", { name: "Prize & Payment" })).toHaveCount(0);
  await expect(page.getByText("£50 prize pot", { exact: true })).toHaveCount(0);
});

test("The 44 tracked invite resumes joining after sign-in", async ({ page }) => {
  const calls = await setup(page, "T44LMS");
  await page.goto("/j/the44v2");
  await page.getByRole("button", { name: "Join The 44 v2" }).click();
  await page.waitForURL("**/login?next=**");
  expect(new URL(page.url()).searchParams.get("next")).toBe("/private/join?code=T44LMS&utm_source=twitter&utm_campaign=the44");
  await signIn(page);
  await page.waitForURL("**/make-pick");
  expect(calls.joins[0]).toMatchObject({ join_code: "T44LMS", preserve_existing_membership: true, joinAttribution: {
    source: "twitter", campaign: "the44", joinCode: "T44LMS",
  } });
});

test("Mark desktop keeps the branded hero and join action", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await setup(page, "MARKV2");
  await page.goto("/j/mark-fpl-rollover");
  const hero = page.getByRole("heading", { name: "£50 Rollover" }).locator("xpath=ancestor::section");
  await expect(hero.getByRole("img", { name: "Mark FPL logo" })).toBeVisible();
  await expect(hero.getByRole("button", { name: "Join Mark's £50 LMS" })).toBeVisible();
  await expect(hero.getByText(/First picks lock:/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

async function setup(page: Page, code = "FCCLMS", deadline: string | null = "2026-10-23T17:30:00Z", advertising: "accepted" | "rejected" | null = "accepted", mockUmami = true) {
  await page.clock.setFixedTime(new Date("2026-10-21T12:00:00Z"));
  let authenticated = false;
  const league = { id: code === "MARKV2" ? markLeagueId : "acquisition-league", name: code === "MARKV2" ? "Mark FPL v2" : code === "T44LMS" ? "The 44 - v2" : code === "FCCLMS" ? "FCC £100 Last Man Standing" : "Other Club", join_code: code, current_round: 1, status: "active", is_public: false, managed_theme: code === "MARKV2" ? markTheme : code === "T44LMS" ? the44Theme : theme };
  const round = { id: "round-1", league_id: league.id, round_number: 1, status: "upcoming", pick_deadline_utc: deadline };
  const teams = [{ id: "arsenal", name: "Arsenal", code: "ARS", league_id: league.id }, { id: "everton", name: "Everton", code: "EVE", league_id: league.id }];
  const members = [{ player_id: user.id, league_id: league.id, is_active: true, display_name: "Test Entrant", joined_at: "2026-10-01T12:00:00Z" }];
  const calls = { joins: [] as Record<string, any>[], picks: 0, previews: [] as string[], advertisingRequests: [] as string[] };
  const controls = { failOtp: false, joinFailure: "", previewUnavailable: false, existingActive: false, pickFailure: false, firstPick: true };
  await page.addInitScript(({ key, version, choice, mockTracker }) => {
    if (!sessionStorage.getItem("fcc-test-consent-seeded")) {
      if (choice) localStorage.setItem(key, JSON.stringify({ version, choice, updatedAt: Date.now() }));
      sessionStorage.setItem("fcc-test-consent-seeded", "1");
    }
    (window as any).__events = [];
    if (mockTracker) window.umami = { track: (event, properties) => { (window as any).__events.push({ event, properties }); } };
    // Vite adds this development-only toolbar; it is absent for paid visitors.
    document.addEventListener("DOMContentLoaded", () => {
      const style = document.createElement("style");
      style.textContent = ".fixed.bottom-3.right-3 { display: none !important; }";
      document.head.append(style);
    });
  }, { key: ADVERTISING_CONSENT_KEY, version: ADVERTISING_CONSENT_VERSION, choice: advertising, mockTracker: mockUmami });
  await page.route("https://**/*", route => {
    const url = route.request().url();
    if (/cloud\.umami\.is|ads-twitter\.com|analytics\.twitter\.com|ads-api\.twitter\.com|https:\/\/t\.co\//.test(url)) calls.advertisingRequests.push(url);
    return route.abort();
  });
  await page.route("**/j/*", route => {
    if (code === "MARKV2") return route.fulfill({ status: 302, headers: { Location: markPath } });
    if (code === "T44LMS") return route.fulfill({ status: 302, headers: { Location: "/private/join?code=T44LMS&utm_source=twitter&utm_campaign=the44" } });
    const creative = new URL(route.request().url()).pathname.split("/").pop()!.replace("fcc-paid-", "");
    return route.fulfill({ status: 302, headers: { Location: paidPath(creative) } });
  });
  await page.route("**/auth/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/verify")) {
      if (controls.failOtp) return route.fulfill({ status: 400, json: { msg: "Token is invalid or expired", code: "otp_expired" } });
      authenticated = true;
      return route.fulfill({ json: { access_token: "mock-token", refresh_token: "mock-refresh", expires_in: 3600, token_type: "bearer", user } });
    }
    // A full reload after withdrawal can recover/refresh the persisted session.
    // Model the existing Supabase response, rather than returning an empty token.
    if (path.endsWith("/token")) return route.fulfill({ status: authenticated ? 200 : 401, json: authenticated
      ? { access_token: "mock-token", refresh_token: "mock-refresh", expires_in: 3600, token_type: "bearer", user }
      : { message: "No session" } });
    if (path.endsWith("/user")) return route.fulfill({ status: authenticated ? 200 : 401, json: authenticated ? user : { message: "No session" } });
    return route.fulfill({ json: {} });
  });
  await page.route("**/rest/v1/**", route => {
    const table = new URL(route.request().url()).pathname.split("/").pop();
    return route.fulfill({ json: table === "profiles" ? { id: user.id, display_name: "Test Entrant", email: user.email }
      : table === "rounds" ? [round] : table === "leagues" ? [league] : table === "memberships" ? members
      : table === "fixtures" ? [{ id: "fixture", round_id: round.id, home_team_id: "arsenal", away_team_id: "everton", kickoff_utc: deadline }] : [] });
  });
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/league-by-code") {
      calls.previews.push(route.request().postDataJSON().join_code);
      if (controls.previewUnavailable) return route.fulfill({ status: 404, json: { error: "League unavailable" } });
      return route.fulfill({ json: { league: { ...league, pick_deadline_utc: deadline, player_count: 7, round_one_picked_count: 2, round_one_joining_open: true } } });
    }
    if (path === "/api/join-league") {
      calls.joins.push(route.request().postDataJSON());
      if (controls.joinFailure) return route.fulfill({ status: 409, json: { error: controls.joinFailure } });
      return route.fulfill({ json: { league_id: league.id, membership_created: !controls.existingActive } });
    }
    if (path === "/api/submit-pick") {
      calls.picks++;
      if (controls.pickFailure) return route.fulfill({ status: 409, json: { error: "Pick rejected" } });
      return route.fulfill({ json: { id: "saved-pick-1", first_pick_submitted: controls.firstPick } });
    }
    return route.fulfill({ json: path === "/api/league-state" ? { league, rounds: [round], teams }
      : path === "/api/league-members" ? members : path === "/api/user-leagues" ? [league]
      : path === "/api/admin" ? { is_site_admin: false }
      : path === "/api/marketing-preferences" ? { has_preference: false, marketing_opt_in: false }
      : path.includes("/fpl") ? { teams: [{ id: 1, short_name: "ARS", code: 3, name: "Arsenal" }], events: [] } : [] });
  });
  return Object.assign(calls, { controls });
}

async function signIn(page: Page) {
  await page.getByPlaceholder("Your name", { exact: true }).fill("Test Entrant");
  await page.getByPlaceholder("you@email.com").fill(user.email);
  await page.getByRole("button", { name: "Send code", exact: true }).click();
  await page.getByPlaceholder("123456", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "Verify code", exact: true }).click();
}

for (const outcome of ["first", "existing", "failed"] as const) {
  test(`X conversion: OTP to pick ${outcome}, independent of Umami and no duplicate replay`, async ({ page }) => {
    test.skip(!process.env.VITE_X_FIRST_PICK_EVENT_ID, "Requires an explicitly configured test event ID");
    const calls = await setup(page, "FCCLMS", undefined, "accepted", false);
    calls.controls.firstPick = outcome !== "existing";
    calls.controls.pickFailure = outcome === "failed";
    await page.route("https://static.ads-twitter.com/uwt.js", route => route.fulfill({
      contentType: "application/javascript",
      body: `window.pixelCalls = []; const q = window.twq.queue.slice();
        window.twq.exe = (...args) => window.pixelCalls.push(args);
        q.forEach(args => window.twq.exe(...args));`,
    }));
    await startJoin(page);
    await signIn(page);
    await page.waitForURL("**/make-pick");
    await expect.poll(() => page.evaluate(() => (window as any).pixelCalls?.filter((c: any[]) => c[0] === "config").length)).toBe(1);
    expect(await page.evaluate(() => (window as any).pixelCalls.filter((c: any[]) => c[0] === "event"))).toEqual([]);
    await page.getByTestId("team-select-btn").filter({ has: page.getByText("Arsenal", { exact: true }) }).click();
    await page.getByRole("button", { name: "Submit pick: Arsenal", exact: true }).click();
    if (outcome === "failed") await expect(page.getByText("Pick rejected", { exact: true })).toBeVisible();
    else await expect(page.locator(".pick-success-card")).toBeVisible();
    const events = () => page.evaluate(() => (window as any).pixelCalls.filter((c: any[]) => c[0] === "event"));
    if (outcome === "first") {
      await expect.poll(events).toHaveLength(1);
      const event = (await events())[0];
      expect(event).toEqual(["event", process.env.VITE_X_FIRST_PICK_EVENT_ID, { conversion_id: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
      // A duplicate API completion and a reload cannot emit the same saved pick again.
      await page.evaluate(async () => {
        const modulePath = "/src/lib/xPixel.ts";
        const { trackXFirstPick } = await import(modulePath);
        await Promise.all([trackXFirstPick({ id: "saved-pick-1", first_pick_submitted: true }), trackXFirstPick({ id: "saved-pick-1", first_pick_submitted: true })]);
      });
      expect(await events()).toHaveLength(1);
      await page.reload();
      await expect(page.getByRole("button", { name: "Privacy settings", exact: true })).toBeVisible();
      await page.evaluate(async () => {
        const modulePath = "/src/lib/xPixel.ts";
        await (await import(modulePath)).trackXFirstPick({ id: "saved-pick-1", first_pick_submitted: true });
      });
      expect(await events()).toHaveLength(0);
    } else expect(await events()).toHaveLength(0);
    expect(calls.picks).toBe(1);
  });
}

for (const creative of ["whiteboard", "original", "proveit", "future-creative"]) {
  test(`FCCLMS mobile paid ${creative}: OTP resumes explicit join, first pick and attribution`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 600 });
    const calls = await setup(page);
    await page.goto(`/j/fcc-paid-${creative}`);
    const cta = page.getByRole("button", { name: "PLAY FREE — MAKE YOUR PICK", exact: true });
    await expect(cta).toBeVisible();
    const box = await cta.boundingBox();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThan(600);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.getByText("FREE TO ENTER · NO CARD REQUIRED", { exact: true })).toBeVisible();
    await expect(page.getByText(/Friday 23 October.*6:30 pm UK time/)).toBeVisible();
    const players = page.getByText("Players:").locator("..");
    await expect(players).toContainText("7");
    expect((await players.boundingBox())!.y).toBeGreaterThan(box!.y + box!.height);
    await cta.click();
    await page.waitForURL("**/login?next=**");
    expect(new URL(page.url()).searchParams.get("next")).toBe(paidPath(creative));
    await expect(page.getByRole("heading", { name: "Join the £100 Last Man Standing" })).toBeVisible();
    await expect(page.getByText("Free entry. No card required.", { exact: true })).toBeVisible();
    await expect(page.getByText("Enter your email and we'll send you a sign-in code. Then you can make your first pick.", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Sign out", exact: true })).toHaveCount(0);
    await signIn(page);
    await page.waitForURL("**/make-pick");
    expect(calls.joins).toHaveLength(1);
    expect(calls.joins[0]).toMatchObject({ join_code: "FCCLMS", preserve_existing_membership: true, joinAttribution: { source: "twitter", medium: "paid", campaign: "fcc_100_oct26", content: creative, joinCode: "FCCLMS" } });
    await page.getByTestId("team-select-btn").filter({ has: page.getByText("Arsenal", { exact: true }) }).click();
    await page.getByRole("button", { name: "Submit pick: Arsenal", exact: true }).click();
    await expect(page.locator(".pick-success-card")).toContainText("Pick locked in!");
    expect(calls.picks).toBe(1);
    const events = await page.evaluate(() => (window as any).__events as { event: string; properties: Record<string, unknown> }[]);
    expect(events.map(item => item.event)).toEqual([
      "league_landing_view", "join_clicked", "auth_started", "auth_completed", "league_landing_view", "league_joined", "first_pick_submitted",
    ]);
    for (const item of events) expect(item.properties).toMatchObject({ invite_code: "FCCLMS", utm_source: "twitter", utm_medium: "paid", utm_campaign: "fcc_100_oct26", utm_content: creative });
    expect(calls.previews.every(code => code === "FCCLMS")).toBe(true);
  });
}

test("FCCLMS direct invite uses configured UK deadline even in a different timezone", async ({ page }) => {
  await setup(page, "FCCLMS", "2027-01-08T18:30:00Z");
  await page.goto("/private/join?code=fcclms");
  await expect(page.getByRole("button", { name: "PLAY FREE — MAKE YOUR PICK" })).toBeVisible();
  await expect(page.getByText(/Friday 8 January.*6:30 pm UK time/)).toBeVisible();
});

test("FCCLMS missing deadline is not replaced with a hardcoded date", async ({ page }) => {
  await setup(page, "FCCLMS", null);
  await page.goto("/private/join?code=FCCLMS");
  await expect(page.getByText("First picks lock: To be confirmed")).toBeVisible();
});

for (const width of [360, 375]) {
  test(`MARKV2 ${width}px: branded rollover, explicit OTP join and first pick preserve creator attribution`, async ({ page }) => {
    await page.setViewportSize({ width, height: 667 });
    const calls = await setup(page, "MARKV2", "2027-01-08T18:30:00Z");
    // Exercise a completely new FCC profile as well as an existing player.
    let profile: Record<string, unknown> | null = width === 360 ? null : { id: user.id, display_name: "Test Entrant" };
    await page.route("**/rest/v1/profiles**", route => {
      if (route.request().method() === "POST") profile = route.request().postDataJSON();
      return route.fulfill({ json: profile });
    });
    await page.goto("/j/mark-fpl-rollover");
    await expect(page.getByRole("heading", { name: "£50 Rollover", exact: true })).toBeVisible();
    await expect(page.getByText("Mark FPL v2", { exact: true })).toBeVisible();
    await expect(page.getByText("Free Entry · Starts FPL GW9", { exact: true })).toBeVisible();
    await expect(page.getByText("Pick a Premier League team to win each round. Survive and progress.", { exact: true })).toBeVisible();
    await expect(page.getByText("91 entered the last competition. After five rounds, nobody won. We're going again.", { exact: true })).toBeVisible();
    await expect(page.getByRole("img", { name: "Mark FPL logo" })).toHaveAttribute("src", markTheme.hostLogoUrl);
    await expect(page.getByText(/Friday 8 January.*6:30 pm UK time/)).toBeVisible();
    const cta = page.getByRole("button", { name: "Join Mark's £50 LMS", exact: true });
    await expect(cta).toHaveCSS("background-color", "rgb(247, 230, 0)");
    await expect(cta).toHaveCSS("color", "rgb(33, 7, 71)");
    const box = (await cta.boundingBox())!;
    expect(box.y + box.height).toBeLessThan(667);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(calls.joins).toHaveLength(0);
    await cta.click();
    await page.waitForURL("**/login?next=**");
    expect(new URL(page.url()).searchParams.get("next")).toBe(markPath);
    await expect(page.getByRole("heading", { name: "Join Mark's £50 LMS" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue", exact: true })).toHaveCount(0);
    await signIn(page);
    await page.waitForURL("**/make-pick");
    expect(calls.joins).toHaveLength(1);
    expect(profile?.display_name).toBe("Test Entrant");
    expect(calls.joins[0]).toMatchObject({ join_code: "MARKV2", preserve_existing_membership: true, joinAttribution: {
      source: "twitter", medium: "creator", campaign: "mark_fpl_rollover_oct26", content: "mark_fpl_post", joinCode: "MARKV2",
    } });
    expect(await page.evaluate(() => localStorage.getItem("active_league_id"))).toBe(markLeagueId);
    await page.getByTestId("team-select-btn").filter({ has: page.getByText("Arsenal", { exact: true }) }).click();
    await page.getByRole("button", { name: "Submit pick: Arsenal", exact: true }).click();
    await expect(page.locator(".pick-success-card")).toContainText("Pick locked in!");
    expect(calls.picks).toBe(1);
    const events = await page.evaluate(() => (window as any).__events);
    for (const event of ["join_clicked", "league_joined", "first_pick_submitted"]) {
      expect(events.filter((item: any) => item.event === event)).toHaveLength(1);
    }
    for (const event of events) expect(event.properties).toMatchObject({ invite_code: "MARKV2", utm_source: "twitter", utm_medium: "creator", utm_campaign: "mark_fpl_rollover_oct26", utm_content: "mark_fpl_post" });
    expect(calls.previews.every(code => code === "MARKV2")).toBe(true);
  });
}

test("MARKV2 returning signed-in player explicitly joins; existing membership is preserved", async ({ page }) => {
  const calls = await setup(page, "MARKV2");
  calls.controls.existingActive = true;
  await page.goto(`/login?next=${encodeURIComponent(markPath)}`);
  await signIn(page);
  await page.waitForURL(`**${markPath}`);
  expect(calls.joins).toHaveLength(0);
  await page.getByRole("button", { name: "Join Mark's £50 LMS", exact: true }).click();
  await page.waitForURL("**/make-pick");
  expect(calls.joins).toHaveLength(1);
  expect(calls.joins[0]).toMatchObject({ join_code: "MARKV2", preserve_existing_membership: true });
  expect(await page.evaluate(() => (window as any).__events.filter((item: any) => item.event === "league_joined"))).toEqual([]);
});

test("MARKV2 missing deadline stays unconfirmed; direct lowercase invite works without campaign parameters", async ({ page }) => {
  await setup(page, "MARKV2", null);
  await page.goto("/private/join?code=markv2");
  await expect(page.getByRole("heading", { name: "£50 Rollover" })).toBeVisible();
  await expect(page.getByText("First picks lock: To be confirmed")).toBeVisible();
});

for (const decision of [null, "rejected"] as const) {
  test(`MARKV2 ${decision || "no decision"}: joining and first pick work without advertising`, async ({ page }) => {
    const calls = await setup(page, "MARKV2", undefined, decision);
    await page.goto(markPath);
    await page.getByRole("button", { name: "Join Mark's £50 LMS", exact: true }).click();
    await page.waitForURL("**/login?next=**");
    await signIn(page);
    await page.waitForURL("**/make-pick");
    expect(calls.joins).toHaveLength(1);
    expect(calls.joins[0]).toMatchObject({ join_code: "MARKV2", firstAttribution: null, joinAttribution: null });
    await page.getByTestId("team-select-btn").filter({ has: page.getByText("Arsenal", { exact: true }) }).click();
    await page.getByRole("button", { name: "Submit pick: Arsenal", exact: true }).click();
    await expect(page.locator(".pick-success-card")).toContainText("Pick locked in!");
    expect(calls.picks).toBe(1);
    expect(calls.advertisingRequests).toEqual([]);
    expect(await page.evaluate(() => (window as any).__events)).toEqual([]);
  });
}

test("other creator invitations retain their own copy and CTA", async ({ page }) => {
  await setup(page, "OTHER");
  await page.goto("/private/join?code=OTHER&utm_campaign=mark_fpl_rollover_oct26");
  await expect(page.getByRole("button", { name: "JOIN FANTASY COMMAND CENTRE'S LEAGUE", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "£50 Rollover" })).toHaveCount(0);
  await expect(page.getByText(/91 entered the last competition/)).toHaveCount(0);
});

test("existing signed-in FCCLMS visitor retains the explicit join flow", async ({ page }) => {
  const calls = await setup(page);
  await page.goto(`/login?next=${encodeURIComponent(paidPath("original"))}`);
  await signIn(page);
  await page.waitForURL(`**${paidPath("original")}`);
  expect(calls.joins).toHaveLength(0); // Login with next alone is never join consent.
  // Model an established session, without an outstanding PKCE callback verifier.
  // A new OTP session is covered separately above, through the existing SPA return.
  await page.evaluate(() => {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("sb-") && key.endsWith("-code-verifier")) localStorage.removeItem(key);
    }
  });
  await page.goto("/j/fcc-paid-original");
  await page.getByRole("button", { name: "PLAY FREE — MAKE YOUR PICK" }).click();
  await page.waitForURL("**/make-pick");
  expect(calls.joins).toHaveLength(1);
});

test("other managed league keeps its landing and login presentation", async ({ page }) => {
  await setup(page, "OTHER");
  await page.goto("/private/join?code=OTHER");
  await expect(page.getByRole("heading", { name: theme.displayName })).toBeVisible();
  await expect(page.getByText("FREE TO ENTER · NO CARD REQUIRED", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "JOIN FANTASY COMMAND CENTRE'S LEAGUE", exact: true }).click();
  await page.waitForURL("**/login?next=**");
  await expect(page.getByRole("heading", { name: "Login", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
});

for (const next of ["", "/make-pick", "/private/join", "//evil.test/private/join?code=FCCLMS", "/\\evil.test/private/join?code=FCCLMS", "/j/fcc-paid-original"]) {
  test(`generic login is preserved without reliable FCCLMS context: ${next || "standalone"}`, async ({ page }) => {
    await setup(page);
    await page.addInitScript(() => sessionStorage.setItem("fcc_invite_attribution_v1", JSON.stringify({ inviteCode: "FCCLMS" })));
    await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : "/login");
    await expect(page.getByRole("heading", { name: "Login", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Continue", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();
  });
}

const intentKey = "fcc_pending_private_join_v1";
const joinButton = (page: Page) => page.getByRole("button", { name: "PLAY FREE — MAKE YOUR PICK", exact: true });
async function startJoin(page: Page) {
  await page.goto(paidPath("whiteboard"));
  await joinButton(page).click();
  await page.waitForURL("**/login?next=**");
}

test("cancelled login clears intent; later standalone sign-in does not join", async ({ page }) => {
  const calls = await setup(page);
  await startJoin(page);
  await page.goBack();
  await expect(joinButton(page)).toBeVisible();
  expect(await page.evaluate(key => sessionStorage.getItem(key), intentKey)).toBeNull();
  await page.goto(`/login?next=${encodeURIComponent(paidPath("whiteboard"))}`);
  await signIn(page);
  await page.waitForURL(`**${paidPath("whiteboard")}`);
  await expect(joinButton(page)).toBeEnabled();
  expect(calls.joins).toHaveLength(0);
});

test("failed OTP never joins; successful retry resumes exactly once", async ({ page }) => {
  const calls = await setup(page);
  calls.controls.failOtp = true;
  await startJoin(page);
  await signIn(page);
  await expect(page.getByText("That code is invalid or has expired. Request a new code and try again.", { exact: true })).toBeVisible();
  expect(calls.joins).toHaveLength(0);
  calls.controls.failOtp = false;
  await page.getByRole("button", { name: "Verify code", exact: true }).click();
  await page.waitForURL("**/make-pick");
  expect(calls.joins).toHaveLength(1);
});

test("login reload retains the exact intent; back/reload after completion never replays it", async ({ page }) => {
  const calls = await setup(page);
  await startJoin(page);
  await page.reload();
  await signIn(page);
  await page.waitForURL("**/make-pick");
  expect(calls.joins).toHaveLength(1);
  expect(await page.evaluate(key => sessionStorage.getItem(key), intentKey)).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("active_league_id"))).toBe("acquisition-league");
  await page.goBack();
  await expect(joinButton(page)).toBeEnabled();
  await page.reload();
  await expect(joinButton(page)).toBeEnabled();
  expect(calls.joins).toHaveLength(1);
});

test("expired intent returns to manual joining without an automatic request", async ({ page }) => {
  const calls = await setup(page);
  await startJoin(page);
  await page.evaluate(key => {
    const intent = JSON.parse(sessionStorage.getItem(key)!);
    intent.createdAt -= 16 * 60 * 1000;
    sessionStorage.setItem(key, JSON.stringify(intent));
  }, intentKey);
  await signIn(page);
  await page.waitForURL(`**${paidPath("whiteboard")}`);
  await expect(joinButton(page)).toBeEnabled();
  expect(calls.joins).toHaveLength(0);
  expect(await page.evaluate(key => sessionStorage.getItem(key), intentKey)).toBeNull();
});

for (const failure of ["Joining is closed because Round 1 has already started.", "Your membership is inactive. You cannot rejoin this league.", "Failed to join league."]) {
  test(`automatic join failure is consumed and allows manual retry: ${failure}`, async ({ page }) => {
    const calls = await setup(page);
    calls.controls.joinFailure = failure;
    await startJoin(page);
    await signIn(page);
    await expect(page.getByText(failure, { exact: true })).toBeVisible();
    expect(calls.joins).toHaveLength(1);
    expect(await page.evaluate(key => sessionStorage.getItem(key), intentKey)).toBeNull();
    calls.controls.joinFailure = "";
    await joinButton(page).click();
    await page.waitForURL("**/make-pick");
    expect(calls.joins).toHaveLength(2);
    expect(await page.evaluate(() => (window as any).__events.filter((item: any) => item.event === "join_clicked").length)).toBe(2);
    expect(await page.evaluate(() => (window as any).__events.filter((item: any) => item.event === "league_joined").length)).toBe(1);
  });
}

test("invitation becoming unavailable during OTP clears intent without joining", async ({ page }) => {
  const calls = await setup(page);
  await startJoin(page);
  calls.controls.previewUnavailable = true;
  await signIn(page);
  await expect(page.getByRole("heading", { name: "Invite unavailable" })).toBeVisible();
  expect(calls.joins).toHaveLength(0);
  expect(await page.evaluate(key => sessionStorage.getItem(key), intentKey)).toBeNull();
});

test("existing active membership opens picks without counting a new join", async ({ page }) => {
  const calls = await setup(page);
  calls.controls.existingActive = true;
  await startJoin(page);
  await signIn(page);
  await page.waitForURL("**/make-pick");
  expect(calls.joins).toHaveLength(1);
  expect(calls.joins[0].preserve_existing_membership).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem("active_league_id"))).toBe("acquisition-league");
  expect(await page.evaluate(() => (window as any).__events.filter((item: any) => item.event === "league_joined").length)).toBe(0);
});

test("ordinary private invite also resumes only its explicitly requested join", async ({ page }) => {
  const calls = await setup(page, "OTHER");
  await page.goto("/private/join?code=OTHER&utm_content=private-invite");
  await page.getByRole("button", { name: "JOIN FANTASY COMMAND CENTRE'S LEAGUE", exact: true }).click();
  await page.waitForURL("**/login?next=**");
  await signIn(page);
  await page.waitForURL("**/make-pick");
  expect(calls.joins).toHaveLength(1);
  expect(calls.joins[0].join_code).toBe("OTHER");
});

test("automatic continuation waits for successful profile resolution", async ({ page }) => {
  const calls = await setup(page);
  let failSave = true;
  let savedProfile: Record<string, unknown> | null = null;
  await page.route("**/rest/v1/profiles**", route => {
    if (route.request().method() !== "POST") return route.fulfill({ json: savedProfile });
    if (failSave) return route.fulfill({ status: 503, json: { message: "Profile unavailable" } });
    savedProfile = { ...route.request().postDataJSON(), display_name: "Test Entrant" };
    return route.fulfill({ json: savedProfile });
  });
  await startJoin(page);
  await signIn(page);
  await expect(page.locator("#profile-name")).toBeVisible();
  expect(calls.joins).toHaveLength(0);
  failSave = false;
  await page.locator("#profile-name").fill("Test Entrant");
  await page.locator("form").getByRole("button", { name: "Continue", exact: true }).click();
  await page.waitForURL("**/make-pick");
  expect(calls.joins).toHaveLength(1);
});

for (const decision of [null, "rejected"] as const) {
  test(`${decision || "no decision"}: mobile paid invite, OTP, join and first pick work without advertising`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 600 });
    const calls = await setup(page, "FCCLMS", "2026-10-23T17:30:00Z", decision);
    await page.goto(paidPath("whiteboard"));
    const join = joinButton(page);
    await expect(join).toBeVisible();
    const box = (await join.boundingBox())!;
    expect(box.y + box.height).toBeLessThan(600);
    expect(await join.evaluate(element => {
      const rect = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
    })).toBe(true);
    if (decision === "rejected") {
      await page.getByRole("button", { name: "Privacy settings", exact: true }).click();
      await page.getByRole("button", { name: "Reject advertising", exact: true }).click();
    }
    await join.click();
    await page.waitForURL("**/login?next=**");
    expect(await page.evaluate(key => JSON.parse(sessionStorage.getItem(key)!).code, intentKey)).toBe("FCCLMS");
    await signIn(page);
    await page.waitForURL("**/make-pick");
    expect(calls.joins).toHaveLength(1);
    expect(calls.joins[0]).toMatchObject({ join_code: "FCCLMS", firstAttribution: null, joinAttribution: null });
    await page.getByTestId("team-select-btn").filter({ has: page.getByText("Arsenal", { exact: true }) }).click();
    await page.getByRole("button", { name: "Submit pick: Arsenal", exact: true }).click();
    await expect(page.locator(".pick-success-card")).toContainText("Pick locked in!");
    expect(calls.picks).toBe(1);
    expect(calls.advertisingRequests).toEqual([]);
    expect(await page.evaluate(() => (window as any).__events)).toEqual([]);
    const stored = await page.evaluate(() => ({
      first: localStorage.getItem("fcc_attribution_first_touch_v1"),
      join: localStorage.getItem("fcc_attribution_join_touch_v1"),
      funnel: sessionStorage.getItem("fcc_invite_attribution_v1"),
    }));
    expect(stored).toEqual({ first: null, join: null, funnel: null });
  });
}

test("accept on an open invitation starts current-view reporting and preserves consented UTMs through the full flow", async ({ page }) => {
  const calls = await setup(page, "FCCLMS", "2026-10-23T17:30:00Z", null);
  await page.goto(paidPath("whiteboard"));
  await expect(joinButton(page)).toBeVisible();
  expect(calls.advertisingRequests).toEqual([]);
  expect(await page.evaluate(() => (window as any).__events)).toEqual([]);
  await page.getByRole("button", { name: "Accept advertising", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__events.map((event: any) => event.event))).toEqual(["league_landing_view"]);
  await joinButton(page).click();
  await page.waitForURL("**/login?next=**");
  await signIn(page);
  await page.waitForURL("**/make-pick");
  await page.getByTestId("team-select-btn").filter({ has: page.getByText("Arsenal", { exact: true }) }).click();
  await page.getByRole("button", { name: "Submit pick: Arsenal", exact: true }).click();
  await expect(page.locator(".pick-success-card")).toContainText("Pick locked in!");
  expect(calls.joins[0].joinAttribution).toMatchObject({ source: "twitter", medium: "paid", content: "whiteboard" });
  const events = await page.evaluate(() => (window as any).__events);
  expect(events.filter((event: any) => event.event === "join_clicked")).toHaveLength(1);
  expect(events.filter((event: any) => event.event === "league_joined")).toHaveLength(1);
  expect(events.filter((event: any) => event.event === "first_pick_submitted")).toHaveLength(1);
  for (const event of events) expect(event.properties).toMatchObject({ invite_code: "FCCLMS", utm_source: "twitter", utm_content: "whiteboard" });
  expect(calls.advertisingRequests.filter(url => url.includes("uwt.js"))).toHaveLength(1);
  expect(calls.advertisingRequests.filter(url => url.includes("cloud.umami.is/script.js"))).toHaveLength(1);
});

test("logged-in player can withdraw and submit a first pick without further tracking", async ({ page }) => {
  const calls = await setup(page);
  await startJoin(page);
  await signIn(page);
  await page.waitForURL("**/make-pick");
  const before = calls.advertisingRequests.length;
  await page.getByRole("button", { name: "Privacy settings", exact: true }).click();
  await Promise.all([
    page.waitForEvent("load"),
    page.getByRole("button", { name: "Reject advertising and reload", exact: true }).click(),
  ]);
  await expect(page.getByTestId("team-select-btn").filter({ has: page.getByText("Arsenal", { exact: true }) })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("active_league_id"))).toBe("acquisition-league");
  await page.getByTestId("team-select-btn").filter({ has: page.getByText("Arsenal", { exact: true }) }).click();
  await page.getByRole("button", { name: "Submit pick: Arsenal", exact: true }).click();
  await expect(page.locator(".pick-success-card")).toContainText("Pick locked in!");
  expect(calls.picks).toBe(1);
  expect(calls.advertisingRequests).toHaveLength(before);
  expect(await page.evaluate(() => (window as any).__events)).toEqual([]);
});

test("only consented landing events wait for a delayed Umami SDK; pre-consent clicks are not replayed", async ({ page }) => {
  await setup(page, "FCCLMS", "2026-10-23T17:30:00Z", null, false);
  let release!: () => void;
  const ready = new Promise<void>(resolve => { release = resolve; });
  let requested = false;
  await page.route("https://cloud.umami.is/script.js", async route => {
    requested = true;
    await ready;
    await route.fulfill({ contentType: "application/javascript", body: `
      window.umami = { track: function(event, properties) { window.__events.push({event,properties}); }};
    ` });
  });
  await page.goto(paidPath("whiteboard"));
  await expect(joinButton(page)).toBeVisible();
  expect(requested).toBe(false);
  await page.getByRole("button", { name: "Accept advertising", exact: true }).click();
  await expect.poll(() => requested).toBe(true);
  expect(await page.evaluate(() => (window as any).__events)).toEqual([]);
  release();
  await expect.poll(() => page.evaluate(() => (window as any).__events.map((event: any) => event.event))).toEqual(["league_landing_view"]);
  await page.getByRole("button", { name: "Privacy settings", exact: true }).click();
  await page.getByRole("button", { name: "Accept advertising", exact: true }).click();
  expect(await page.evaluate(() => (window as any).__events.map((event: any) => event.event))).toEqual(["league_landing_view"]);
});
