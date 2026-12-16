import { expect, type Page, test } from "@playwright/test";

/**
 * Phase 9 F2 (invoices) against a real Supabase project (staging), sandbox
 * account. Needs E2E_STAFF_PASSWORD; skipped without it.
 *
 *   1. finance prepares, issues and opens an invoice;
 *   2. finance asks for a full credit note and cannot approve it;
 *   3. a super admin approves it, and the booking is back in the queue.
 * Nothing is sent to the shipper, and the run ends where it started.
 */

const PASSWORD = process.env.E2E_STAFF_PASSWORD ?? "";
test.skip(!PASSWORD, "E2E_STAFF_PASSWORD is needed");
test.describe.configure({ mode: "serial", timeout: 90_000 });

const REASON = `Browser test ${Date.now()}`;
let booking = "";
let invoice = "";

async function openFinanceAs(page: Page, role: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(`e2e.${role}@truckbuck.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in with password" }).click();
  await expect(page.getByRole("heading", { name: /^Hello/ })).toBeVisible({ timeout: 20_000 });
  await page.goto("/finance?tab=invoices");
  await expect(page.getByRole("heading", { name: /^To invoice/ })).toBeVisible({ timeout: 20_000 });
}

test("finance issues an invoice and opens its PDF", async ({ page }) => {
  await openFinanceAs(page, "finance");
  const prepare = page.getByRole("button", { name: /^Prepare invoice for/ }).first();
  booking = ((await prepare.getAttribute("aria-label")) ?? "").replace("Prepare invoice for ", "");
  await prepare.click();
  const draft = page.getByRole("region", { name: `Invoice for ${booking}` });
  await draft.getByLabel("Amount (₹)").fill("750");
  await draft.getByLabel("What for").fill("Detention at the drop");
  await draft.getByRole("button", { name: "Add line" }).click();
  await expect(draft.getByText("₹750.00")).toBeVisible();
  const place = draft.getByLabel("Place of supply");
  if (await place.isVisible()) await place.selectOption("33");
  await draft.getByRole("button", { name: "Issue invoice" }).click();
  const toast = page.getByText(/^Invoice TB\/\d\d-\d\d\/\d{5} issued$/).first();
  await expect(toast).toBeVisible({ timeout: 20_000 });
  invoice = ((await toast.textContent()) ?? "").split(" ")[1] ?? "";
  await expect(page.getByRole("button", { name: `Prepare invoice for ${booking}` })).toHaveCount(0);

  const answer = page.waitForResponse(
    (r) => r.url().includes("/functions/v1/invoice-pdf") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: `Open PDF of ${invoice}` }).click();
  const { url } = (await (await answer).json()) as { url: string };
  const file = await page.request.get(url);
  expect(file.headers()["content-type"]).toContain("application/pdf");
  if (process.env.E2E_SAVE_PDF) {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(process.env.E2E_SAVE_PDF, await file.body());
  }
});

test("finance asks for a credit note but cannot approve it", async ({ page }) => {
  await openFinanceAs(page, "finance");
  await page.getByRole("button", { name: `Credit ${invoice}`, exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/^Reason/).fill(REASON);
  await dialog.getByRole("button", { name: "Request credit note" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await page.getByLabel("Show").selectOption("approval");
  await expect(page.getByText(REASON)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Approve credit/ })).toHaveCount(0);
});

test("a second person approves it and the booking can be invoiced again", async ({ page }) => {
  await openFinanceAs(page, "super-admin");
  await page.getByLabel("Show").selectOption("approval");
  await page.getByRole("button", { name: `Approve credit for ${invoice}` }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("Checked by the browser test");
  await dialog.getByRole("button", { name: "Approve and issue" }).click();
  await expect(dialog).toBeHidden({ timeout: 20_000 });
  await expect(page.getByRole("button", { name: `Prepare invoice for ${booking}` })).toBeVisible({
    timeout: 20_000,
  });
});
