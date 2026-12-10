import { type Browser, expect, type Page, test } from "@playwright/test";

/**
 * Phase 6 (trip control tower) against a real Supabase project (staging),
 * sandbox account. Needs E2E_STAFF_PASSWORD, a build with
 * VITE_AUTH_PASSWORD=true and the dispatch sandbox seed; skipped without the
 * password. Set E2E_MARKETING_URL (a marketing build pointed at the same
 * project) to also open the shipper tracking page.
 *
 * 1. Book, offer, accept and assign (the Phase 5 path, shortened).
 * 2. A trip agent logs check-calls through each state, with location and ETA.
 * 3. A breakdown stops the trip; a team lead resolves it and the trip resumes.
 * 4. A tracking link is created (and opened on the marketing site when set).
 * 5. The POD is uploaded once unloaded; a team lead verifies it (maker-checker).
 * The finished booking stays in the sandbox as a delivered trip; its truck is
 * free again from the moment it was unloaded.
 */

const PASSWORD = process.env.E2E_STAFF_PASSWORD ?? "";
const MARKETING = process.env.E2E_MARKETING_URL ?? "";
test.skip(!PASSWORD, "E2E_STAFF_PASSWORD not set: phase 6 flows need the sandbox staff logins");
test.describe.configure({ mode: "serial", timeout: 150_000 });

const RUN = Date.now();
const PHONE = `7${String(RUN).slice(-9)}`;
let bookingId = "";
let trackingUrl = "";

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

/**
 * Frees the sandbox truck however the run ended: a team lead cancels the test
 * booking if it can still be cancelled (a delivered trip cannot, and has
 * already freed its truck). Without this, each run holds one of the few trucks
 * that serve Erode and later runs find no transporter.
 */
test.afterAll(async ({ browser }) => {
  if (!bookingId) return;
  const lead = await newPage(browser, "team-lead");
  try {
    await lead.goto(`/bookings/${bookingId}`);
    const cancel = lead.getByRole("button", { name: "Cancel booking" });
    await expect(lead.getByRole("heading", { level: 1 })).toBeVisible({ timeout: 20_000 });
    const canCancel = await cancel
      .waitFor({ state: "visible", timeout: 10_000 })
      .then(() => true)
      .catch(() => false);
    if (!canCancel) return;
    await cancel.click();
    const dialog = lead.getByRole("dialog");
    await dialog.getByLabel("Reason").fill(`E2E ${RUN}: test booking, release the truck`);
    await dialog.getByRole("button", { name: "Cancel booking" }).click();
    await expect(lead.getByText("Booking cancelled", { exact: true })).toBeVisible();
  } finally {
    await lead.close();
  }
});

async function pickPlace(page: Page, label: string, text: string) {
  await page.getByRole("combobox", { name: label }).focus();
  await page.keyboard.type(text);
  await expect(page.getByRole("listbox", { name: `${label} suggestions` })).toBeVisible({
    timeout: 15_000,
  });
  await page.keyboard.press("Enter");
}

/** Opens the check-call form with `c`, moves the trip and saves. */
async function logMove(page: Page, to: string, label: string, extra?: () => Promise<void>) {
  await page.locator("body").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("c");
  const dialog = page.getByRole("dialog", { name: /^Check-call:/ });
  await dialog.getByLabel("Outcome").selectOption("reached");
  await dialog.getByLabel("Move the trip to").selectOption(to);
  if (extra) await extra();
  await dialog.getByRole("button", { name: "Save" }).click();
  // The timeline is the record; the toast only shows once the refetch is back.
  await expect(page.getByRole("dialog", { name: /^Check-call:/ })).toBeHidden({ timeout: 15_000 });
  await expect(page.getByRole("region", { name: "Timeline", exact: true })).toContainText(
    `Moved to ${label}`,
    { timeout: 15_000 },
  );
}

