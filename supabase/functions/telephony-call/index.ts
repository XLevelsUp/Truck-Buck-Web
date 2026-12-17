// Places and ends phone calls for the console (phase 7 F5).
//
// POST, with Authorization: Bearer <user JWT>:
//   { target, id, booking_id? }  starts a call   -> { call_id }
//   { end: <call_id> }           ends my call    -> { ok: true }
//
// Security:
//   * ops_start_call and ops_can_end_call run with the caller's token, so
//     permissions, one call at a time and the outcome rule are checked in the
//     database.
//   * Both phone numbers are read here with the service role
//     (svc_call_to_place) and go only to the provider, never to the caller.
//   * COMMS_ALLOWLIST limits real calls to test numbers on staging.
import { createClient } from "jsr:@supabase/supabase-js@2";

import { blockedByAllowlist } from "../_shared/comms/allowlist.ts";
import { telephonyProvider } from "../_shared/comms/telephony.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in first" }, 401);

  let body: { target?: string; id?: string; booking_id?: string | null; end?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  // Keep the browser's IP (IP allowlist) and agent on the caller's requests.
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
  const provider = telephonyProvider();

  // ---- End my call. -------------------------------------------------------------------------
  if (body.end !== undefined) {
    if (!UUID.test(body.end)) return json({ error: "Unknown call" }, 400);
    const { data: mine } = await asCaller.rpc("ops_can_end_call", { p_call: body.end });
    if (mine !== true) return json({ error: "This call has already ended" }, 409);
    const { data: row } = await admin
      .from("call_sessions")
      .select("provider_ref")
      .eq("id", body.end)
      .single<{ provider_ref: string | null }>();
    const result = await provider.hangUp(row?.provider_ref ?? null);
    if ("error" in result) return json({ error: result.error }, 502);
    if (result.ended) {
      const { error } = await admin.rpc("svc_call_event", { p_event: "ended", p_call: body.end });
      if (error) return json({ error: "The end of the call was not recorded" }, 500);
    }
    return json({ ok: true });
  }

  // ---- Start one. ---------------------------------------------------------------------------
  if (!body.target || !body.id || !UUID.test(body.id)) {
    return json({ error: "target and id are required" }, 400);
  }
  const { data: callId, error: startError } = await asCaller.rpc("ops_start_call", {
    p_target: body.target,
    p_id: body.id,
    p_booking: body.booking_id ?? null,
  });
  if (startError || !callId) {
    return json(
      { error: startError?.message ?? "The call was not started", hint: startError?.hint },
      startError?.code === "42501" ? 403 : 409,
    );
  }

  const fail = async (message: string, status: number) => {
    await admin.rpc("svc_call_event", { p_event: "ended", p_call: callId, p_reason: "failed" });
    return json({ error: message }, status);
  };
  const { data: numbers, error: numbersError } = await admin
    .rpc("svc_call_to_place", { p_call: callId, p_provider: provider.name })
    .maybeSingle<{ agent_e164: string | null; customer_e164: string | null }>();
  if (numbersError || !numbers?.agent_e164 || !numbers.customer_e164) {
    return await fail("There is no number to call", 409);
  }
  if (blockedByAllowlist(numbers.customer_e164, provider.name)) {
    return await fail("This number is not on the test allowlist (COMMS_ALLOWLIST)", 409);
  }

  const placed = await provider
    .connect({ id: callId, agent: numbers.agent_e164, customer: numbers.customer_e164 })
    .catch(() => ({ error: "The phone provider did not answer" }));
  if ("error" in placed) return await fail(placed.error, 502);
  await admin.rpc("svc_call_event", {
    p_event: "placed",
    p_call: callId,
    p_provider: provider.name,
    p_ref: placed.ref,
  });
  if ("answered" in placed && placed.answered) {
    await admin.rpc("svc_call_event", { p_event: "answered", p_call: callId });
  }
  return json({ call_id: callId });
});
