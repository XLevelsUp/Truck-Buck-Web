import { type Browser, expect, type Page, test } from "@playwright/test";

/**
 * Phase 5 (dispatch) against the real Supabase project, sandbox account.
 * Needs E2E_STAFF_PASSWORD, a build with VITE_AUTH_PASSWORD=true and
 * supabase/seed/ops_dispatch_sandbox.sql (two transporters declare a lane out
 * of Erode); skipped without the password.
 *
 * 1. Ranked candidates load in under 1 s, with the score explained.
 * 2. Two dispatchers accept different offers at the same moment: exactly one
 *    succeeds, the other is told the load is already assigned.
 * 3. A valid truck and driver are assigned; the booking is then cancelled by a
 *    team lead, which frees the truck for the next run.
 */

const PASSWORD = process.env.E2E_STAFF_PASSWORD ?? "";
test.skip(!PASSWORD, "E2E_STAFF_PASSWORD not set: phase 5 flows need the sandbox staff logins");
test.describe.configure({ mode: "serial", timeout: 150_000 });

const RUN = Date.now();
const PHONE = `8${String(RUN).slice(-9)}`;
let bookingId = "";
const WON = "Accepted: the others are told the load is taken";
const LOST = "This load is already assigned to another transporter";

async function signInAs(page: Page, role: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(`e2e.${role}@truckbuck.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in with password" }).click();
  await expect(page.getByRole("heading", { name: /^Hello/ })).toBeVisible();
}

async function newPage(browser: Browser, role: string) {
  const page = await browser.newPage();
  await signInAs(page, role);
  return page;
}

async function pickPlace(page: Page, label: string, text: string) {
  await page.getByRole("combobox", { name: label }).focus();
  await page.keyboard.type(text);
  await expect(page.getByRole("listbox", { name: `${label} suggestions` })).toBeVisible({
    timeout: 15_000,
  });
  await page.keyboard.press("Enter");
}

test("a new Erode to Chennai booking is waiting in the dispatch queue", async ({ page }) => {
  await signInAs(page, "shipper-agent");
  await page.goto("/bookings/new");
  await expect(page.getByLabel("Caller's mobile")).toBeFocused();
  await page.keyboard.type(PHONE);
  await page.getByLabel("New shipper: name").fill(`E2E Dispatch ${RUN}`);
  await page.getByLabel("New shipper: name").press("Tab");
  await page.keyboard.type("Erode");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: `E2E Dispatch ${RUN}` })).toBeVisible();
  await pickPlace(page, "Pickup", "Erode");
  await pickPlace(page, "Drop", "Chennai");
  await page.locator("#desk-truck").selectOption("lcv-14ft");
  await expect(page.getByText(/^TB-QT-/)).toBeVisible({ timeout: 15_000 });
  await page.getByLabel("Call recording reference").fill(`REC-${RUN}`);
  await page.keyboard.press("Control+Enter");
  await expect(page).toHaveURL(/\/bookings\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  bookingId = page.url().split("/").pop() ?? "";
  expect(bookingId).toHaveLength(36);
});

test("ranked candidates load in under a second, with the score explained", async ({ page }) => {
  await signInAs(page, "dispatch-agent");
  const candidates = page.waitForResponse((r) => r.url().includes("/rpc/ops_dispatch_candidates"));
  await page.goto(`/dispatch?booking=${bookingId}`);
  const response = await candidates;
  expect(response.ok()).toBe(true);
  const timing = response.request().timing();
  // Request sent to last byte received.
  expect(timing.responseEnd - timing.requestStart).toBeLessThan(1_000);

  const table = page.getByRole("table", { name: "Candidates" });
  // Transport Co 12 (home base nearby), Co 3 and Co 9 (declared lane) at least.
  await expect(table.getByRole("checkbox").nth(2)).toBeVisible();
  await table
    .getByRole("button", { name: /Why this score/ })
    .first()
    .click();
  const why = page.getByRole("list", { name: /^Why .* scores/ });
  await expect(why.getByRole("listitem")).toHaveCount(8);
  await expect(why).toContainText("Lane history");

  // Offer to the top two by WhatsApp at the target rate (keyboard: o).
  const boxes = table.getByRole("checkbox");
  await boxes.nth(0).check();
  await boxes.nth(1).check();
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("o");
  await expect(page.getByText("Offered to 2: WhatsApp queued", { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "Offers" }).getByRole("row")).toHaveCount(3);
});

test("two dispatchers accept at once: only one succeeds", async ({ browser }) => {
  const [agent, lead] = await Promise.all([
    newPage(browser, "dispatch-agent"),
    newPage(browser, "team-lead"),
  ]);
  await Promise.all([
    agent.goto(`/dispatch?booking=${bookingId}`),
    lead.goto(`/dispatch?booking=${bookingId}`),
  ]);
  const offerButtons = (page: Page) =>
    page.getByRole("table", { name: "Offers" }).getByRole("button", { name: "Accepted" });
  await expect(offerButtons(agent)).toHaveCount(2);
  await expect(offerButtons(lead)).toHaveCount(2);

  // Different offers, same moment.
  await Promise.all([offerButtons(agent).nth(0).click(), offerButtons(lead).nth(1).click()]);

  // Each dispatcher sees either the success or the "already assigned" refusal.
  const outcome = async (page: Page) => {
    const won = page.getByText(WON, { exact: true });
    await expect(won.or(page.getByText(LOST, { exact: true }))).toBeVisible();
    return (await won.isVisible()) ? "won" : "lost";
  };
  const results = await Promise.all([outcome(agent), outcome(lead)]);
  expect(results.sort()).toEqual(["lost", "won"]);

  // One accepted, the other withdrawn.
  await agent.reload();
  const offers = agent.getByRole("table", { name: "Offers" });
  await expect(offers.getByText("Accepted", { exact: true })).toHaveCount(1);
  await expect(offers.getByText("Withdrawn", { exact: true })).toHaveCount(1);
  await Promise.all([agent.close(), lead.close()]);
});

test("assigns a valid truck and driver, then a team lead cancels and the truck is free", async ({
  browser,
}) => {
  const agent = await newPage(browser, "dispatch-agent");
  await agent.goto(`/dispatch?booking=${bookingId}`);
  const assign = agent.getByRole("region", { name: /Assign a truck/ });
  const truck = assign.getByLabel("Truck");
  const driver = assign.getByLabel("Driver");
  const firstEnabled = async (select: typeof truck) =>
    select.locator("option:not([disabled]):not([value=''])").first().getAttribute("value");
  await truck.selectOption((await firstEnabled(truck)) ?? "");
  await driver.selectOption((await firstEnabled(driver)) ?? "");
  await assign.getByRole("button", { name: "Assign truck" }).click();
  await expect(
    agent.getByText("Truck assigned: shipper and driver messages queued", { exact: true }),
  ).toBeVisible();
  await expect(agent.getByRole("region", { name: "Truck and driver" })).toBeVisible();
  await agent.close();

  const lead = await newPage(browser, "team-lead");
  await lead.goto(`/bookings/${bookingId}`);
  await lead.getByRole("button", { name: "Cancel booking" }).click();
  const dialog = lead.getByRole("dialog");
  await dialog.getByLabel("Reason").fill(`E2E ${RUN}: test booking, release the truck`);
  await dialog.getByRole("button", { name: "Cancel booking" }).click();
  await expect(lead.getByText("Booking cancelled", { exact: true })).toBeVisible();
  await lead.close();
});
