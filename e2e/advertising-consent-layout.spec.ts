import { test, expect, type Page } from "@playwright/test";

const viewports = [
  { width: 390, height: 844 },
  { width: 375, height: 667 },
  { width: 320, height: 568 },
  { width: 667, height: 375 },
  { width: 320, height: 568, enlarged: true },
  { width: 667, height: 375, enlarged: true },
];

async function setup(page: Page, enlarged: boolean) {
  const trackers: string[] = [];
  // Never load a real vendor SDK or contact production APIs in these tests.
  await page.route("https://**/*", route => route.abort());
  await page.route("**/auth/v1/**", route => route.fulfill({ json: {} }));
  await page.route("**/rest/v1/**", route => route.fulfill({ json: [] }));
  await page.route("**/api/**", route => route.fulfill({ json: [] }));
  for (const url of ["https://static.ads-twitter.com/uwt.js", "https://cloud.umami.is/script.js"]) {
    await page.route(url, route => {
      trackers.push(url);
      return route.fulfill({ contentType: "application/javascript", body: "/* inert test SDK */" });
    });
  }
  if (enlarged) {
    await page.addInitScript(() => {
      document.addEventListener("DOMContentLoaded", () => {
        document.documentElement.style.fontSize = "200%";
      });
    });
  }
  await page.goto("/");
  await expect(page.locator("#fcc-advertising-settings")).toBeVisible();
  return trackers;
}

async function expectChoicesInViewport(page: Page) {
  for (const name of ["Accept analytics", /^Reject analytics/]) {
    const button = page.getByRole("button", { name });
    await expect(button).toBeInViewport({ ratio: 1 });
    await button.click({ trial: true });
  }
  await expect(page.getByRole("heading", { name: "Your analytics privacy" })).toBeInViewport({ ratio: 1 });
}

for (const browserName of ["chromium", "webkit"] as const) {
  test.describe(`${browserName} consent layout`, () => {
    for (const viewport of viewports) {
      for (const choice of ["Accept analytics", "Reject analytics"]) {
        test(`${viewport.width}x${viewport.height}${viewport.enlarged ? " 200% text" : ""}: ${choice}`, async ({ playwright, baseURL }) => {
          const browser = await playwright[browserName].launch();
          const context = await browser.newContext({ baseURL, viewport, isMobile: true, hasTouch: true });
          const page = await context.newPage();
          try {
            const trackers = await setup(page, !!viewport.enlarged);
            expect(await page.evaluate(() => scrollY)).toBe(0);
            await expectChoicesInViewport(page);
            expect(await page.evaluate(() => scrollY)).toBe(0);
            expect(trackers).toHaveLength(0);

            const copy = page.getByRole("region", { name: "Analytics privacy details" });
            const heading = page.getByRole("heading", { name: "Your analytics privacy" });
            const headingBefore = await heading.boundingBox();
            const acceptBefore = await page.getByRole("button", { name: "Accept analytics" }).boundingBox();
            const scroll = await copy.evaluate(element => {
              element.scrollTop = element.scrollHeight;
              return { top: element.scrollTop, overflow: element.scrollHeight > element.clientHeight };
            });
            if (viewport.enlarged) expect(scroll.overflow).toBe(true);
            if (scroll.overflow) expect(scroll.top).toBeGreaterThan(0);
            expect(await heading.boundingBox()).toEqual(headingBefore);
            expect(await page.getByRole("button", { name: "Accept analytics" }).boundingBox()).toEqual(acceptBefore);
            await expectChoicesInViewport(page);

            await page.getByRole("button", { name: choice, exact: true }).click();
            await expect(page.locator("#fcc-advertising-settings")).toHaveCount(0);
            await expect(page.locator(".fcc-advertising-panel-open")).toHaveCount(0);
            if (choice === "Reject analytics") {
              expect(trackers).toHaveLength(0);
              await expect(page.locator("#fcc-x-pixel, #fcc-umami")).toHaveCount(0);
            } else {
              await expect.poll(() => trackers.length).toBe(1);
              expect(trackers).toEqual(["https://cloud.umami.is/script.js"]);
            }

            await page.getByRole("button", { name: "Privacy settings", exact: true }).click();
            await expectChoicesInViewport(page);
            const beforeWithdrawal = trackers.length;
            await page.getByRole("button", { name: /^Reject analytics/ }).click();
            await expect(page.locator("#fcc-advertising-settings")).toHaveCount(0);
            await page.reload();
            await expect(page.getByRole("button", { name: "Privacy settings", exact: true })).toBeVisible();
            await expect(page.locator("#fcc-x-pixel, #fcc-umami")).toHaveCount(0);
            expect(trackers).toHaveLength(beforeWithdrawal);
            expect(await page.evaluate(() => !!window.fccXPixelInitialized || !!window.fccUmamiInitialized)).toBe(false);
          } finally {
            await browser.close();
          }
        });
      }
    }
  });
}
