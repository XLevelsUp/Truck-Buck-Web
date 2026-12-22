// Online payments and bank transfers for the customer portal.
//
// POST with Authorization: Bearer <user JWT>, one of:
//   { action: "create_order", purpose, booking_ref?, invoice_ids?, amount_paise? }
//       Starts a payment. The database works out the amount (the browser's
//       figure is only used for a wallet top-up, within the sample limits).
//   { action: "test_result", ref, outcome: "success" | "failure" }
//       TEST MODE ONLY: completes the caller's own test order as a payment
//       provider would.
//   { action: "test_bank_transfer", amount_paise }
//       TEST MODE ONLY: a bank transfer to the caller's sample account number.
//
// No payment provider is chosen yet. Test mode needs both locks:
//   * the Edge Function secret PAYMENTS_TEST_MODE=true (set on staging only), and
//   * the account setting portal_payments.provider = 'test'.
// A real provider adds its checkout here and reports results to
// svc_payment_result / svc_bank_credit from a signed webhook.
//
// Security: every lookup runs as the caller first, so the database decides
// whose order or account it is. Only then does the service role record money.
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const REF = /^[A-Za-z0-9-]{4,40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PURPOSES = new Set(["advance", "balance", "invoices", "wallet"]);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function statusFor(code: string | undefined): number {
  switch (code) {
    case "42501":
      return 403;
    case "P0002":
      return 404;
    case "22023":
      return 400;
    case "23514":
      return 409;
    case "54000":
      return 429;
    default:
      return 400;
  }
}

/** A provider-style id for test payments: never a real UTR. */
function testId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `${prefix}${Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;
}

type Order = {
  ref: string;
  amount_paise: number;
  provider: string;
  test_mode: boolean;
  status: string;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in first" }, 401);

  let body: {
    action?: string;
    purpose?: string;
    booking_ref?: string;
    invoice_ids?: unknown;
    amount_paise?: unknown;
    ref?: string;
    outcome?: string;
  };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const headers: Record<string, string> = { Authorization: authorization };
  for (const name of ["x-forwarded-for", "user-agent"]) {
    const value = req.headers.get(name);
    if (value) headers[name] = value;
  }
  const asCaller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers },
    auth: { persistSession: false },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const fail = (error: { message: string; code?: string; hint?: string | null }) =>
    json({ error: error.message, code: error.hint ?? null }, statusFor(error.code));
  const testMode = Deno.env.get("PAYMENTS_TEST_MODE") === "true";

  if (body.action === "create_order") {
    if (!body.purpose || !PURPOSES.has(body.purpose))
      return json({ error: "Pick what to pay for" }, 400);
    const p: Record<string, unknown> = { purpose: body.purpose };
    if (body.purpose === "advance" || body.purpose === "balance") {
      if (typeof body.booking_ref !== "string" || !REF.test(body.booking_ref))
        return json({ error: "Bad booking" }, 400);
      p.booking_ref = body.booking_ref;
    }
    if (body.purpose === "invoices") {
      const ids = body.invoice_ids;
      if (
        !Array.isArray(ids) ||
        ids.length === 0 ||
        ids.length > 50 ||
        !ids.every((id) => typeof id === "string" && UUID.test(id))
      )
        return json({ error: "Pick invoices to pay" }, 400);
      p.invoice_ids = ids;
    }
    if (body.purpose === "wallet") {
      if (typeof body.amount_paise !== "number" || !Number.isSafeInteger(body.amount_paise))
        return json({ error: "Enter an amount" }, 400);
      p.amount_paise = body.amount_paise;
    }
    const { data, error } = await asCaller.rpc("portal_create_payment_order", { p });
    if (error) return fail(error);
    const order = data as Order;
    if (order.provider === "test") {
      if (!testMode)
        return json({ error: "Test payments are switched off here", code: "payments_off" }, 409);
      return json({ ...order, checkout: { mode: "test" } });
    }
    // A real provider's checkout goes here once the client chooses one.
    return json({ error: "The payment provider is not connected yet", code: "payments_off" }, 501);
  }

  if (body.action === "test_result") {
    if (!testMode)
      return json({ error: "Test payments are switched off here", code: "payments_off" }, 409);
    if (typeof body.ref !== "string" || !REF.test(body.ref))
      return json({ error: "Bad payment" }, 400);
    if (body.outcome !== "success" && body.outcome !== "failure")
      return json({ error: "Bad outcome" }, 400);
    const { data, error } = await asCaller.rpc("portal_payment_order", { p_ref: body.ref });
    if (error) return fail(error);
    const order = data as Order;
    if (!order.test_mode) return json({ error: "Not a test payment" }, 409);
    if (order.status !== "created")
      return json({ error: "This payment is already finished", code: "invalid_state" }, 409);
    const result =
      body.outcome === "success"
        ? await admin.rpc("svc_payment_result", {
            p_order_ref: order.ref,
            p_provider: "test",
            p_status: "captured",
            p_provider_payment_id: testId("TESTPAY"),
            p_amount_paise: order.amount_paise,
            p_method: "test",
          })
        : await admin.rpc("svc_payment_result", {
            p_order_ref: order.ref,
            p_provider: "test",
            p_status: "failed",
            p_failure: "Test payment declined",
          });
    if (result.error) return fail(result.error);
    return json(result.data);
  }

  if (body.action === "test_bank_transfer") {
    if (!testMode)
      return json({ error: "Test payments are switched off here", code: "payments_off" }, 409);
    const amount = body.amount_paise;
    if (
      typeof amount !== "number" ||
      !Number.isSafeInteger(amount) ||
      amount < 100 ||
      amount > 100_000_000
    )
      return json({ error: "Enter an amount up to Rs 10,00,000" }, 400);
    const { data, error } = await asCaller.rpc("portal_virtual_account");
    if (error) return fail(error);
    const account = data as { available: boolean; account_number?: string; is_sample?: boolean };
    if (!account.available || !account.is_sample || !account.account_number)
      return json({ error: "Test transfers need a sample account number" }, 409);
    const result = await admin.rpc("svc_bank_credit", {
      p: {
        provider: "test",
        utr: testId("TESTUTR"),
        account_number: account.account_number,
        amount_paise: amount,
        mode: "imps",
        payer_name: "Test transfer",
      },
    });
    if (result.error) return fail(result.error);
    return json(result.data);
  }

  return json({ error: "Unknown action" }, 400);
});
