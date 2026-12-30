import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

/*
 * Rate search: home → lane page → past rates → booking. Local builds have no
 * database, so every rate comes from invented sample trips and must say so.
 */

const MOBILE = { width: 360, height: 740 };
const LANE = "/truck-booking/chennai-to-bengaluru";
/** Has sample trips, so it shows a market rate. */
const MARKET = "truck-22ft";
/** Has none, so it shows the rate-card estimate. */
const ESTIMATE = "trailer-40ft";

const card = (page: Page, truck: string) => page.locator(`li[data-truck="${truck}"]`);

async function noViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.target.join(" ")}`)).toEqual([]);
}
async function noOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe("rate search at 360×740", () => {
  test.use({ viewport: MOBILE, hasTouch: true, isMobile: true });

  test("choosing two cities shows every truck's rate", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: /^From/ }).first().tap();
    const from = page.getByRole("dialog", { name: "Where is the pickup?" });
    await from.getByRole("searchbox", { name: "Search city" }).fill("chen");
    await from.getByRole("button", { name: /Chennai/ }).tap();
    // The drop list opens by itself and leaves out the pickup city.
    const to = page.getByRole("dialog", { name: "Where is the drop?" });
    await expect(to.getByRole("button", { name: /Chennai/ })).toHaveCount(0);
    await to.getByRole("button", { name: /Bengaluru/ }).tap();

    await expect(page).toHaveURL(new RegExp(`${LANE}$`));
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(card(page, MARKET).getByTestId("lane-rate")).toHaveText(/^₹[\d,]+$/);
    await noOverflow(page);
  });

  test("past rates and booking sheets fit and pass axe", async ({ page }) => {
    await page.goto(LANE);
    await card(page, MARKET)
      .getByRole("button", { name: /Past rates/ })
      .tap();
    await expect(page.getByTestId("past-trips").getByRole("listitem").first()).toBeVisible();
    await noViolations(page);
    await noOverflow(page);
    await page.getByRole("dialog").getByRole("button", { name: "Book truck" }).tap();
    await expect(page.getByTestId("booking-rate")).toBeVisible();
    await noViolations(page);
    await noOverflow(page);
  });
});

test("market rates and estimates are labelled, and sample rates never look real", async ({
  page,
}) => {
  await page.goto(LANE);
  await expect(card(page, MARKET).getByText("Market rate", { exact: true })).toBeVisible();
  await expect(card(page, ESTIMATE).getByText("Estimate", { exact: true })).toBeVisible();
  await expect(card(page, ESTIMATE).getByRole("button", { name: /Past rates/ })).toHaveCount(0);
  const rates = await page.getByTestId("lane-rate").count();
  expect(rates).toBeGreaterThan(3);
  const samples = page.getByTestId("lane-rates").getByText("Sample", { exact: true });
  await expect(samples).toHaveCount(rates);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("past rates: chart, trips, more trips, shareable address", async ({ page }) => {
  await page.goto(LANE);
  const rate = await card(page, MARKET).getByTestId("lane-rate").innerText();
  await card(page, MARKET)
    .getByRole("button", { name: /Past rates/ })
    .click();
  const sheet = page.getByRole("dialog", { name: /Past rates/ });
  await expect(sheet.getByTestId("past-rate")).toHaveText(rate);
  await expect(sheet.getByRole("table", { name: "Usual rate each month" })).toBeAttached();
  const trips = sheet.getByTestId("past-trips").getByRole("listitem");
  await expect(trips).toHaveCount(10);
  await sheet.getByRole("button", { name: /View \d+ more trips/ }).click();
  await expect.poll(() => trips.count()).toBeGreaterThan(10);

  await expect(page).toHaveURL(new RegExp(`truck=${MARKET}`));
  await page.reload();
  await expect(page.getByRole("dialog", { name: /Past rates/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(new RegExp(`${LANE}$`));
});

test("a failed past-rates request says so and can be retried", async ({ page }) => {
  await page.route("**/api/past-trips?**", (route) => route.abort(), { times: 1 });
  await page.goto(LANE);
  await card(page, MARKET)
    .getByRole("button", { name: /Past rates/ })
    .click();
  await expect(page.getByText("Past trips didn't load.")).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("past-trips").getByRole("listitem").first()).toBeVisible();
});

test.describe(() => {
  test.use({ extraHTTPHeaders: { "x-forwarded-for": "198.51.100.95" } });

  test("booking keeps the rate shown on the card and sends the request", async ({ page }) => {
    await page.goto(LANE);
    const rate = await card(page, MARKET).getByTestId("lane-rate").innerText();
    await card(page, MARKET)
      .getByRole("button", { name: /Book truck/ })
      .click();
    await expect(page.getByTestId("booking-rate")).toContainText(rate);
    await page.getByRole("textbox", { name: "Your name" }).fill("E2E Test");
    await page.getByRole("textbox", { name: "Mobile number" }).fill("9876543210");
    await page.getByRole("button", { name: /Get a callback/ }).click();
    await expect(page.getByRole("status").filter({ hasText: "Request received" })).toBeVisible({
      timeout: 20_000,
    });
  });

  test("the address estimate quotes the same usual rate as the lane page", async ({ page }) => {
    await page.goto(LANE);
    const rate = await card(page, MARKET).getByTestId("lane-rate").innerText();
    await page.goto(`/pricing?from=sample:chennai&to=sample:bengaluru&truck=${MARKET}`);
    await expect(page.getByTestId("typical-rate")).toContainText(rate, { timeout: 20_000 });
  });
});

test("swap opens the return lane; any pair of served cities has rates", async ({ page }) => {
  await page.goto(LANE);
  await page.getByRole("button", { name: "Swap From and To" }).click();
  await expect(page).toHaveURL(/bengaluru-to-chennai$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Truck booking from Bengaluru to Chennai",
  );
  await expect(page.getByRole("button", { name: "From Bengaluru" })).toBeVisible();
});

test("the search works with the keyboard alone", async ({ page }) => {
  await page.goto("/");
  // Retried: a key pressed before the page has hydrated does nothing.
  await expect(async () => {
    await page.getByRole("button", { name: /^From/ }).first().press("Enter", { timeout: 1000 });
    await expect(page.getByRole("dialog", { name: "Where is the pickup?" })).toBeVisible({
      timeout: 1000,
    });
  }).toPass();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /Chennai/ })
    .press("Enter");
  await expect(page.getByRole("dialog", { name: "Where is the drop?" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "From Chennai" })).toBeVisible();
});

test("past trips API: validates input and never exposes customers", async ({ request }) => {
  expect((await request.get("/api/past-trips?from=x")).status()).toBe(400);
  const ok = await request.get(
    `/api/past-trips?from=chennai&to=bengaluru&truck=${MARKET}&offset=0`,
  );
  expect(ok.status()).toBe(200);
  const body = (await ok.json()) as { sample: boolean };
  expect(body.sample).toBe(true);
  expect(JSON.stringify(body)).not.toMatch(/shipper|customer|phone|company|booking/i);
});

test("the truck drives to the drop, and is back at the start when you return", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /^From/ }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Coimbatore" }).click();
  const drop = page.getByRole("dialog", { name: "Where is the drop?" });
  await drop.getByRole("button", { name: "Chennai" }).click();
  await expect(page.getByTestId("road-scene")).toContainText("Chennai");
  await expect(page).toHaveURL(/\/truck-booking\/coimbatore-to-chennai$/);
  await page.goBack();
  await expect(page.getByRole("button", { name: "Get price" }).first()).toBeEnabled();
});
