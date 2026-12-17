import { expect, type Page, test } from "@playwright/test";

/**
 * Phase 2 (foundation) flow against the real Supabase project, sandbox account.
 * Needs E2E_STAFF_PASSWORD and a build with VITE_AUTH_PASSWORD=true; skipped otherwise.
 *
 * Flow: ops manager signs in -> sets their status -> finds a shipper with
 * Ctrl+K (grouped results) -> opens it and sees its history -> exports the
 * bookings list -> QA sees the export in the audit log. A trip agent gets no
 * export button and no audit log.
 */

const PASSWORD = process.env.E2E_STAFF_PASSWORD ?? "";
test.skip(!PASSWORD, "E2E_STAFF_PASSWORD not set: phase 2 flow needs the sandbox staff logins");

async function signInAs(page: Page, role: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(`e2e.${role}@truckbuck.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in with password" }).click();
  await expect(page.getByRole("heading", { name: /^Hello/ })).toBeVisible();
}

test("ops manager sets status, searches, opens a record and exports a list", async ({ page }) => {
  await signInAs(page, "ops-manager");

  // Status persists across a reload.
  const status = page.getByLabel("My status");
  const target = (await status.inputValue()) === "available" ? "break" : "available";
  const saved = page.waitForResponse((r) => r.url().includes("/rpc/ops_set_status"));
  await status.selectOption(target);
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await expect(page.getByLabel("My status")).toHaveValue(target);

  // Global search: grouped results, Enter opens the record.
  await page.keyboard.press("Control+k");
  const searched = page.waitForResponse((r) => r.url().includes("/rpc/ops_global_search"));
  await page.keyboard.type("Kaveri Textiles");
  await searched;
  const dialog = page.getByRole("dialog");
  const shippers = dialog.getByRole("group", { name: "Shippers" });
  await expect(shippers).toBeVisible();
  await shippers.getByRole("option").filter({ hasText: "Kaveri Textiles" }).first().click();
  await expect(page).toHaveURL(/\/shippers\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Kaveri Textiles");
  await expect(page.getByRole("region", { name: "History" })).toBeVisible();

  // Bookings list (g b), export CSV: a download and an EXPORT audit row.
  await page.keyboard.press("g");
  await page.keyboard.press("b");
  await expect(page).toHaveURL(/\/bookings$/);
  await expect(page.getByRole("row").filter({ hasText: "TB-" }).first()).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/\.csv$/);
  await expect(page.getByText(/^Exported \d+ rows/).first()).toBeVisible();
});

test("QA auditor sees the export in the audit log", async ({ page }) => {
  await signInAs(page, "qa-auditor");
  await page.goto("/audit");
  const log = page.getByRole("table", { name: "Audit log, newest first" });
  await expect(log).toContainText("Exported");
});

test("trip agent cannot export or open the audit log", async ({ page }) => {
  await signInAs(page, "trip-agent");
  await page.goto("/bookings");
  await expect(page.getByRole("row").filter({ hasText: "TB-" }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Export CSV" })).toHaveCount(0);
  await page.goto("/audit");
  await expect(page.getByRole("heading", { name: "Not available for your role" })).toBeVisible();
});
