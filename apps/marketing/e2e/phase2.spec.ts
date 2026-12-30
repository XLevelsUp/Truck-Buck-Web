import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/*
 * FR8 parity phase 2: the public site in FR8's structure. Book truck / Find
 * load tabs, the moved Find Load page, the new pages, rate cards on popular
 * routes, the trip paper explainers and the WhatsApp chooser.
 */

const DESKTOP = { width: 1280, height: 900 };
const MOBILE = { width: 360, height: 740 };

const NEW_PAGES = [
  ["/freight-calculator", "Truck freight calculator"],
  ["/online-truck-booking", "Book a truck online"],
  ["/container-trucks", "Container trucks"],
  ["/account-deletion", "Delete your account"],
] as const;

for (const [path, heading] of NEW_PAGES) {
  test(`${path}: heading, canonical and no accessibility violations`, async ({ page }) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      new RegExp(`${path}$`),
    );
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}

test("old /transporters links redirect to /find-load, also translated ones", async ({ page }) => {
  for (const [from, to] of [
    ["/transporters", "/find-load"],
    ["/hi/transporters", "/hi/find-load"],
    ["/trucks/lcv-14ft", "/trucks"],
  ]) {
    const response = await page.request.get(from!, { maxRedirects: 0 });
    expect(response.status(), from).toBe(308);
    expect(response.headers().location, from).toMatch(new RegExp(`${to}$`));
  }
});

