import { expect, test } from "@playwright/test";

/**
 * Phase 8 F1 and F2 (ticket desk, escalation) against a real Supabase project (staging), sandbox
 * account. Needs E2E_STAFF_PASSWORD; skipped without it.
 *
 * A team lead opens an internal ticket, takes it, writes a note, escalates,
 * solves and closes it. Nobody outside is messaged (the sandbox's other team
 * leads get one alert); one closed ticket stays behind.
 */

const PASSWORD = process.env.E2E_STAFF_PASSWORD ?? "";
test.skip(!PASSWORD, "E2E_STAFF_PASSWORD is needed");
test.setTimeout(90_000);

const SUBJECT = `Browser test ${Date.now()}`;

test("a team lead opens, takes, solves and closes a ticket", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill("e2e.team-lead@truckbuck.test");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in with password" }).click();
  await expect(page.getByRole("heading", { name: /^Hello/ })).toBeVisible({ timeout: 20_000 });

  await page.goto("/tickets?show=unassigned");
  await page.getByRole("button", { name: "New ticket" }).click();
  const form = page.getByRole("dialog");
  await form.getByLabel("About").selectOption("app_help");
  await form.getByLabel("Subject").fill(SUBJECT);
  await form.getByLabel("I will work on it").uncheck();
  await form.getByRole("button", { name: "Open ticket" }).click();
  await expect(page.getByRole("heading", { name: new RegExp(SUBJECT) })).toBeVisible({
    timeout: 20_000,
  });
  const ref = /TB-TK-\d+|TK\S+/.exec(
    (await page.getByRole("heading", { level: 1 }).textContent()) ?? "",
  );
  expect(ref).not.toBeNull();

  await page.goto("/tickets?show=unassigned");
  await page
    .getByRole("row", { name: new RegExp(SUBJECT) })
    .getByRole("link")
    .click();
  const actions = page.getByRole("toolbar", { name: "Ticket actions" });
  await expect(actions.getByRole("button", { name: /^Take it/ })).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("m");
  await expect(actions.getByRole("button", { name: /^Solve/ })).toBeVisible({ timeout: 20_000 });

  await actions.getByRole("button", { name: "Wait for customer" }).click();
  await expect(page.getByText(/^Clock stopped, .* left$/)).toBeVisible({ timeout: 20_000 });
  await actions.getByRole("button", { name: "Back to work" }).click();

  await page.getByRole("textbox", { name: "Add a note" }).fill("Checked by the browser test");
  await page.getByRole("button", { name: "Add note" }).click();
  await expect(
    page.getByRole("list", { name: "Timeline" }).getByText("Checked by the browser test"),
  ).toBeVisible({ timeout: 20_000 });

  await actions.getByRole("button", { name: "Escalate" }).click();
  const ask = page.getByRole("dialog");
  await ask.getByRole("textbox").fill("Browser test asks for help");
  await ask.getByRole("button", { name: "Escalate" }).click();
  await expect(actions.getByText(/with team leads/)).toBeVisible({ timeout: 20_000 });

  await actions.getByRole("button", { name: /^Solve/ }).click();
  const solve = page.getByRole("dialog");
  await solve.getByLabel("How it ended").selectOption("fixed");
  await solve.getByLabel("What was done").fill("Nothing, this is a test");
  await solve.getByRole("button", { name: "Mark solved" }).click();
  await actions.getByRole("button", { name: "Close" }).click();
  await expect(actions.getByRole("button", { name: "Reopen" })).toBeVisible({ timeout: 20_000 });
  await expect(actions.getByRole("button", { name: "Close" })).toBeHidden({ timeout: 20_000 });
});
