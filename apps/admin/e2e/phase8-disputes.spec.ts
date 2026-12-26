import { type Browser, expect, test } from "@playwright/test";

/**
 * Phase 8 F3 and F4 (disputes, scores) against a real Supabase project (staging), sandbox
 * account. Needs E2E_STAFF_PASSWORD; skipped without it.
 *
 * A team lead proposes ₹1 off for a shipper and cannot approve it, a super
 * admin approves, finance sees what to do with it, and the super admin takes
 * it back. Nothing is credited. The lead types in a score of 5 and closes the
 * ticket; that closed ticket and its score stay in the sandbox.
 */

const PASSWORD = process.env.E2E_STAFF_PASSWORD ?? "";
test.skip(!PASSWORD, "E2E_STAFF_PASSWORD is needed");
test.setTimeout(150_000);

const SUBJECT = `Browser dispute ${Date.now()}`;

async function signIn(browser: Browser, email: string) {
  const page = await (await browser.newContext()).newPage();
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in with password" }).click();
  await expect(page.getByRole("heading", { name: /^Hello/ })).toBeVisible({ timeout: 20_000 });
  return page;
}

test("money on a ticket needs a second person and reaches finance", async ({ browser }) => {
  const lead = await signIn(browser, "e2e.team-lead@truckbuck.test");
  await lead.goto("/bookings?status=pod_verified");
  await lead.getByRole("row").filter({ hasText: "TB-BK-" }).first().click();
  const tickets = lead.getByRole("region", { name: "Tickets" });
  await tickets.getByRole("button", { name: "New ticket" }).click();
  const form = lead.getByRole("dialog");
  await form.getByLabel("About").selectOption("dispute");
  await form.getByLabel("Subject").fill(SUBJECT);
  const notify = form.getByLabel(/WhatsApp/);
  if (await notify.isVisible()) await notify.uncheck();
  await form.getByRole("button", { name: "Open ticket" }).click();
  await expect(lead).toHaveURL(/\/tickets\/[0-9a-f-]{36}$/, { timeout: 20_000 });
  const url = lead.url();

  await lead.getByRole("button", { name: "Propose amount" }).click();
  const propose = lead.getByRole("form", { name: "Propose amount" });
  await propose.getByLabel("Amount before GST (₹)").fill("1");
  await propose.getByLabel("Why this amount").fill("Browser test, one rupee");
  await propose.getByRole("button", { name: "Send for approval" }).click();
  const leadMoney = lead.getByRole("list", { name: "Agreed money" });
  await expect(leadMoney).toContainText("₹1.00", { timeout: 20_000 });
  await expect(leadMoney.getByRole("button", { name: "Approve" })).toBeHidden();

  const admin = await signIn(browser, "e2e.super-admin@truckbuck.test");
  await admin.goto(url);
  const money = admin.getByRole("list", { name: "Agreed money" });
  await money.getByRole("button", { name: "Approve" }).click();
  await admin.getByRole("dialog").getByRole("textbox").fill("Browser test approves");
  await admin.getByRole("dialog").getByRole("button", { name: "Approve" }).click();
  await expect(money).toContainText("Finance applies it next", { timeout: 20_000 });

  const finance = await signIn(browser, "e2e.finance@truckbuck.test");
  await finance.goto("/finance");
  await expect(
    finance
      .getByRole("table", { name: "From disputes" })
      .getByRole("row", { name: /Browser test, one rupee/ })
      .first(),
  ).toContainText("₹1.00", { timeout: 20_000 });

  await money.getByRole("button", { name: "Withdraw" }).click();
  await admin.getByRole("dialog").getByRole("textbox").fill("Browser test is done");
  await admin.getByRole("dialog").getByRole("button", { name: "Withdraw" }).click();
  await expect(money).toContainText("Withdrawn", { timeout: 20_000 });

  await lead.reload();
  const actions = lead.getByRole("toolbar", { name: "Ticket actions" });
  await actions.getByRole("button", { name: /^Solve/ }).click();
  const solve = lead.getByRole("dialog");
  await solve.getByLabel("How it ended").selectOption("fixed");
  await solve.getByLabel("What was done").fill("Nothing, this is a test");
  await solve.getByRole("button", { name: "Mark solved" }).click();
  await lead.getByRole("button", { name: "Type in score" }).click();
  const score = lead.getByRole("form", { name: "Customer's score" });
  await score.getByLabel("What they said").selectOption("5");
  await score.getByLabel("Their words (optional)").fill("Browser test, not a customer");
  await score.getByRole("button", { name: "Save score" }).click();
  await expect(lead.getByText("5 of 5", { exact: true })).toBeVisible({ timeout: 20_000 });
  await actions.getByRole("button", { name: "Close" }).click();
  await expect(actions.getByRole("button", { name: "Close" })).toBeHidden({ timeout: 20_000 });
});
