import { test, expect } from "@playwright/test";
import { loadEnv } from "vite";
import { readFileSync } from "node:fs";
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
  const realPickRequests: string[] = [];
  page.on("request", req => { if (!req.url().startsWith("http://localhost:5173")) thirdParty.push(req.url()); });
  page.on("request", req => { if (req.url().includes("/api/submit-pick")) realPickRequests.push(req.url()); });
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
  await expect(page.getByText("Sample competition details")).toBeVisible();
  await expect(page.getByText("Saturday, 11:00 am")).toBeVisible();
  expect(page.url()).not.toContain(token);
  expect(thirdParty.some(url => url.includes(token) || url.includes("attacker.invalid"))).toBe(false);
  await expect(page.getByRole("img", { name: "Demo Club logo" })).toHaveCount(0);
  await page.getByRole("button", { name: "Try making a pick" }).click();
  await expect(page.getByText(warning)).toBeVisible();
  const arsenal = page.getByTestId("team-select-btn").filter({ has: page.getByText("Arsenal", { exact: true }) });
  await expect(arsenal).toContainText("Brighton");
  await expect(page.getByRole("button", { name: "Select a team to continue" })).toBeDisabled();
  await arsenal.click();
  await expect(arsenal).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Confirm pick: Arsenal" }).click();
  await expect(page.getByText("You picked Arsenal.", { exact: false })).toBeVisible();
  await expect(page.locator(".pick-success-confetti")).toBeVisible();
  await expect(page.getByRole("link", { name: "Contact FCC" })).toHaveAttribute("href", /mailto:josh@fantasycommandcentre\.co\.uk/);
  await expect(page.getByText(warning)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(realPickRequests).toHaveLength(0);
  expect(thirdParty.some(url => url.includes(token))).toBe(false);
});

test("narrow mobile fixture rows remain usable", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(`/demo#${token}`);
  await page.getByRole("button", { name: "Try making a pick" }).click();
  const palace = page.getByTestId("team-select-btn").filter({ has: page.getByText("Crystal Palace", { exact: true }) });
  await palace.click();
  await expect(palace).toHaveAttribute("aria-pressed", "true");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole("button", { name: "Confirm pick: Crystal Palace" }).click();
  await expect(page.getByText(warning)).toBeVisible();
  await expect(page.getByText("You picked Crystal Palace.")).toBeVisible();
});

test("demo crests use the existing badge host without leaking the link and fall back on failure", async ({ page }) => {
  const badgeRequests: { url: string; referer: string }[] = [];
  const image = '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><path d="M0 0h1v1H0z"/></svg>';
  const config = JSON.parse(readFileSync(new URL("../vercel.json", import.meta.url), "utf8"));
  const csp = config.headers.find((entry: { source: string }) => entry.source === "/demo/:path*").headers.find((header: { key: string }) => header.key === "Content-Security-Policy").value;
  await page.route("**/demo", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": csp, "referrer-policy": "no-referrer" } });
  });
  await page.route("https://resources.premierleague.com/premierleague/badges/50/*.png", route => {
    badgeRequests.push({ url: route.request().url(), referer: route.request().headers().referer || "" });
    if (route.request().url().endsWith("/t11.png")) return route.abort();
    return route.fulfill({ status: 200, contentType: "image/svg+xml", body: image });
  });
  await page.goto(`/demo#${token}`);
  await page.getByRole("button", { name: "Try making a pick" }).click();
  const arsenal = page.getByTestId("team-select-btn").filter({ has: page.getByText("Arsenal", { exact: true }) });
  const arsenalBadge = arsenal.locator("img");
  await expect(arsenalBadge).toHaveAttribute("src", "https://resources.premierleague.com/premierleague/badges/50/t3.png");
  await expect(arsenalBadge).toHaveAttribute("referrerpolicy", "no-referrer");
  await expect.poll(() => arsenalBadge.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  const everton = page.getByTestId("team-select-btn").filter({ has: page.getByText("Everton", { exact: true }) });
  await expect(everton.locator("img")).toHaveCount(0);
  await expect(everton.getByText("EVE", { exact: true })).toBeVisible();
  await arsenal.click();
  await page.getByRole("button", { name: "Confirm pick: Arsenal" }).click();
  await expect(page.locator(".pick-success-team img")).toHaveAttribute("src", "https://resources.premierleague.com/premierleague/badges/50/t3.png");
  await expect(page.locator(".pick-success-team img")).toHaveAttribute("referrerpolicy", "no-referrer");
  await page.getByRole("button", { name: "Try another pick" }).click();
  await everton.click();
  await page.getByRole("button", { name: "Confirm pick: Everton" }).click();
  await expect(page.locator(".pick-success-team img")).toHaveCount(0);
  await expect(page.locator(".pick-success-team").getByText("EVE", { exact: true })).toBeVisible();
  expect(badgeRequests.length).toBeGreaterThan(0);
  expect(badgeRequests.every(request => !request.referer && !request.url.includes(token))).toBe(true);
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
