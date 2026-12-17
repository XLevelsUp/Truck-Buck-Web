// What the phone provider tells us about calls (phase 7 F5).
//
// POST, one event in our own shape (a real adapter translates the provider's):
//   { event: "incoming", ref, from, to?, agent?, language? }
//        -> { call_id, agent } : the agent's number to connect, null when nobody is free
//   { event: "answered" | "ended" | "recording", ref, at?, reason? }
//
// Security:
//   * Every request must carry X-Signature-256, an HMAC-SHA256 of the raw
//     body with the Vault secret `comms_webhook_secret` (the mock's key; a
//     real provider's check goes in its adapter).
//   * Recording, matching and routing happen in svc_call_* (service role
//     only); repeated and late events change nothing.
//   * Recordings are fetched by the adapter with the provider's credentials,
//     never from a link in the request.
//
// verify_jwt is off: the provider has no Supabase token.
import { createClient } from "jsr:@supabase/supabase-js@2";

import { telephonyProvider } from "../_shared/comms/telephony.ts";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function validSignature(key: string, given: string, body: Uint8Array): Promise<boolean> {
  const bytes = given.match(/^[0-9a-f]{64}$/)
    ? given.match(/../g)!.map((h) => parseInt(h, 16))
    : null;
  if (!key || !bytes) return false;
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  return await crypto.subtle.verify("HMAC", cryptoKey, new Uint8Array(bytes), body);
}

const EXT: Record<string, string> = {
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
};

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );

  const raw = new Uint8Array(await req.arrayBuffer());
  const { data: secret } = await admin.rpc("svc_webhook_secret");
  const given = (req.headers.get("x-signature-256") ?? "").replace(/^sha256=/, "");
  if (!(await validSignature(typeof secret === "string" ? secret : "", given, raw))) {
    return json({ error: "Bad signature" }, 401);
  }

  let e: Record<string, unknown>;
  try {
    e = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const text = (key: string) => (typeof e[key] === "string" ? (e[key] as string) : null);
  const ref = text("ref");
  const event = text("event");
  if (!ref) return json({ error: "ref is required" }, 400);
  const provider = telephonyProvider();

  if (event === "incoming") {
    const { data, error } = await admin.rpc("svc_call_incoming", {
      p_provider: provider.name,
      p_ref: ref,
      p_from: text("from"),
      p_to: text("to"),
      p_agent: text("agent"),
      p_language: text("language"),
    });
    if (error) {
      console.error("[telephony-webhook] incoming failed", ref, error.message);
      return json({ error: "not recorded" }, 500);
    }
    const call = data as { call_id: string; agent_e164: string | null };
    return json({ call_id: call.call_id, agent: call.agent_e164 });
  }

  let recordingPath: string | null = null;
  if (event === "recording") {
    const file = await provider.fetchRecording(ref);
    const ext = file && EXT[file.mime];
    if (!file || !ext) return json({ ok: true, state: null });
    const path = `${new Date().toISOString().slice(0, 10)}/${ref.replace(/[^A-Za-z0-9_.-]/g, "_")}.${ext}`;
    const { error } = await admin.storage
      .from("call-recordings")
      .upload(path, file.bytes, { contentType: file.mime, upsert: true });
    if (error) return json({ error: "recording not stored" }, 500);
    recordingPath = `call-recordings/${path}`;
  } else if (event !== "answered" && event !== "ended") {
    return json({ error: "Unknown event" }, 400);
  }

  const at = text("at");
  const { data: state, error } = await admin.rpc("svc_call_event", {
    p_event: event,
    p_provider: provider.name,
    p_ref: ref,
    p_at: at && !Number.isNaN(Date.parse(at)) ? at : new Date().toISOString(),
    p_reason: text("reason"),
    p_recording_path: recordingPath,
  });
  if (error) {
    console.error("[telephony-webhook] event failed", ref, error.message);
    return json({ error: "not recorded" }, 500);
  }
  return json({ ok: true, state });
});
