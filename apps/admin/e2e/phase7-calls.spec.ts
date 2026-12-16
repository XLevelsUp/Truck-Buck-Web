import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

import { expect, type Page, test } from "@playwright/test";

/**
 * Phase 7 F5 (calls) against a real Supabase project (staging), sandbox
 * account, with telephony-call and telephony-webhook in mock mode. Needs
 * E2E_STAFF_PASSWORD and E2E_WEBHOOK_SECRET; skipped without them.
 *
 *   1. an ops manager sets the number an agent's calls ring on;
 *   2. the agent calls a shipper, ends the call and must give an outcome;
 *   3. a stranger's incoming call pops up, is missed and waits to be called back.
 * The mock provider rings nobody.
 */

const PASSWORD = process.env.E2E_STAFF_PASSWORD ?? "";
const SECRET = process.env.E2E_WEBHOOK_SECRET ?? "";

function supabaseUrl(): string {
  const fromEnv = process.env.E2E_SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  if (fromEnv) return fromEnv;
  const file = new URL("../.env.local", import.meta.url);
  if (!existsSync(file)) return "";
  const line = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith("VITE_SUPABASE_URL="));
  return line ? line.slice("VITE_SUPABASE_URL=".length).trim().replace(/^"|"$/g, "") : "";
}

test.skip(!PASSWORD || !SECRET, "E2E_STAFF_PASSWORD and E2E_WEBHOOK_SECRET are needed");
test.describe.configure({ mode: "serial", timeout: 90_000 });

const RUN = Date.now();
/** Sandbox numbers no contact and no other staff member uses. */
const AGENT_PHONE = "9000098001";
const STRANGER = `9190000970${String(RUN).slice(-2)}`;
const NOTE = `Asked about rates (E2E ${RUN})`;

async function signInAs(page: Page, role: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(`e2e.${role}@truckbuck.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in with password" }).click();
  await expect(page.getByRole("heading", { name: /^Hello/ })).toBeVisible({ timeout: 20_000 });
}

async function phoneEvent(event: Record<string, string>) {
  const body = JSON.stringify(event);
  const response = await fetch(`${supabaseUrl()}/functions/v1/telephony-webhook`, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-signature-256": `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`,
    },
  });
  expect(response.status).toBe(200);
}

/** A call an earlier, broken run left behind would block this one. */
async function finishOldCall(page: Page) {
  const end = page.getByRole("button", { name: "End call" });
  const dialog = page.getByRole("dialog", { name: "What came of the call?" });
  await page.waitForTimeout(2_000);
  if (await end.isVisible()) await end.click();
  else if (!(await dialog.isVisible())) return;
  await dialog.getByLabel("Outcome").selectOption("other");
  await dialog.getByRole("button", { name: "Save outcome" }).click();
  await expect(dialog).toHaveCount(0);
}

test("an ops manager sets the agent's calling number, shown masked", async ({ page }) => {
  await signInAs(page, "ops-manager");
  await page.goto("/staff");
  await page.getByRole("row").filter({ hasText: "e2e.shipper-agent@truckbuck.test" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel(/^Calls ring on/).fill(AGENT_PHONE);
  await dialog.getByRole("button", { name: "Save number" }).click();
  await expect(dialog.getByText(/Calls ring on: .*8001/)).toBeVisible({ timeout: 15_000 });
  await expect(dialog).not.toContainText(AGENT_PHONE);
});

test("an agent calls a shipper and must give an outcome", async ({ page }) => {
  await signInAs(page, "shipper-agent");
  await finishOldCall(page);
  await page.goto("/shippers");
  await page.getByRole("table").getByRole("row").filter({ hasText: "TB-SH-" }).first().click();
  await page
    .getByRole("button", { name: /^Call / })
    .first()
    .click();
  const bar = page.getByRole("region", { name: "Current call" });
  await expect(bar).toContainText("On a call with", { timeout: 20_000 });
  await expect(bar).not.toContainText(/\d{10}/);
  await bar.getByRole("button", { name: "End call" }).click();

  const dialog = page.getByRole("dialog", { name: "What came of the call?" });
  await expect(dialog).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Outcome").selectOption("quote");
  await dialog.getByLabel("Note (optional)").fill(NOTE);
  await dialog.getByRole("button", { name: "Save outcome" }).click();
  await expect(dialog).toHaveCount(0);

  await page.goto("/calls");
  await expect(page.getByRole("row").filter({ hasText: NOTE })).toContainText("Quote");
});

test("an incoming call pops up; missed, it waits to be called back", async ({ page }) => {
  const ref = `e2e-call-${RUN}`;
  await signInAs(page, "shipper-agent");
  await finishOldCall(page);
  await phoneEvent({ event: "incoming", ref, from: STRANGER, agent: AGENT_PHONE });
  const bar = page.getByRole("region", { name: "Current call" });
  await expect(bar).toContainText("Incoming call", { timeout: 35_000 });
  await expect(bar).not.toContainText(/\d{10}/);
  await phoneEvent({ event: "ended", ref });
  await expect(bar).toHaveCount(0, { timeout: 35_000 });

  await page.goto("/calls?show=callback");
  await expect(
    page
      .getByRole("row")
      .filter({ hasText: STRANGER.slice(-4) })
      .first(),
  ).toContainText("Missed");
});
