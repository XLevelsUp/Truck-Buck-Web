import { expect, type Page, test } from "@playwright/test";

/**
 * Phase 1 main flow against the real Supabase project, in the sandbox
 * account (fake data, one login per role). Needs E2E_STAFF_PASSWORD
 * (apps/admin/.env.e2e.local locally, a CI secret in CI) and a build with
 * VITE_AUTH_PASSWORD=true. Skipped otherwise.
 *
 * Flow: shipper agent signs in -> finds a lead by phone with Ctrl+K ->
 * changes its status and assigns it with the keyboard -> reveals the phone
 * with a reason -> QA sees that reveal, with the reason, in the audit log.
 */

const PASSWORD = process.env.E2E_STAFF_PASSWORD ?? "";
test.skip(!PASSWORD, "E2E_STAFF_PASSWORD not set: phase 1 flow needs the sandbox staff logins");

// Sandbox lead 12: a quote with the fake number +91 90000 20012.
const LEAD_PHONE = "90000 20012";

async function signInAs(page: Page, role: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(`e2e.${role}@truckbuck.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in with password" }).click();
  await expect(page.getByRole("heading", { name: /^Hello/ })).toBeVisible();
}

test("shipper agent finds a lead by phone, works it by keyboard and reveals the number", async ({
  page,
}) => {
  await signInAs(page, "shipper-agent");
  await expect(page.getByTestId("current-role")).toHaveText("Shipper desk");
  await expect(page.getByText("Sandbox", { exact: true })).toBeVisible();

  // Global search by phone, keyboard only.
  await page.keyboard.press("Control+k");
  const search = page.getByPlaceholder("Phone, name, GSTIN, booking, vehicle…");
  await expect(search).toBeFocused();
  const searched = page.waitForResponse((r) => r.url().includes("/rpc/ops_global_search"));
  const started = Date.now();
  await search.fill(LEAD_PHONE);
  await searched;
  const result = page
    .getByRole("group", { name: "Website leads" })
    .getByRole("option")
    .filter({ hasText: "•••••• 0012" });
  await expect(result).toBeVisible();
  test.info().annotations.push({ type: "search-ms", description: String(Date.now() - started) });
  // The palette never shows a raw number.
  await expect(page.getByRole("dialog")).not.toContainText("20012");
  // The same number can also match an enquiry; open the lead itself.
  await result.click();

  await expect(page).toHaveURL(/\/leads\/[0-9a-f-]{36}$/);
  const header = page.getByRole("heading", { level: 1 });
  await expect(header).toContainText("LD-");

  // Toggle between new and contacted (neither needs a reason) so reruns work.
  const current = (await header.textContent()) ?? "";
  const target = current.includes("New") ? "Contacted" : "New";
  await page.keyboard.press("s");
  await page.getByRole("button", { name: new RegExp(`^${target}`) }).click();
  await expect(page.getByText(`Marked ${target.toLowerCase()}`).first()).toBeVisible();
  await expect(header).toContainText(target);

  // Assign to me (m).
  await page.keyboard.press("m");
  await expect(page.getByText("Assigned to you").first()).toBeVisible();

  // Reveal (r): a reason is required and the number shows as a tel: link.
  await page.keyboard.press("r");
  await page.getByRole("button", { name: "Reveal", exact: true }).click();
  await expect(page.getByText(/at least 5 characters/)).toBeVisible();
  await page.getByLabel(/Reason/).fill("E2E: calling back about the quote");
  await page.getByRole("button", { name: "Reveal", exact: true }).click();
  await expect(page.getByRole("link", { name: "+91 90000 20012" })).toHaveAttribute(
    "href",
    "tel:+919000020012",
  );

  // The lead's own history shows the reveal with its reason.
  const history = page.getByRole("region", { name: "History" });
  await expect(history).toContainText("Revealed contact details");
  await expect(history).toContainText("E2E: calling back about the quote");

  // Shipper agents cannot open the account-wide audit log.
  await page.goto("/audit");
  await expect(page.getByRole("heading", { name: "Not available for your role" })).toBeVisible();
});

test("QA auditor reads the audit log but cannot change a lead", async ({ page }) => {
  await signInAs(page, "qa-auditor");
  await page.keyboard.press("g");
  await page.keyboard.press("a");
  await expect(page).toHaveURL(/\/audit$/);
  const log = page.getByRole("table", { name: "Audit log, newest first" });
  await expect(log).toContainText("Viewed phone / email");
  await expect(log).toContainText("E2E: calling back about the quote");

  await page.keyboard.press("g");
  await page.keyboard.press("l");
  await expect(page).toHaveURL(/\/leads$/);
  const firstLead = page.getByRole("row").filter({ hasText: "LD-" }).first();
  await expect(firstLead).toBeVisible();
  await firstLead.click();
  await expect(page.getByText("Read-only for your role.")).toBeVisible();
  await expect(page.getByRole("button", { name: /Reveal/ })).toHaveCount(0);
});

test("dispatch agent sees no leads at all", async ({ page }) => {
  await signInAs(page, "dispatch-agent");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: /Leads/ })).toHaveCount(0);
  await page.goto("/leads");
  await expect(page.getByRole("heading", { name: "Not available for your role" })).toBeVisible();
});
