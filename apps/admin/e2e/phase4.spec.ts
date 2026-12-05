import { expect, type Page, test } from "@playwright/test";

/**
 * Phase 4 (booking desk) against the real Supabase project, sandbox account.
 * Needs E2E_STAFF_PASSWORD and a build with VITE_AUTH_PASSWORD=true; skipped otherwise.
 *
 * Timed, keyboard only (the acceptance criteria):
 * 1. A new shipper is booked in under 120 seconds.
 * 2. The same (now repeat) shipper is booked again in under 60 seconds.
 * 3. A fare below the agent's limit can't be saved until an ops manager
 *    (a different user: maker-checker) approves it.
 * Without GOOGLE_MAPS_API_KEY the places come from the service-area list and
 * the distance is marked approximate; the flow is the same.
 */

const PASSWORD = process.env.E2E_STAFF_PASSWORD ?? "";
test.skip(!PASSWORD, "E2E_STAFF_PASSWORD not set: phase 4 flows need the sandbox staff logins");
// The timed budgets (60 s, 120 s) are asserted inside each test.
test.describe.configure({ mode: "serial", timeout: 150_000 });

const RUN = Date.now();
const PHONE = `9${String(RUN).slice(-9)}`;

async function signInAs(page: Page, role: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(`e2e.${role}@truckbuck.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in with password" }).click();
  await expect(page.getByRole("heading", { name: /^Hello/ })).toBeVisible();
}

/** Types into the focused place box and takes the first suggestion. */
async function pickPlace(page: Page, label: string, text: string) {
  await page.getByRole("combobox", { name: label }).focus();
  await page.keyboard.type(text);
  // The first call may wake the function (cold start).
  await expect(page.getByRole("listbox", { name: `${label} suggestions` })).toBeVisible({
    timeout: 15_000,
  });
  await page.keyboard.press("Enter");
  await expect(page.getByRole("combobox", { name: label })).not.toHaveAttribute(
    "aria-invalid",
    "true",
  );
}

/** Route, truck and wait for the server fare. */
async function routeAndTruck(page: Page) {
  await pickPlace(page, "Pickup", "Erode");
  await pickPlace(page, "Drop", "Chennai");
  await page.locator("#desk-truck").focus();
  await page.locator("#desk-truck").selectOption("lcv-14ft");
  await expect(page.getByText(/^TB-QT-/)).toBeVisible({ timeout: 15_000 });
}

test("books a new shipper in under 120 seconds, keyboard only", async ({ page }) => {
  await signInAs(page, "shipper-agent");
  await page.keyboard.press("n");
  await expect(page.getByRole("heading", { name: "New booking" })).toBeVisible();
  const started = Date.now();

  await page.keyboard.type(PHONE);
  await page.getByLabel("New shipper: name").focus();
  await page.keyboard.type(`E2E Desk ${RUN}`);
  await page.keyboard.press("Tab");
  await page.keyboard.type("Erode");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: `E2E Desk ${RUN}` })).toBeVisible();

  await routeAndTruck(page);
  await page.getByLabel("Material").focus();
  await page.keyboard.type("Cotton yarn");
  await page.getByLabel("Call recording reference").focus();
  await page.keyboard.type(`REC-${RUN}`);
  await page.keyboard.press("Control+Enter");

  await expect(page).toHaveURL(/\/bookings\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  expect(Date.now() - started).toBeLessThan(120_000);
  await expect(page.getByRole("heading", { name: "Timeline" })).toBeVisible();
  await expect(page.getByText(/Booking created/)).toBeVisible();
});

test("books the repeat shipper again in under 60 seconds, keyboard only", async ({ page }) => {
  await signInAs(page, "shipper-agent");
  await page.keyboard.press("n");
  await expect(page.getByRole("heading", { name: "New booking" })).toBeVisible();
  const started = Date.now();

  await page.keyboard.type(PHONE);
  await expect(page.getByRole("link", { name: `E2E Desk ${RUN}` })).toBeVisible();
  await routeAndTruck(page);
  await page.getByLabel("Call recording reference").focus();
  await page.keyboard.type(`REC-${RUN}-2`);
  await page.keyboard.press("Control+Enter");

  await expect(page).toHaveURL(/\/bookings\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  expect(Date.now() - started).toBeLessThan(60_000);
});

test("a fare below the limit needs an approval from someone else", async ({ browser }) => {
  const agent = await browser.newPage();
  await signInAs(agent, "shipper-agent");
  await agent.goto("/bookings/new");
  await expect(agent.getByLabel("Caller's mobile")).toBeFocused();
  await agent.keyboard.type(PHONE);
  await expect(agent.getByRole("link", { name: `E2E Desk ${RUN}` })).toBeVisible();
  await routeAndTruck(agent);

  const fare = agent.getByLabel("Fare per truck (₹, before GST)");
  const suggested = Number(await fare.inputValue());
  const low = String(Math.floor(suggested * 0.8));
  await fare.fill(low);
  await agent.getByLabel("Call recording reference").fill(`REC-${RUN}-3`);
  await agent.keyboard.press("Control+Enter");
  await expect(agent.getByText(/Below your limit/)).toBeVisible();

  await agent.getByLabel("Why this fare?").fill(`E2E ${RUN}: lane rate agreed`);
  await agent.getByRole("button", { name: "Request approval" }).click();
  await expect(agent.getByText(/Waiting for a team lead/)).toBeVisible();

  const checker = await browser.newPage();
  await signInAs(checker, "ops-manager");
  await checker.goto("/bookings/approvals");
  const row = checker.getByRole("row").filter({ hasText: `E2E ${RUN}: lane rate agreed` });
  await row.getByRole("button", { name: "Approve" }).click();
  await expect(row).toBeHidden();

  // The desk polls every 10 s.
  await expect(agent.getByText(/^Approved/)).toBeVisible({ timeout: 20_000 });
  await agent.keyboard.press("Control+Enter");
  await expect(agent).toHaveURL(/\/bookings\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  await expect(agent.getByText("Approval", { exact: true })).toBeVisible();
});
