import { readFileSync } from "node:fs";

import { expect, type Page, test } from "@playwright/test";

/**
 * Phase 9 F5 (month end) against a real Supabase project (staging), sandbox
 * account. Needs E2E_STAFF_PASSWORD; skipped without it.
 *
 *   1. finance reads the overview and exports this month's Tally vouchers;
 *   2. finance asks to lock April 2026 (before the sandbox had any bookings);
 *   3. a super admin locks it and reopens it, so the run ends where it started.
 */

const PASSWORD = process.env.E2E_STAFF_PASSWORD ?? "";
test.skip(!PASSWORD, "E2E_STAFF_PASSWORD is needed");
test.describe.configure({ mode: "serial", timeout: 90_000 });

async function openAs(page: Page, role: string, tab: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(`e2e.${role}@truckbuck.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in with password" }).click();
  await expect(page.getByRole("heading", { name: /^Hello/ })).toBeVisible({ timeout: 20_000 });
  await page.goto(`/finance?tab=${tab}`);
}

async function giveReason(page: Page, button: string) {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("Browser test of month end");
  await dialog.getByRole("button", { name: button, exact: true }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
}

test("finance reads the overview, exports vouchers and asks for a lock", async ({ page }) => {
  await openAs(page, "finance", "overview");
  await expect(page.getByRole("link", { name: /Shippers owe/ })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("tab", { name: "Month end" }).click();
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 7);
  await page.getByLabel("Month", { exact: true }).fill(today);
  await expect(page.getByRole("table", { name: "Margin by booking" })).toBeVisible({
    timeout: 20_000,
  });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Tally vouchers (XML)" }).click();
  const xml = readFileSync(await (await download).path(), "utf8");
  expect(xml).toContain('VCHTYPE="Sales"');
  await expect(page.getByText(/^Tally needs these ledgers/)).toBeVisible();

  await page.getByLabel("Month", { exact: true }).fill("2026-04");
  await page.getByRole("button", { name: "Ask to lock the month" }).click();
  await giveReason(page, "Ask for approval");
  await expect(page.getByRole("region", { name: "Close the month" })).toContainText(
    "asked to lock it",
  );
  await expect(page.getByRole("button", { name: "Lock the month" })).toHaveCount(0);
});

test("a super admin locks the month and reopens it", async ({ page }) => {
  await openAs(page, "super-admin", "month");
  await page.getByLabel("Month", { exact: true }).fill("2026-04");
  const panel = page.getByRole("region", { name: "Close the month" });
  await panel.getByRole("button", { name: "Lock the month" }).click({ timeout: 20_000 });
  await giveReason(page, "Lock");
  await expect(panel).toContainText("Locked by");
  await panel.getByRole("button", { name: "Reopen the month" }).click();
  await giveReason(page, "Reopen");
  await expect(panel.getByText("Open", { exact: true })).toBeVisible();
});
