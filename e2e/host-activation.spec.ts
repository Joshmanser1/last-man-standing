import { test, expect } from "@playwright/test";

for (const width of [320, 390]) test(`signed-out host resumes creation and manages sharing at ${width}px`, async ({ page }) => {
  test.setTimeout(120_000);
  const user = { id: "11111111-1111-4111-8111-111111111111", email: "host@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  const session = { access_token: "mock-token", refresh_token: "mock-refresh", expires_in: 3600, token_type: "bearer", user };
  let signedIn = false;
  let league: any = null;
  let otherLeague: any = null;
  let creation: any = null;
  await page.setViewportSize({ width, height: 800 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "share", { configurable: true, value: async (data: unknown) => { (window as any).__shared = data; } });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (value: string) => { (window as any).__copied = value; } } });
  });
  await page.route("**/auth/v1/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/verify")) { signedIn = true; return route.fulfill({ json: session }); }
    if (path.endsWith("/user")) return route.fulfill({ status: signedIn ? 200 : 401, json: signedIn ? user : {} });
    if (path.endsWith("/token")) return route.fulfill({ status: signedIn ? 200 : 401, json: signedIn ? session : {} });
    return route.fulfill({ json: {} });
  });
  await page.route("**/rest/v1/**", route => route.fulfill({ json: new URL(route.request().url()).pathname.endsWith("/profiles") ? { id: user.id, display_name: "Test Host", email: user.email } : [] }));
  await page.route("**/api/**", route => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/create-league") {
      creation = route.request().postDataJSON();
      league = { id: "league-1", name: creation.name, created_by: user.id, created_at: "2026-12-20T12:00:00Z", join_code: creation.join_code, is_public: false, fpl_start_event: creation.fpl_start_event, start_date_utc: creation.start_date_utc };
      return route.fulfill({ json: league });
    }
    if (path === "/api/fpl") return route.fulfill({ json: { teams: [], events: [
      { id: 1, name: "Gameweek 1", deadline_time: "2030-01-01T11:00:00Z", is_next: true, finished: false },
      { id: 2, name: "Gameweek 2", deadline_time: "2030-01-08T11:00:00Z", finished: false },
    ] } });
    if (path === "/api/user-leagues") return route.fulfill({ json: league ? [league, ...(otherLeague ? [otherLeague] : [])] : [] });
    if (path === "/api/league-members") {
      const leagueId = route.request().postDataJSON().league_id;
      return route.fulfill({ json: (leagueId === league.id ? [user.id, "one", "two", "three", "four", "five", "five"] : [user.id]).map(player_id => ({ player_id, league_id: leagueId, display_name: player_id })) });
    }
    if (path === "/api/league-state") return route.fulfill({ json: { league, rounds: [{ round_number: 1, pick_deadline_utc: "2030-01-08T11:00:00Z" }], teams: [] } });
    if (path === "/api/admin") return route.fulfill({ json: { is_site_admin: false } });
    return route.fulfill({ json: {} });
  });
  await page.goto("/");
  const rejectAnalytics = page.getByRole("button", { name: "Reject analytics", exact: true });
  if (await rejectAnalytics.isVisible()) await rejectAnalytics.click();
  await page.getByRole("link", { name: "Create a Free League" }).first().click();
  await expect(page).toHaveURL(/\/login\?next=/);
  expect(new URL(page.url()).searchParams.get("next")).toBe("/private/create");
  await page.getByPlaceholder("Your name", { exact: true }).fill("Test Host");
  await page.getByPlaceholder("you@email.com").fill(user.email);
  await page.getByRole("button", { name: "Send code", exact: true }).click();
  await page.getByPlaceholder("123456", { exact: true }).fill("123456");
  await page.getByRole("button", { name: "Verify code", exact: true }).click();
  await expect(page).toHaveURL(/\/private\/create/);
  await expect(page.getByLabel("League name")).toBeVisible();
  await expect(page.getByRole("heading", { name: "My private leagues" })).toHaveCount(0);
  await page.getByLabel("League name").fill("Office league");
  await expect(page.getByLabel("When should your league start?").locator("option[value='2']")).toContainText("Gameweek 2 — 8 Jan 2030, 11:00 GMT");
  await expect(page.getByText(/local fallback/i)).toHaveCount(0);
  await page.getByLabel("When should your league start?").selectOption("2");
  await page.getByRole("button", { name: "Create private league" }).click();
  const panel = page.getByRole("region", { name: "League created" });
  await expect(panel).toContainText("Office league");
  await expect(panel).toContainText("5 of 5 players joined (excluding you)");
  expect(creation.fpl_start_event).toBe(2);
  expect(creation.start_date_utc).toBe("2030-01-08T11:00:00Z");
  await expect(panel).toContainText(/First-pick deadline:.*2030/);
  await expect(panel.getByText(/Join my Last Man Standing league/)).toBeHidden();
  await panel.getByText("View invitation message").click();
  await expect(panel.getByText(/Join my Last Man Standing league/)).toBeVisible();
  await panel.getByRole("button", { name: "Share invitation" }).click();
  expect(await page.evaluate(() => (window as any).__shared.url)).toContain("/private/join?code=");
  await panel.getByRole("button", { name: "Copy invite link" }).click();
  await expect(panel.getByRole("status")).toContainText("copied");
  const whatsapp = panel.getByRole("link", { name: "WhatsApp" });
  const copy = panel.getByRole("button", { name: "Copy invite link" });
  await expect(whatsapp).toHaveAttribute("href", /wa\.me/);
  const waBox = await whatsapp.boundingBox();
  const copyBox = await copy.boundingBox();
  const actionWidth = await whatsapp.locator("..").evaluate(element => element.clientWidth);
  if (actionWidth >= 232) expect(waBox!.y).toBe(copyBox!.y);
  else expect(copyBox!.y).toBeGreaterThan(waBox!.y);
  expect(Math.abs(waBox!.width - copyBox!.width)).toBeLessThan(1);
  await page.getByRole("button", { name: "View My League" }).click();
  await expect(page).toHaveURL(/\/private$/);
  const returning = page.getByRole("region", { name: "Invite players" });
  await expect(returning).toContainText("5 of 5 players joined (excluding you)");
  await expect(returning.getByRole("button", { name: "Share invitation" })).toBeVisible();
  await expect(page.getByLabel("Selected league")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Create League", exact: true })).toBeVisible();
  await expect(page.getByText("Invite code:")).toBeHidden();
  await page.getByText("League details and members").click();
  await expect(page.getByText("Invite code:")).toBeVisible();
  await expect(page.getByText("Created: 20 Dec 2026")).toBeVisible();
  await expect(page.getByText("Starts: GW2 — 8 Jan 2030")).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy share link" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Copy code" })).toBeVisible();
  await expect(page.getByText("Members (7)")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("region", { name: "Invite players" })).toBeVisible();
  await page.getByRole("button", { name: "Create League", exact: true }).click();
  await expect(page.getByLabel("League name")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { name: "My private leagues" })).toBeVisible();
  otherLeague = { id: "league-2", name: "Friends league", created_by: "friend", join_code: "FRIEND", is_public: false };
  await page.reload();
  const selection = page.getByLabel("Selected league");
  await expect(selection).toBeVisible();
  await selection.selectOption("league-2");
  await expect(selection).toHaveValue("league-2");
  await page.getByText("League details and members").click();
  await expect(page.getByText("Invite code: FRIEND")).toBeVisible();
  await selection.selectOption("league-1");
  await expect(page.getByRole("region", { name: "Invite players" })).toContainText("Office league");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
