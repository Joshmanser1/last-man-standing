import { test, expect } from "@playwright/test";
import { loadEnv } from "vite";
import { ADVERTISING_CONSENT_KEY, ADVERTISING_CONSENT_VERSION } from "../src/lib/advertisingConsent";
const token = "a".repeat(64);
const demo = { prospect_name: "Demo Club", logo_url: "https://attacker.invalid/logo.png", primary_colour: null, secondary_colour: null, prize: "A trophy", expires_at: "2099-01-01T00:00:00Z" };
const warning = "Example prize only. This is a demonstration competition. No prize is being offered or awarded.";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(({ key, version }) => localStorage.setItem(key, JSON.stringify({ version, choice: "accepted", updatedAt: Date.now() })), { key: ADVERTISING_CONSENT_KEY, version: ADVERTISING_CONSENT_VERSION });
  await page.route("**/api/admin", route => {
    expect(route.request().postDataJSON().action).toBe("prospect-demo:view");
    return route.fulfill({ json: { demo } });
  });
  await page.route("https://**/*", route => route.abort());
});
for (const navigate of ["direct", "client"]) test(`${navigate} demo keeps token private and supports mobile journey`, async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const thirdParty: string[] = [];
  page.on("request", req => { if (!req.url().startsWith("http://localhost:5173")) thirdParty.push(req.url()); });
  if (navigate === "direct") await page.goto(`/demo#${token}`);
  else {
    await page.goto("/");
    await expect(page.locator("#fcc-umami")).toHaveCount(1);
    await page.evaluate(t => history.pushState({}, "", `/demo#${t}`), token);
    await page.waitForURL("**/demo");
  }
  await expect(page.getByText(warning)).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", "noindex, nofollow, noarchive");
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
  await expect(page.locator("#fcc-umami, #fcc-x-pixel")).toHaveCount(0);
  expect(page.url()).not.toContain(token);
  expect(thirdParty.some(url => url.includes(token) || url.includes("attacker.invalid"))).toBe(false);
  await expect(page.getByRole("img", { name: "Demo Club logo" })).toHaveCount(0);
  await page.getByRole("button", { name: "Try making a pick" }).click();
  await expect(page.getByText(warning)).toBeVisible();
  await page.getByRole("button", { name: "Arsenal", exact: true }).click();
  await page.getByRole("button", { name: "Confirm pick" }).click();
  await expect(page.getByText("You picked Arsenal.", { exact: false })).toBeVisible();
  await expect(page.getByText(warning)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(thirdParty.some(url => url.includes(token))).toBe(false);
});

test('broken approved logo falls back without following redirects', async ({ page }) => {
  const base = loadEnv('development', process.cwd(), 'VITE_').VITE_SUPABASE_URL;
  test.skip(!base || !base.startsWith('https://'), 'No HTTPS Supabase URL in local test environment');
  const logo = `${base}/storage/v1/object/public/managed-branding/managed-league-branding/abc/logo-abc.png`;
  let requested = false;
  let referrer = "";
  await page.route('**/api/admin', route => {
    expect(route.request().postDataJSON().action).toBe('prospect-demo:view');
    return route.fulfill({ json: { demo: { ...demo, logo_url: logo } } });
  });
  await page.route(logo, route => { requested = true; referrer = route.request().headers().referer || ''; return route.fulfill({ status: 302, headers: { location: 'https://attacker.invalid/redirect.png', 'access-control-allow-origin': '*' } }); });
  const external: string[] = [];
  page.on('request', request => external.push(request.url()));
  await page.goto(`/demo#${token}`);
  await expect(page.getByText(warning)).toBeVisible();
  await expect.poll(() => requested).toBe(true);
  expect(referrer).toBe('');
  await expect(page.getByRole('img', { name: 'Demo Club logo' })).toHaveCount(0);
  expect(external.some(url => url.includes('attacker.invalid'))).toBe(false);
});
