import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

import { expect, type Page, test } from "@playwright/test";

/**
 * Phase 7 F3 (shared inbox) against a real Supabase project (staging),
 * sandbox account, with whatsapp-webhook and comms-send in mock mode. Needs
 * E2E_STAFF_PASSWORD and E2E_WEBHOOK_SECRET; skipped without them.
 *
 * The test plays a customer whose number is not in the directory:
 *   1. their message shows up in the inbox, with the number masked;
 *   2. QA can read it but not reply;
 *   3. an agent takes it, replies in free text and it is sent;
 *   4. the agent closes it, so nothing is left waiting in the sandbox.
 * The mock provider sends nothing.
 * The business number "e2e-sandbox" belongs to the sandbox account
 * (supabase/seed/ops_comms_sandbox.sql).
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
/** A sandbox number no contact uses. */
const FROM = `9190000990${String(RUN).slice(-2)}`;
const TEXT = `Need a truck tomorrow (E2E ${RUN})`;
const REPLY = `Which city is the pickup? (E2E ${RUN})`;

async function signInAs(page: Page, role: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(`e2e.${role}@truckbuck.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in with password" }).click();
  await expect(page.getByRole("heading", { name: /^Hello/ })).toBeVisible({ timeout: 20_000 });
}

async function receive(from: string, text: string): Promise<string | undefined> {
  const message = {
    from,
    id: `wamid.e2e-inbox-${RUN}`,
    timestamp: String(Math.floor(Date.now() / 1000)),
    type: "text",
    text: { body: text },
  };
  const body = JSON.stringify({
    entry: [
      {
        changes: [{ value: { metadata: { phone_number_id: "e2e-sandbox" }, messages: [message] } }],
      },
    ],
  });
  const response = await fetch(`${supabaseUrl()}/functions/v1/whatsapp-webhook`, {
    method: "POST",
    body,
    headers: {
      "content-type": "application/json",
      "x-hub-signature-256": `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`,
    },
  });
  expect(response.status).toBe(200);
  const result = (await response.json()) as { results?: { routed?: string }[] };
  return result.results?.[0]?.routed;
}

async function openConversation(page: Page) {
  await page.goto("/inbox");
  const item = page
    .getByRole("list", { name: "Conversations" })
    .getByRole("button")
    .filter({ hasText: TEXT });
  await expect(item).toBeVisible({ timeout: 15_000 });
  // Masked: only the last four digits (TEXT itself holds a long run number).
  await expect(item).toContainText(`•••••• ${FROM.slice(-4)}`);
  await expect(item).not.toContainText(FROM.slice(2));
  await item.click();
  const thread = page.getByRole("region", { name: /^Conversation with/ });
  await expect(thread.getByRole("list", { name: "Messages" })).toContainText(TEXT);
  return thread;
}

test("a stranger's message waits in the inbox; QA reads but cannot reply", async ({ page }) => {
  expect(await receive(FROM, TEXT)).toBe("inbox");
  await signInAs(page, "qa-auditor");
  await openConversation(page);
  await expect(page.getByText("Your role can read messages but not reply.")).toBeVisible();
  await expect(page.getByRole("form", { name: "Reply" })).toHaveCount(0);
});

test("an agent takes it, replies, and closes it", async ({ page }) => {
  await signInAs(page, "shipper-agent");
  const thread = await openConversation(page);
  await thread.getByRole("button", { name: /^Take/ }).click();
  await expect(thread.getByRole("button", { name: /^Hand over/ })).toBeVisible();

  await thread.getByLabel("Your reply").fill(REPLY);
  await page.keyboard.press("Control+Enter");
  const sent = thread.getByRole("listitem").filter({ hasText: REPLY });
  await expect(sent).toContainText("Sent", { timeout: 15_000 });
  await expect(thread).toContainText("Waiting for them");

  await thread.getByRole("button", { name: /^Close/ }).click();
  await page.getByRole("button", { name: "Answered" }).click();
  await page.getByRole("button", { name: "Close conversation" }).click();
  await expect(thread).toContainText("Closed: Answered");
});
