import { readFileSync } from "node:fs";

import { expect, type Page, test } from "@playwright/test";

/**
 * Phase 9 F4 (money out) against a real Supabase project (staging), sandbox
 * account. Needs E2E_STAFF_PASSWORD; skipped without it. Uses "Transport Co 8",
 * which the sandbox seed gives a PAN and a made-up bank account.
 *
 *   1. finance prepares a payout and cannot approve it;
 *   2. a super admin approves it and downloads the bank file;
 *   3. finance records the UTR, then marks it as returned, so the load is owed again.
 */

const PASSWORD = process.env.E2E_STAFF_PASSWORD ?? "";
test.skip(!PASSWORD, "E2E_STAFF_PASSWORD is needed");
test.describe.configure({ mode: "serial", timeout: 90_000 });

const TRANSPORTER = "Transport Co 8";
const UTR = `E2EUTR${Date.now()}`;
let payout = "";

async function openPayoutsAs(page: Page, role: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(`e2e.${role}@truckbuck.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in with password" }).click();
  await expect(page.getByRole("heading", { name: /^Hello/ })).toBeVisible({ timeout: 20_000 });
  await page.goto("/finance?tab=payouts");
  await expect(page.getByRole("table", { name: "Owed to transporters" })).toBeVisible({
    timeout: 20_000,
  });
}

async function giveReason(page: Page, button: string) {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("Browser test of payouts");
  await dialog.getByRole("button", { name: button }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
}

test("finance prepares a payout and cannot approve it", async ({ page }) => {
  await openPayoutsAs(page, "finance");
  await page.getByLabel(`Pay ${TRANSPORTER}`, { exact: true }).check();
  await page.getByRole("button", { name: "Prepare payouts" }).click();
  const row = page
    .getByRole("table", { name: "Payouts" })
    .getByRole("row", { name: new RegExp(TRANSPORTER) });
  await expect(row).toContainText("Requested", { timeout: 20_000 });
  payout = /\S+-PO-\d+/.exec((await row.textContent()) ?? "")?.[0] ?? "";
  expect(payout).not.toBe("");
  await expect(page.getByRole("button", { name: `Approve: ${payout}` })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Bank file/ })).toHaveCount(0);
});

test("a super admin approves it and downloads the bank file", async ({ page }) => {
  await openPayoutsAs(page, "super-admin");
  await page.getByRole("button", { name: `Approve: ${payout}` }).click();
  await giveReason(page, "Approve");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Bank file/ }).click();
  const csv = readFileSync(await (await download).path(), "utf8");
  expect(csv).toContain(payout);
  expect(csv).toContain("000000000008");
  await expect(page.getByRole("button", { name: `File again: ${payout}` })).toBeVisible();
});

test("finance records the UTR, and a returned payment is owed again", async ({ page }) => {
  await openPayoutsAs(page, "finance");
  await page.getByRole("button", { name: `Paid: ${payout}` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("UTR").fill(UTR);
  await dialog.getByRole("button", { name: "Save UTR" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await page.getByRole("button", { name: "Show finished" }).click();
  const row = page
    .getByRole("table", { name: "Payouts" })
    .getByRole("row", { name: new RegExp(payout) });
  await expect(row).toContainText(UTR);
  await page.getByRole("button", { name: `Failed: ${payout}` }).click();
  await giveReason(page, "Mark as failed");
  await expect(row).toContainText("Browser test of payouts");
  await expect(page.getByLabel(`Pay ${TRANSPORTER}`, { exact: true })).toBeVisible();
});
