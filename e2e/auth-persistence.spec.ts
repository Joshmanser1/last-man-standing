import { expect, test, type Page } from "@playwright/test";

const user = { id: "auth-test-user", email: "test@example.test", aud: "authenticated", role: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
const session = { access_token: "test-token", refresh_token: "test-refresh", token_type: "bearer", expires_in: 3600, user };

async function setup(page: Page, profileStatus = 200) {
  let leagueRequests = 0;
  await page.addInitScript(() => localStorage.setItem("fcc_advertising_consent_v1", JSON.stringify({ version: "fcc-advertising-v2", choice: "rejected", updatedAt: Date.now() })));
  await page.route("**/auth/v1/**", route => route.fulfill({ json: route.request().url().includes("/verify") ? session : route.request().url().includes("/user") ? user : {} }));
  await page.route("**/rest/v1/**", route => route.fulfill({ status: profileStatus, json: profileStatus === 200 ? { id: user.id, display_name: "Test Player", email: user.email } : { message: "Unavailable" } }));
  await page.route("**/api/**", route => {
    if (route.request().url().includes("/user-leagues")) leagueRequests++;
    return route.fulfill({ json: [] });
  });
  return () => leagueRequests;
}

async function login(page: Page) {
  await page.goto("/login?next=%2Fprivate");
  await page.getByPlaceholder("Your name", { exact: true }).fill("Test Player");
  await page.getByPlaceholder("you@email.com").fill(user.email);
  await page.getByRole("button", { name: "Send code", exact: true }).click();
  await page.getByPlaceholder("123456").fill("123456");
  await page.getByRole("button", { name: "Verify code", exact: true }).click();
  await page.waitForURL("**/private");
  await expect(page.getByRole("heading", { name: "Private Leagues", exact: true })).toBeVisible();
}

test("refresh keeps the page mounted and deduplicates header requests", async ({ page }) => {
  const count = await setup(page);
  await login(page);
  const marker = page.locator("main > *").first();
  await marker.evaluate(el => el.setAttribute("data-auth-marker", "kept"));
  const before = count();
  await page.evaluate(async () => {
    const path = "/src/lib/supabaseClient.ts";
    const { supa } = await import(/* @vite-ignore */ path);
    const { data } = await supa.auth.getSession();
    await supa.auth._notifyAllSubscribers("TOKEN_REFRESHED", data.session);
    window.dispatchEvent(new Event("focus"));
  });
  await expect(marker).toHaveAttribute("data-auth-marker", "kept");
  await page.waitForTimeout(300);
  expect(count() - before).toBeLessThanOrEqual(1);
  await page.evaluate(async () => {
    const path = "/src/lib/supabaseClient.ts";
    const { supa } = await import(/* @vite-ignore */ path);
    await supa.auth.signOut();
  });
  await page.waitForURL("**/login?next=%2Fprivate");
});

test("profile errors do not redirect a signed-in user to login", async ({ page }) => {
  await setup(page);
  await login(page);
  await page.unroute("**/rest/v1/**");
  await page.route("**/rest/v1/**", route => route.fulfill({ status: 503, json: { message: "Unavailable" } }));
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Unable to check your profile");
  expect(new URL(page.url()).pathname).toBe("/private");
});

test("account changes hide the previous user's page until the new profile is checked", async ({ page }) => {
  await setup(page);
  await login(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.unroute("**/rest/v1/**");
  await page.route("**/rest/v1/**", async route => {
    if (route.request().url().includes("profiles")) await gate;
    await route.fulfill({ json: { id: "other-user", display_name: "Other Player" } });
  });
  const marker = page.locator("main > *").first();
  await marker.evaluate(el => el.setAttribute("data-auth-marker", "old-user"));
  await page.evaluate(async () => {
    const path = "/src/lib/supabaseClient.ts";
    const { supa } = await import(/* @vite-ignore */ path);
    const { data } = await supa.auth.getSession();
    await supa.auth._notifyAllSubscribers("SIGNED_IN", { ...data.session, user: { ...data.session.user, id: "other-user" } });
  });
  await expect(page.locator('[data-auth-marker="old-user"]')).toHaveCount(0);
  release();
});

test("navigation refreshes header access after a league selection", async ({ page }) => {
  const count = await setup(page);
  await login(page);
  const before = count();
  await page.evaluate(() => {
    localStorage.setItem("active_league_id", "new-league");
    history.pushState({}, "", "/privacy");
    window.dispatchEvent(new PopStateEvent("popstate"));
  });
  await expect.poll(count).toBeGreaterThan(before);
});
