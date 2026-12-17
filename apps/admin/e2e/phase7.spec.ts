import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";

/**
 * Phase 7 F1 (outbox and sending) against a real Supabase project (staging),
 * sandbox account, with the comms-send Edge Function on the mock provider.
 * Needs E2E_STAFF_PASSWORD and a build with VITE_AUTH_PASSWORD=true; skipped
 * without the password.
 *
 * 1. Book, offer, accept and assign (the Phase 5 path, shortened). This queues
 *    a load offer (sandbox transporters have agreed to WhatsApp), a truck
 *    confirmation to the new shipper (no WhatsApp consent: by SMS) and a driver
 *    confirmation.
 * 2. The booking's Messages panel shows them with masked numbers. The load
 *    offer is sent (Send now, or cron if it got there first).
 * 3. The truck confirmation goes by SMS (F6). An ops manager reads the rules.
 * 4. QA reads the messages but has no buttons.
 * Afterwards a team lead cancels the booking, which frees the truck.
 */

const PASSWORD = process.env.E2E_STAFF_PASSWORD ?? "";
test.skip(!PASSWORD, "E2E_STAFF_PASSWORD not set: phase 7 flows need the sandbox staff logins");
test.describe.configure({ mode: "serial", timeout: 180_000 });

const RUN = Date.now();
const PHONE = `7${String(RUN).slice(-9)}`;
let bookingId = "";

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

function message(list: Locator, title: string) {
  return list.getByRole("listitem").filter({ hasText: title });
}

test("assigning a truck queues the offer, truck and driver messages", async ({ browser }) => {
  const desk = await newPage(browser, "shipper-agent");
  await desk.goto("/bookings/new");
  await expect(desk.getByLabel("Caller's mobile")).toBeFocused();
  await desk.keyboard.type(PHONE);
  await desk.getByLabel("New shipper: name").fill(`E2E Comms ${RUN}`);
  await desk.getByLabel("New shipper: name").press("Tab");
  await desk.keyboard.type("Erode");
  await desk.keyboard.press("Tab");
  await desk.keyboard.press("Enter");
  await expect(desk.getByRole("link", { name: `E2E Comms ${RUN}` })).toBeVisible();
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

test("the load offer is sent and shows on the booking with a masked number", async ({ page }) => {
  await signInAs(page, "dispatch-agent");
  await page.goto(`/bookings/${bookingId}`);
  const list = page.getByRole("list", { name: "Messages" });
  await expect(list).toBeVisible({ timeout: 15_000 });

  const offer = message(list, "Load offer");
  await expect(offer).toHaveCount(1);
  await expect(offer).toContainText("WhatsApp");
  // Numbers are masked: never ten digits in a row.
  await expect(list).not.toContainText(/\d{10}/);

  // Cron may have sent it already; otherwise send it now.
  const sendNow = offer.getByRole("button", { name: "Send now" });
  if (await sendNow.isVisible()) await sendNow.click();
  await expect(offer).toContainText(/Sent|Delivered|Read/, { timeout: 90_000 });

  await expect(message(list, "Driver assigned")).toHaveCount(1);
});

test("a shipper without WhatsApp consent is told by SMS", async ({ page }) => {
  await signInAs(page, "dispatch-agent");
  await page.goto(`/bookings/${bookingId}`);
  const list = page.getByRole("list", { name: "Messages" });
  const truck = message(list, "Truck assigned");
  // One SMS, not held. At night it waits for the end of quiet hours.
  await expect(truck).toHaveCount(1, { timeout: 15_000 });
  await expect(truck).toContainText("SMS");
  await expect(truck).not.toContainText("Needs you");
  await expect(truck).toContainText(/Sending|Sent/);
});

test("an ops manager reads the notification rules but cannot change them", async ({ page }) => {
  await signInAs(page, "ops-manager");
  await page.goto("/settings/notifications");
  await expect(page.getByRole("table", { name: "Automatic messages" })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByLabel("How Truck assigned is sent")).toHaveValue("whatsapp_then_sms");
  await expect(page.getByLabel("Send Truck assigned")).toBeDisabled();
});

test("QA reads the messages but cannot act on them", async ({ page }) => {
  await signInAs(page, "qa-auditor");
  await page.goto(`/bookings/${bookingId}`);
  const list = page.getByRole("list", { name: "Messages" });
  await expect(message(list, "Load offer")).toHaveCount(1, { timeout: 15_000 });
  await expect(list.getByRole("button")).toHaveCount(0);
});
