import { test, expect } from "@playwright/test";

for (const width of [320, 390, 1280]) {
  test(`landing guide and layout at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.addInitScript(() => {
      localStorage.setItem("fcc_advertising_consent_v1", JSON.stringify({version:"fcc-advertising-v2",choice:"rejected",updatedAt:Date.now()}));
      document.addEventListener("DOMContentLoaded", () => {
        const style = document.createElement("style");
        style.textContent = ".fixed.bottom-3.right-3 { display: none !important; }";
        document.head.append(style);
      });
    });
    await page.route("https://**/*", route => route.abort());
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Host. Join. Survive." })).toBeVisible();
    const hero = page.locator(".fcc-landing-hero");
    await expect(hero.getByRole("link", { name: "Create a Free League" })).toHaveAttribute("href", "/login?next=%2Fprivate%2Fcreate");
    await expect(hero.getByRole("link", { name: "Join a League" })).toHaveAttribute("href", "/private");
    const guide = page.getByText("New here? How to Play", { exact: true });
    await expect(page.getByText(/A win keeps you in/)).toBeHidden();
    await guide.focus();
    await expect(guide).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByText(/A win keeps you in/)).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page.getByText(/A win keeps you in/)).toBeHidden();
    for (const name of ["Pick", "Survive", "Win"]) await expect(page.getByRole("heading", {name, exact:true})).toBeVisible();
    await expect(page.getByText(/use each team only once/)).toBeVisible();
    await expect(page.getByRole("heading", {name:"Your league, made easy."})).toBeVisible();
    await expect(page.getByRole("heading", {name:"Ready to get started?"})).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({path:`test-results/landing-${width}.png`, fullPage:true});
  });
}
