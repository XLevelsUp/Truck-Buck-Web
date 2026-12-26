import { expect, type Page, test } from "@playwright/test";

/**
 * Phase 3 (directory and KYC) flows against the real Supabase project, sandbox account.
 * Needs E2E_STAFF_PASSWORD and a build with VITE_AUTH_PASSWORD=true; skipped otherwise.
 *
 * 1. A shipper agent creates a shipper from a call in under 30 seconds.
 * 2. An ops manager uploads a transporter's PAN; a verification agent (not
 *    the uploader: maker-checker) opens the file through the signed URL and
 *    approves it.
 * The "only active transporters with valid truck documents get offers" rule is
 * enforced in the database and covered by supabase/tests/rls/ops_directory.sql;
 * the offer screen arrives with dispatch in phase 5.
 */

const PASSWORD = process.env.E2E_STAFF_PASSWORD ?? "";
test.skip(!PASSWORD, "E2E_STAFF_PASSWORD not set: phase 3 flows need the sandbox staff logins");

// 1×1 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const TRANSPORTER = "Transport Co 13";

async function signInAs(page: Page, role: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(`e2e.${role}@truckbuck.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in with password" }).click();
  await expect(page.getByRole("heading", { name: /^Hello/ })).toBeVisible();
}

test("a shipper agent creates a shipper from a call in under 30 seconds", async ({ page }) => {
  await signInAs(page, "shipper-agent");
  await page.goto("/shippers");
  await expect(page.getByRole("button", { name: /New shipper/ })).toBeVisible();
  const started = Date.now();

  await page.keyboard.press("c");
  await page.getByLabel("Name").fill(`E2E Quick ${started}`);
  // A fresh 10-digit mobile each run, so the shipper is new.
  await page.getByLabel("Mobile").fill(`9${String(started).slice(-9)}`);
  await page.getByLabel("City").fill("Erode");
  await page.getByRole("button", { name: "Create shipper" }).click();

  await expect(page).toHaveURL(/\/shippers\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`E2E Quick ${started}`);
  expect(Date.now() - started).toBeLessThan(30_000);
});

test("ops manager uploads a PAN; a verification agent opens and approves it", async ({
  browser,
}) => {
  // Maker: the ops manager uploads.
  const maker = await browser.newPage();
  await signInAs(maker, "ops-manager");
  await maker.goto("/transporters");
  await maker.getByLabel("Filter transporters").fill(TRANSPORTER);
  await maker.keyboard.press("Enter");
  await maker.getByRole("row").filter({ hasText: TRANSPORTER }).first().click();
  await expect(maker.getByRole("heading", { level: 1 })).toContainText(TRANSPORTER);

  const upload = maker.getByRole("form", { name: "Upload a transporter document" });
  await upload.getByLabel("Type").selectOption({ label: "PAN card" });
  await upload.getByLabel(/^File/).setInputFiles({
    name: "pan.png",
    mimeType: "image/png",
    buffer: PNG,
  });
  await upload.getByRole("button", { name: "Upload" }).click();
  await expect(
    maker.getByText("Uploaded: waiting for verification", { exact: true }),
  ).toBeVisible();
  await maker.close();

  // Checker: the verification agent opens the file (signed URL, audited) and approves.
  const checker = await browser.newPage();
  await signInAs(checker, "verification-agent");
  await checker.goto("/verification");
  const queue = checker.getByRole("list", { name: "Documents" });
  await queue
    .getByRole("button")
    .filter({ hasText: TRANSPORTER })
    .filter({ hasText: "PAN" })
    .first()
    .click();

  const signed = checker.waitForResponse((r) => r.url().includes("/functions/v1/document-url"));
  await checker.keyboard.press("o");
  expect((await signed).ok()).toBe(true);
  await expect(checker.getByRole("img", { name: /pan/i })).toBeVisible();

  const checklist = checker.getByRole("group", { name: "Checklist" });
  for (const box of await checklist.getByRole("checkbox").all()) await box.check();
  await checker.getByLabel("Number on the document").fill("ABCDE1234F");
  await checker.getByRole("button", { name: "Approve" }).click();
  await expect(checker.getByText("Document approved", { exact: true })).toBeVisible();
  await checker.close();
});
