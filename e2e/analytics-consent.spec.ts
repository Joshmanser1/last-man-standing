import { test, expect } from "@playwright/test";
import { ADVERTISING_CONSENT_KEY as KEY, ADVERTISING_CONSENT_VERSION as VERSION, CONSENT_LIFETIME_MS } from "../src/lib/advertisingConsent";

for (const choice of [null, "rejected", "accepted"] as const) {
  test(`analytics consent ${choice ?? "unset"} gates trackers and persists`, async ({ page }) => {
    let umamiLoads = 0;
    let xLoads = 0;
    await page.route("https://**/*", route => route.abort());
    await page.route("**/auth/v1/**", route => route.fulfill({ json: {} }));
    await page.route("**/rest/v1/**", route => route.fulfill({ json: [] }));
    await page.route("**/api/**", route => route.fulfill({ json: [] }));
    await page.route("https://static.ads-twitter.com/**", route => { xLoads++; return route.abort(); });
    await page.route("https://cloud.umami.is/script.js", route => {
      umamiLoads++;
      return route.fulfill({ contentType: "application/javascript", body: "window.umami={track:()=>{window.testSends=(window.testSends||0)+(window.fccUmamiBeforeSend('event',{url:location.href})?1:0)}}" });
    });
    if (choice) await page.addInitScript(({ key, version, choice }) => {
      if (!sessionStorage.getItem("seeded")) { localStorage.setItem(key, JSON.stringify({ version, choice, updatedAt: Date.now() })); sessionStorage.setItem("seeded", "1"); }
    }, { key: KEY, version: VERSION, choice });
    await page.goto("/login");
    if (choice === "accepted") {
      await expect.poll(() => umamiLoads).toBe(1);
      await page.getByPlaceholder("you@email.com").fill("unsaved@example.test");
      await page.getByRole("button", { name: "Privacy settings", exact: true }).click();
      await page.getByRole("button", { name: "Reject analytics", exact: true }).click();
      await expect(page.getByPlaceholder("you@email.com")).toHaveValue("unsaved@example.test");
      expect(await page.evaluate(() => (window as any).fccUmamiBeforeSend("event", { url: "/" }))).toBe(false);
    } else {
      expect(umamiLoads).toBe(0);
      if (!choice) await page.getByRole("button", { name: "Reject analytics", exact: true }).click();
    }
    await page.reload();
    await expect(page.getByRole("button", { name: "Privacy settings", exact: true })).toBeVisible();
    expect(umamiLoads).toBe(choice === "accepted" ? 1 : 0);
    expect(xLoads).toBe(0);
    expect(await page.evaluate(() => typeof window.twq)).toBe("undefined");
    expect(await page.evaluate(() => [localStorage.getItem("fcc_attribution_first_touch_v1"), sessionStorage.getItem("fcc_invite_attribution_v1")])).toEqual([null, null]);
  });
}

test("acceptance is explicit and can be changed without reloading", async ({ page }) => {
  let loads = 0;
  await page.route("https://**/*", route => route.abort());
  await page.route("**/auth/v1/**", route => route.fulfill({ json: {} }));
  await page.route("**/rest/v1/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  await page.route("https://cloud.umami.is/script.js", route => { loads++; return route.fulfill({ contentType: "application/javascript", body: "window.umami={track:()=>{}}" }); });
  await page.goto("/login");
  expect(loads).toBe(0);
  await page.getByRole("button", { name: "Accept analytics" }).click();
  await expect.poll(() => loads).toBe(1);
  await page.getByRole("button", { name: "Privacy settings", exact: true }).click();
  await page.getByRole("button", { name: "Reject analytics" }).click();
  expect(await page.evaluate(() => (window as any).fccUmamiBeforeSend("event", { url: "/" }))).toBe(false);
  await page.getByRole("button", { name: "Privacy settings", exact: true }).click();
  await page.getByRole("button", { name: "Accept analytics" }).click();
  expect(await page.evaluate(() => (window as any).fccUmamiBeforeSend("event", { url: "/" }))).toBeTruthy();
  expect(loads).toBe(1);
});

for (const [label, value] of [
  ["expired", { version: VERSION, choice: "accepted", updatedAt: Date.now() - CONSENT_LIFETIME_MS - 1000 }],
  ["unknown version", { version: "old", choice: "accepted", updatedAt: Date.now() }],
] as const) {
  test(`${label} consent does not start analytics`, async ({ page }) => {
    let loads = 0;
    await page.route("https://**/*", route => route.abort());
    await page.route("https://cloud.umami.is/script.js", route => { loads++; return route.abort(); });
    await page.addInitScript(({ key, value }) => localStorage.setItem(key, JSON.stringify(value)), { key: KEY, value });
    await page.goto("/login");
    await expect(page.getByRole("button", { name: "Accept analytics" })).toBeVisible();
    expect(loads).toBe(0);
  });
}

test("failed consent storage cannot enable analytics", async ({ page }) => {
  let loads = 0;
  await page.route("https://**/*", route => route.abort());
  await page.route("https://cloud.umami.is/script.js", route => { loads++; return route.abort(); });
  await page.goto("/login");
  await page.evaluate(key => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) { if (name === key) throw new Error("blocked"); original.call(this, name, value); };
  }, KEY);
  await page.getByRole("button", { name: "Accept analytics" }).click();
  await expect(page.getByRole("alert")).toContainText("could not save");
  expect(loads).toBe(0);
});

test("another tab's withdrawal blocks sends without reloading", async ({ page, context }) => {
  await context.route("https://**/*", route => route.abort());
  await context.route("https://cloud.umami.is/script.js", route => route.fulfill({ contentType: "application/javascript", body: "window.umami={track:()=>{}}" }));
  await page.goto("/login");
  await page.getByRole("button", { name: "Accept analytics" }).click();
  await expect.poll(() => page.evaluate(() => typeof (window as any).fccUmamiBeforeSend)).toBe("function");
  await page.getByPlaceholder("you@email.com").fill("keep@example.test");
  const other = await context.newPage();
  await other.goto("/login");
  await other.getByRole("button", { name: "Privacy settings", exact: true }).click();
  await other.getByRole("button", { name: "Reject analytics" }).click();
  await expect.poll(() => page.evaluate(() => (window as any).fccUmamiBeforeSend("event", { url: "/" }))).toBe(false);
  await expect(page.getByPlaceholder("you@email.com")).toHaveValue("keep@example.test");
});