test("Book truck / Find load tabs mark the current side", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/");
  const tabs = page.getByRole("navigation", { name: "I want to" });
  await expect(tabs.getByRole("link", { name: "Book truck" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  await tabs.getByRole("link", { name: "Find load" }).click();
  await expect(page).toHaveURL(/\/find-load$/);
  await expect(
    page.getByRole("navigation", { name: "I want to" }).getByRole("link", { name: "Find load" }),
  ).toHaveAttribute("aria-current", "true");
});

test("home: popular route rates link to lane pages, in FR8's order", async ({ page }) => {
  await page.goto("/");
  const rates = page.locator("section", {
    has: page.getByRole("heading", { name: "Truck rates on popular routes" }),
  });
  await expect(rates).toBeVisible();
  const first = rates.locator('a[href^="/truck-booking/"]').first();
  await expect(first).toBeVisible();
  // Rates come straight after the search, before the truck sizes and the FAQ.
  const order = await page.evaluate(() =>
    [...document.querySelectorAll("main h2")].map((h) => h.textContent ?? ""),
  );
  const at = (text: string) => order.findIndex((h) => h.includes(text));
  expect(at("Truck rates on popular routes")).toBeGreaterThanOrEqual(0);
  expect(at("Truck rates on popular routes")).toBeLessThan(at("Trip papers, explained"));
  await first.click();
  await expect(page).toHaveURL(/\/truck-booking\/[a-z-]+-to-[a-z-]+$/);
});

test("home: the rate board switches route by click and by arrow keys", async ({ page }) => {
  await page.goto("/");
  const board = page.locator("section", { has: page.locator("#lane-rates-title") });
  const tabs = board.getByRole("tab");
  await expect(tabs).toHaveCount(6);
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await expect(board.getByText("Sample rates")).toBeVisible();

  // One route's rates at a time, five trucks each; the rest are on the route's page.
  await expect(board.getByRole("tabpanel")).toHaveCount(1);
  await expect(board.getByRole("tabpanel").locator("tbody tr")).toHaveCount(5);

  await tabs.nth(1).click();
  const name = await tabs.nth(1).locator("span").first().innerText();
  await expect(board.getByRole("tabpanel").getByRole("heading")).toHaveText(name);

  await page.keyboard.press("ArrowDown");
  await expect(tabs.nth(2)).toBeFocused();
  await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Home");
  await expect(tabs.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(tabs.last()).toBeFocused();
});

test("home and rate board fit the smallest phone in every language", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  for (const path of ["/", "/hi", "/ta", "/kn", "/te", "/ta/find-load"]) {
    await page.goto(path);
    // The board clips what spills over, so compare the table with its panel.
    const spill = await page
      .locator('[role="tabpanel"]:not([hidden]):has(table)')
      .evaluateAll((panels) =>
        Math.max(...panels.map((panel) => panel.scrollWidth - panel.clientWidth)),
      );
    expect(spill, path).toBeLessThanOrEqual(0);
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(sideways, path).toBeLessThanOrEqual(0);
  }
});

test("home: the truck picker shows each truck at its own length on one ruler", async ({ page }) => {
  await page.goto("/");
  const picker = page.locator("section", { has: page.locator("#trucks-title") });
  const tabs = picker.getByRole("tab");
  const panel = picker.getByRole("tabpanel");
  await expect(tabs).toHaveCount(11);
  await expect(panel).toHaveCount(1);

  // The orange bar over the ruler grows with the load length.
  const bar = async () => (await panel.locator("span.bg-accent").boundingBox())!.width;
  await picker.getByRole("tab", { name: "Truck 20 ft" }).click();
  await expect(panel.getByRole("heading")).toContainText("Truck 20 ft");
  await expect(panel).toContainText("7 tonnes");
  await expect(panel.locator('[data-truck-side="mcv-20ft"]')).toBeVisible();
  const short = await bar();
  await picker.getByRole("tab", { name: "Trailer 40 ft" }).click();
  expect((await bar()) / short).toBeCloseTo(2, 1);

  await panel.getByRole("link", { name: /See details/ }).click();
  await expect(page).toHaveURL(/\/trucks\/trailer-40ft$/);
});

test("home: choosing a city lights its routes, in the list, the picker and on the map", async ({
  page,
}) => {
  await page.goto("/");
  const where = page.locator("section", { has: page.locator("#coverage-title") });
  const chosen = where.getByRole("button", { name: /^Choose a city/ });
  await where.getByRole("button", { name: "Chennai", exact: true }).click();
  await expect(chosen).toContainText("Chennai");
  await expect(where.getByRole("link", { name: "Truck booking in Chennai" })).toHaveAttribute(
    "href",
    "/truck-booking/chennai",
  );
  const lit = where.getByTestId("coverage-map").locator("line.stroke-accent");
  await expect(lit).not.toHaveCount(0);

  await chosen.click();
  await page.getByRole("dialog").getByRole("button", { name: /Kochi/ }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(chosen).toContainText("Kochi");
  await where.getByRole("link", { name: "Truck booking in Kochi" }).click();
  await expect(page).toHaveURL(/\/truck-booking\/kochi$/);
});

test("home: ends with six questions and a second search that works", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#faq details")).toHaveCount(6);
  const end = page.locator("section", { has: page.locator("#final-title") });
  await end.getByRole("button", { name: /^From/ }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Coimbatore/ })
    .click();
  await page.getByRole("dialog").getByRole("button", { name: /Kochi/ }).click();
  await expect(page).toHaveURL(/\/truck-booking\/coimbatore-to-kochi$/);
});

test("home: trip paper explainer opens, traps focus and closes on Escape", async ({ page }) => {
  await page.goto("/");
  const open = page.getByRole("button", { name: /What is it\?.*Lorry receipt/ });
  await open.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("not legal or tax advice");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
});

test("lane page: rate questions answered from the lane's own figures", async ({ page }) => {
  await page.goto("/truck-booking/coimbatore-to-kochi");
  const faq = page.locator("#rate-faq");
  await expect(faq).toBeVisible();
  await expect(faq.getByText(/What is the truck rate from Coimbatore to Kochi/)).toBeVisible();
});

test("city page: each route shows its lowest rate", async ({ page }) => {
  await page.goto("/truck-booking/coimbatore");
  await expect(
    page.locator('main a[href^="/truck-booking/coimbatore-to-"]', { hasText: /from ₹/ }).first(),
  ).toBeVisible();
});

test("find load: owner freight before GST on popular routes", async ({ page }) => {
  await page.goto("/find-load");
  await expect(page.locator("#owner-lanes-title")).toBeVisible();
  await expect(page.locator('main a[href^="/truck-booking/"]').first()).toBeVisible();
  // Owners see every truck: there is no owner page per route to link to.
  const board = page.locator("section", { has: page.locator("#owner-lanes-title") });
  expect(await board.getByRole("tabpanel").locator("tbody tr").count()).toBeGreaterThan(5);
});

test("account deletion: the request form starts on Delete my data", async ({ page }) => {
  await page.goto("/account-deletion");
  await expect(page.locator("#request")).toBeVisible();
  await expect(
    page.locator("#request").getByRole("radio", { name: "Delete my data" }),
  ).toBeChecked();
});

test("blog stays hidden until an article is published", async ({ page }) => {
  const index = await page.request.get("/blog");
  expect(index.status()).toBe(404);
  const footer = page.locator("footer");
  await page.goto("/");
  await expect(footer.getByRole("link", { name: "Blog" })).toHaveCount(0);
});

test("footer and menu link every new page", async ({ page }) => {
  await page.goto("/");
  for (const href of [
    "/freight-calculator",
    "/online-truck-booking",
    "/container-trucks",
    "/account-deletion",
    "/find-load",
  ]) {
    await expect(page.locator(`footer a[href="${href}"]`), href).toHaveCount(1);
  }
  await page.setViewportSize(MOBILE);
  await page.getByRole("button", { name: /menu/i }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("link", { name: "Freight calculator" })).toBeVisible();
  await expect(drawer.getByRole("link", { name: "Contact" })).toBeVisible();
});

test("WhatsApp chooser: book or load, each with its own message", async ({ page }) => {
  await page.setViewportSize(MOBILE);
  await page.goto("/");
  const toggle = page.locator("[aria-controls][aria-expanded]", { hasText: "WhatsApp" }).first();
  test.skip((await toggle.count()) === 0, "NEXT_PUBLIC_WHATSAPP_NUMBER not set in this build");
  // The bar hides while the fare search is on screen: scroll past it first.
  await page.mouse.wheel(0, 2500);
  await expect(toggle).toBeInViewport();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const book = page.getByRole("link", { name: /Book a truck/ }).last();
  const load = page.getByRole("link", { name: /Find a load/ }).last();
  await expect(book).toHaveAttribute("href", /^https:\/\/wa\.me\//);
  await expect(load).toHaveAttribute("href", /^https:\/\/wa\.me\//);
  expect(await book.getAttribute("href")).not.toBe(await load.getAttribute("href"));
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});