test("a booking is offered, accepted and assigned a truck", async ({ browser }) => {
  const desk = await newPage(browser, "shipper-agent");
  await desk.goto("/bookings/new");
  await expect(desk.getByLabel("Caller's mobile")).toBeFocused();
  await desk.keyboard.type(PHONE);
  await desk.getByLabel("New shipper: name").fill(`E2E Trips ${RUN}`);
  await desk.getByLabel("New shipper: name").press("Tab");
  await desk.keyboard.type("Erode");
  await desk.keyboard.press("Tab");
  await desk.keyboard.press("Enter");
  await expect(desk.getByRole("link", { name: `E2E Trips ${RUN}` })).toBeVisible();
  await pickPlace(desk, "Pickup", "Erode");
  await pickPlace(desk, "Drop", "Chennai");
  await desk.locator("#desk-truck").selectOption("lcv-14ft");
  await expect(desk.getByText(/^TB-QT-/)).toBeVisible({ timeout: 15_000 });
  await desk.getByLabel("Call recording reference").fill(`REC-${RUN}`);
  await desk.keyboard.press("Control+Enter");
  await expect(desk).toHaveURL(/\/bookings\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  bookingId = desk.url().split("/").pop() ?? "";
  expect(bookingId).toHaveLength(36);
  await desk.close();

  const dispatch = await newPage(browser, "dispatch-agent");
  await dispatch.goto(`/dispatch?booking=${bookingId}`);
  const table = dispatch.getByRole("table", { name: "Candidates" });
  await table.getByRole("checkbox").first().check();
  await dispatch.locator("body").click({ position: { x: 5, y: 5 } });
  await dispatch.keyboard.press("o");
  await expect(dispatch.getByText(/^Offered to 1/)).toBeVisible();
  await dispatch
    .getByRole("table", { name: "Offers" })
    .getByRole("button", { name: "Accepted" })
    .click();
  await expect(
    dispatch.getByText("Accepted: the others are told the load is taken", { exact: true }),
  ).toBeVisible();
  const assign = dispatch.getByRole("region", { name: /Assign a truck/ });
  const firstEnabled = async (label: string) =>
    assign
      .getByLabel(label)
      .locator("option:not([disabled]):not([value=''])")
      .first()
      .getAttribute("value");
  await assign.getByLabel("Truck").selectOption((await firstEnabled("Truck")) ?? "");
  await assign.getByLabel("Driver").selectOption((await firstEnabled("Driver")) ?? "");
  await assign.getByRole("button", { name: "Assign truck" }).click();
  await expect(
    dispatch.getByText("Truck assigned: shipper and driver messages queued", { exact: true }),
  ).toBeVisible();
  await dispatch.close();
});

test("the trip agent logs check-calls through pickup, loading and transit", async ({ page }) => {
  await signInAs(page, "trip-agent");
  await page.goto(`/trips?booking=${bookingId}`);
  const trip = page.getByRole("region", { name: "Trip", exact: true });
  await expect(trip).toContainText("Erode");
  await trip.getByRole("button", { name: "Take it" }).click();
  await expect(page.getByText("The trip is yours", { exact: true })).toBeVisible();

  await logMove(page, "reached_pickup", "Reached pickup", async () => {
    await page.getByRole("dialog").getByLabel("Location").fill("SIPCOT gate 2, Perundurai");
  });
  await logMove(page, "loaded", "Loaded");
  await logMove(page, "in_transit", "In transit", async () => {
    await page.getByRole("dialog").getByLabel("New ETA (IST)").fill("2030-01-01T18:30");
  });
  await expect(trip).toContainText(/01 Jan/);
  const timeline = page.getByRole("region", { name: "Timeline", exact: true });
  await expect(timeline).toContainText("Moved to In transit");
  await expect(timeline).toContainText("SIPCOT gate 2");
});

test("a breakdown stops the trip until a team lead resolves it", async ({ browser }) => {
  const agent = await newPage(browser, "trip-agent");
  await agent.goto(`/trips?booking=${bookingId}`);
  await expect(agent.getByRole("region", { name: "Trip", exact: true })).toBeVisible();
  await agent.locator("body").click({ position: { x: 5, y: 5 } });
  await agent.keyboard.press("e");
  const dialog = agent.getByRole("dialog", { name: /Raise an exception/ });
  await dialog.getByLabel("What went wrong").selectOption("breakdown");
  await dialog.getByLabel("What happened").fill(`E2E ${RUN}: clutch plate gone near Bhavani`);
  await dialog.getByRole("button", { name: "Raise" }).click();
  await expect(agent.getByText("Breakdown: trip stopped", { exact: true })).toBeVisible();
  const exceptions = agent.getByRole("region", { name: /Exceptions/ });
  await expect(exceptions).toContainText("A team lead resolves this and resumes the trip.");
  // The tick is server-confirmed: the box shows checked once the save returns.
  const firstItem = exceptions.getByRole("checkbox").first();
  await firstItem.click();
  await expect(agent.getByText("Checklist saved", { exact: true })).toBeVisible();
  await expect(firstItem).toBeChecked();
  await agent.close();

  const lead = await newPage(browser, "team-lead");
  await lead.goto(`/trips?booking=${bookingId}`);
  const panel = lead.getByRole("region", { name: /Exceptions/ });
  await panel.getByRole("button", { name: "Resolve and resume the trip" }).click();
  const resolve = lead.getByRole("dialog");
  await resolve
    .getByRole("textbox", { name: /^Reason/ })
    .fill("Mechanic fixed the clutch, trip continues");
  await resolve.getByRole("button", { name: "Resolve" }).click();
  await expect(lead.getByText("Exception resolved", { exact: true })).toBeVisible();
  await expect(lead.getByRole("region", { name: "Trip", exact: true })).toContainText("In transit");
  await lead.close();
});

test("a tracking link shows the shipper the trip without contact details", async ({ page }) => {
  await signInAs(page, "trip-agent");
  await page.goto(`/trips?booking=${bookingId}`);
  await page
    .getByRole("region", { name: "Tracking link" })
    .getByRole("button", { name: "New link" })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Create link" }).click();
  const link = dialog.getByLabel("Link");
  await expect(link).toHaveValue(/\/track\/[A-Za-z0-9_-]{20,}$/);
  trackingUrl = await link.inputValue();
  await dialog.getByRole("button", { name: "Done" }).click();

  test.skip(!MARKETING, "E2E_MARKETING_URL not set: tracking page not opened");
  const path = new URL(trackingUrl).pathname;
  await page.goto(`${MARKETING}${path}`);
  await expect(page.getByRole("heading", { name: "Your truck" })).toBeVisible();
  await expect(page.getByText("On the way", { exact: true })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("+91");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("the POD is taken once unloaded and verified by someone else", async ({ browser }) => {
  const agent = await newPage(browser, "trip-agent");
  await agent.goto(`/trips?booking=${bookingId}`);
  await expect(agent.getByRole("region", { name: "Trip", exact: true })).toBeVisible();
  await logMove(agent, "reached_drop", "Reached drop");
  await logMove(agent, "unloaded", "Unloaded");

  await agent.locator("body").click({ position: { x: 5, y: 5 } });
  await agent.keyboard.press("p");
  const dialog = agent.getByRole("dialog", { name: /^POD:/ });
  // A 1×1 PNG stands in for the photo of the signed delivery note.
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
    "base64",
  );
  await dialog
    .getByLabel("POD files")
    .setInputFiles({ name: `pod-${RUN}.png`, mimeType: "image/png", buffer: png });
  await dialog.getByLabel("Received by").fill(`Store keeper ${RUN}`);
  await dialog.getByLabel("Packages received").fill("1");
  await dialog.getByRole("button", { name: "Submit POD" }).click();
  await expect(
    agent.getByText("POD submitted: waiting for a team lead to verify", { exact: true }),
  ).toBeVisible({ timeout: 20_000 });
  await agent.close();

  const lead = await newPage(browser, "team-lead");
  await lead.goto("/bookings/approvals");
  const table = lead.getByRole("table", { name: "PODs to verify" });
  const row = table
    .getByRole("row")
    .filter({ hasText: `Store keeper ${RUN}` })
    .first();
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "Verify" }).click();
  await expect(
    lead.getByText("POD verified: delivery message queued", { exact: true }),
  ).toBeVisible();
  await lead.goto(`/bookings/${bookingId}`);
  await expect(lead.getByRole("region", { name: "Trip", exact: true })).toContainText("verified");
  await lead.close();
});
