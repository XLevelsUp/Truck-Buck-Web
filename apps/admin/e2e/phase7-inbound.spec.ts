import { createHmac } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

import { type Browser, expect, type Page, test } from "@playwright/test";

/**
 * Phase 7 F2 (inbound WhatsApp) against a real Supabase project (staging),
 * sandbox account, with whatsapp-webhook in mock mode. Needs
 * E2E_STAFF_PASSWORD and E2E_WEBHOOK_SECRET (the Vault secret
 * comms_webhook_secret, which signs mock webhook posts); skipped without them.
 *
 * The test plays the transporter's phone: sandbox "Transport Co N" has the
 * WhatsApp number +91900004 then N in four digits
 * (supabase/seed/ops_blueprint_sandbox.sql).
 *
 * 1. A booking is offered to one transporter.
 * 2. Their unclear reply ("ok") is recorded but changes nothing.
 * 3. Their ACCEPT accepts the offer: the booking moves on and the reply
 *    shows on the booking's Messages panel as Received (the "ok" does not).
 * The booking stays in the sandbox as accepted, waiting for a truck.
 * Chennai, 20 ft: a sandbox transporter is based there with a free truck, and
 * this test never assigns it, so it stays free for the next run.
 */

const PASSWORD = process.env.E2E_STAFF_PASSWORD ?? "";
const SECRET = process.env.E2E_WEBHOOK_SECRET ?? "";

function supabaseUrl(): string {
  const fromEnv = process.env.E2E_SUPABASE_URL ?? process.env.VITE_SUPABASE_URL;
  if (fromEnv) return fromEnv;
  // Same project the console build talks to.
  const file = new URL("../.env.local", import.meta.url);
  if (!existsSync(file)) return "";
  const line = readFileSync(file, "utf8")
    .split(/\r?\n/)
    .find((l) => l.startsWith("VITE_SUPABASE_URL="));
  return line ? line.slice("VITE_SUPABASE_URL=".length).trim().replace(/^"|"$/g, "") : "";
}

const WEBHOOK = `${supabaseUrl()}/functions/v1/whatsapp-webhook`;
test.skip(
  !PASSWORD || !SECRET,
  "E2E_STAFF_PASSWORD and E2E_WEBHOOK_SECRET are needed for the inbound WhatsApp flow",
);
test.describe.configure({ mode: "serial", timeout: 150_000 });

const RUN = Date.now();
const PHONE = `7${String(RUN).slice(-9)}`;
let bookingId = "";
let transporterNumber = "";

async function signInAs(page: Page, role: string) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(`e2e.${role}@truckbuck.test`);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in with password" }).click();
  await expect(page.getByRole("heading", { name: /^Hello/ })).toBeVisible({ timeout: 20_000 });
}

async function newPage(browser: Browser, role: string) {
  const page = await browser.newPage();
  await signInAs(page, role);
  return page;
}

async function pickPlace(page: Page, label: string, text: string) {
  await page.getByRole("combobox", { name: label }).focus();
  await page.keyboard.type(text);
  await expect(page.getByRole("listbox", { name: `${label} suggestions` })).toBeVisible({
    timeout: 15_000,
  });
  await page.keyboard.press("Enter");
}

/** Posts one inbound text message, signed like Meta signs it. */
async function receive(from: string, text: string): Promise<string | undefined> {
  const body = JSON.stringify({
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: "mock" },
              messages: [
                {
                  from,
                  id: `wamid.e2e-${RUN}-${text.replace(/\W/g, "")}`,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const signature = `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
  const response = await fetch(WEBHOOK, {
    method: "POST",
    body,
    headers: { "content-type": "application/json", "x-hub-signature-256": signature },
  });
  expect(response.status).toBe(200);
  const result = (await response.json()) as { results?: { routed?: string }[] };
  return result.results?.[0]?.routed;
}

test("a booking is offered to one transporter", async ({ browser }) => {
  const page = await newPage(browser, "shipper-agent");
  await page.goto("/bookings/new");
  await expect(page.getByLabel("Caller's mobile")).toBeFocused();
  await page.keyboard.type(PHONE);
  await page.getByLabel("New shipper: name").fill(`E2E Replies ${RUN}`);
  await page.getByLabel("New shipper: name").press("Tab");
  await page.keyboard.type("Erode");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: `E2E Replies ${RUN}` })).toBeVisible();
  await pickPlace(page, "Pickup", "Chennai");
  await pickPlace(page, "Drop", "Bengaluru");
  await page.locator("#desk-truck").selectOption("mcv-20ft");
  await expect(page.getByText(/^TB-QT-/)).toBeVisible({ timeout: 15_000 });
  await page.getByLabel("Call recording reference").fill(`REC-${RUN}`);
  await page.keyboard.press("Control+Enter");
  await expect(page).toHaveURL(/\/bookings\/[0-9a-f-]{36}$/, { timeout: 15_000 });
  bookingId = page.url().split("/").pop() ?? "";
  await page.close();

  const dispatch = await newPage(browser, "dispatch-agent");
  await dispatch.goto(`/dispatch?booking=${bookingId}`);
  await dispatch.getByRole("table", { name: "Candidates" }).getByRole("checkbox").first().check();
  await dispatch.locator("body").click({ position: { x: 5, y: 5 } });
  await dispatch.keyboard.press("o");
  await expect(dispatch.getByText(/^Offered to 1/)).toBeVisible();
  const row = dispatch.getByRole("table", { name: "Offers" }).getByRole("row").nth(1);
  const name = (await row.locator("td").first().innerText()).match(/Transport Co (\d+)/);
  expect(name, "a sandbox transporter (Transport Co N)").not.toBeNull();
  await dispatch.close();
  transporterNumber = `91900004${name![1]!.padStart(4, "0")}`;
});

test("an unclear reply is recorded and changes nothing", async ({ page }) => {
  expect(await receive(transporterNumber, "ok")).toBe("inbox");
  await signInAs(page, "dispatch-agent");
  await page.goto(`/dispatch?booking=${bookingId}`);
  const offers = page.getByRole("table", { name: "Offers" });
  await expect(offers.getByRole("row").nth(1)).toContainText("Pending");
});

test("ACCEPT on WhatsApp accepts the offer and shows on the booking", async ({ page }) => {
  expect(await receive(transporterNumber, "ACCEPT")).toBe("offer_accepted");

  await signInAs(page, "dispatch-agent");
  await page.goto(`/dispatch?booking=${bookingId}`);
  await expect(page.getByRole("table", { name: "Offers" }).getByRole("row").nth(1)).toContainText(
    "Accepted",
  );
  await expect(page.getByRole("region", { name: /Assign a truck/ })).toBeVisible();

  await page.goto(`/bookings/${bookingId}`);
  const list = page.getByRole("list", { name: "Messages" });
  const received = list.getByRole("listitem").filter({ hasText: "Received" });
  // Only the ACCEPT belongs to this booking; the unclear "ok" stays in the
  // transporter's conversation for the inbox, not tied to a load.
  await expect(received).toHaveCount(1, { timeout: 15_000 });
  await expect(received).toContainText("ACCEPT");
  await expect(list).not.toContainText(/\d{10}/);
});
