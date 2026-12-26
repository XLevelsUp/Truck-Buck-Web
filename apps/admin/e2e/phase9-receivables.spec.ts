import { expect, type Page, test } from "@playwright/test";

/**
 * Phase 9 F3 (money in) against a real Supabase project (staging), sandbox
 * account. Needs E2E_STAFF_PASSWORD; skipped without it.
 *
 * Finance records a payment from the shipper at the top of the ageing list,
 * sets it against the oldest invoice, is refused the same reference twice,
 * and reverses it. No receipt is sent, and the run ends where it started.
 */

const PASSWORD = process.env.E2E_STAFF_PASSWORD ?? "";
test.skip(!PASSWORD, "E2E_STAFF_PASSWORD is needed");
test.setTimeout(90_000);

const REFERENCE = `E2E${Date.now()}`;

async function recordPayment(page: Page) {
  await page.getByRole("button", { name: "Record payment" }).click();
  const form = page.getByRole("form", { name: "Record payment" });
  await form.getByLabel("Amount received (₹)").fill("100");
  await form.getByLabel("UTR or reference").fill(REFERENCE);
  await form.getByRole("button", { name: "Oldest first" }).click();
  await form.getByLabel("Send a receipt on WhatsApp").uncheck();
  await form.getByRole("button", { name: "Save payment" }).click();
  return form;
}

test("finance records a payment, cannot record it twice, and reverses it", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("e2e.finance@truckbuck.test");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in with password" }).click();
  await expect(page.getByRole("heading", { name: /^Hello/ })).toBeVisible({ timeout: 20_000 });
  await page.goto("/finance?tab=receivables");

  await page.getByRole("table", { name: "Ageing by shipper" }).getByRole("button").first().click();
  const owed = page.getByText(/^Owes ₹/);
  const before = await owed.textContent();

  await expect(await recordPayment(page)).toBeHidden({ timeout: 20_000 });
  const row = page.getByRole("table", { name: "Payments" }).getByRole("row", {
    name: new RegExp(REFERENCE),
  });
  await expect(row).toContainText("₹100.00");
  await expect(row).toContainText("TB/");

  const again = await recordPayment(page);
  await expect(again.getByRole("alert")).toContainText("already recorded");
  await again.getByRole("button", { name: "Cancel" }).click();

  await row.getByRole("button", { name: /as bounced$/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("Browser test, reversed");
  await dialog.getByRole("button", { name: "Reverse payment" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(row).toContainText("Bounced: Browser test, reversed");
  await expect(owed).toHaveText(before ?? "");
});
