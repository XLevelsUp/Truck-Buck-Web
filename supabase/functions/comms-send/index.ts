// Sender for the communication hub (phase 7): sends queued WhatsApp and SMS.
//
// Two callers:
//   * pg_cron, every minute (app.kick_comms_sender), with the x-cron-secret
//     header holding the Vault secret `comms_cron_secret` (checked by
//     svc_cron_secret_ok): drains up to 25 due messages.
//   * The console, with the staff member's token and { interaction_id }:
//     sends that one message now. The caller must be allowed to send it
//     (ops_can_send_message runs under their token, so RLS and permissions
//     apply).
//
// Security:
//   * Only this function, with the service role, reads recipients' numbers
//     (svc_claim_outbox). They are never returned to the caller.
//   * Media goes to the provider as a 10-minute signed link.
//   * COMMS_ALLOWLIST limits real sends to test numbers on staging.
//
// verify_jwt is off because cron calls without a user token; the function
// checks the cron secret or the caller's token itself.
import { createClient } from "jsr:@supabase/supabase-js@2";

import {
  blockedByAllowlist,
  type Lang,
  type SendResult,
  smsProvider,
  whatsappProvider,
} from "../_shared/comms/providers.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Claimed {
  id: string;
  channel: "whatsapp" | "sms";
  template_key: string | null;
  language: Lang | null;
  body: string | null;
  params: string[] | null;
  provider_template: string | null;
  template_status: string | null;
  to_e164: string | null;
  media_path: string | null;
  attempts: number;
  /** Written by an agent in the inbox (no template); `body` is the text itself. */
  free_text: boolean;
}

/** What ops_send_message stores when only a file was sent. */
const ATTACHMENT_ONLY = "(attachment)";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  // ---- Who is asking. ----------------------------------------------------------------------
  const givenSecret = req.headers.get("x-cron-secret") ?? "";
  let oneId: string | null = null;

  if (givenSecret) {
    const { data: ok } = await admin.rpc("svc_cron_secret_ok", { p_secret: givenSecret });
    if (ok !== true) return json({ error: "Forbidden" }, 403);
  } else {
    const authorization = req.headers.get("Authorization");
    if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in first" }, 401);
    let body: { interaction_id?: string };
    try {
      body = await req.json();
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    if (!body.interaction_id || !UUID.test(body.interaction_id)) {
      return json({ error: "interaction_id is required" }, 400);
    }
    const asCaller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false },
    });
    const { data: allowed, error } = await asCaller.rpc("ops_can_send_message", {
      p_id: body.interaction_id,
    });
    if (error || allowed !== true) return json({ error: "Not found or already sent" }, 403);
    oneId = body.interaction_id;
  }

  // ---- Claim and send. ---------------------------------------------------------------------
  const { data: claimed, error: claimError } = await admin.rpc("svc_claim_outbox", {
    p_limit: oneId ? 1 : 25,
    p_id: oneId,
  });
  if (claimError) return json({ error: claimError.message }, 500);

  const whatsapp = whatsappProvider();
  const sms = smsProvider();
  const counts: Record<string, number> = { sent: 0, held: 0, failed: 0 };
  const results: { id: string; status: string }[] = [];

  for (const row of (claimed ?? []) as Claimed[]) {
    const provider = row.channel === "sms" ? sms : whatsapp;
    let result: SendResult;

    if (!row.to_e164) {
      result = { status: "held", error: "No contact number on file" };
    } else if (!row.body) {
      result = { status: "held", error: "The template could not be filled in; check its values" };
    } else if (blockedByAllowlist(row.to_e164, provider.name)) {
      result = { status: "held", error: "Not on the test allowlist (COMMS_ALLOWLIST)" };
    } else {
      let media: { url: string; fileName: string } | null = null;
      if (row.media_path) {
        const [bucket, ...rest] = row.media_path.split("/");
        const path = rest.join("/");
        const { data: signed } = await admin.storage.from(bucket).createSignedUrl(path, 600);
        if (signed)
          media = { url: signed.signedUrl, fileName: path.split("/").pop() ?? "document.pdf" };
      }
      if (row.media_path && !media) {
        result = { status: "held", error: "The attachment could not be found" };
      } else if (row.free_text) {
        const text = row.body === ATTACHMENT_ONLY ? null : row.body;
        result = await whatsapp.sendText(row.to_e164, text, media);
      } else {
        const message = {
          to: row.to_e164,
          template: row.provider_template,
          templateApproved: row.template_status === "approved",
          language: row.language ?? "en",
          params: row.params ?? [],
          body: row.body,
          media,
        };
        result =
          row.channel === "sms" ? await sms.send(message) : await whatsapp.sendTemplate(message);
      }
    }

    const { data: finalStatus, error: recordError } = await admin.rpc("svc_record_send_result", {
      p_id: row.id,
      p_status: result.status,
      p_provider: provider.name,
      p_provider_ref: result.ref ?? null,
      p_error: result.error ?? null,
    });
    if (recordError) console.error("[comms-send] record failed", row.id, recordError.message);
    counts[result.status] = (counts[result.status] ?? 0) + 1;
    results.push({ id: row.id, status: (finalStatus as string | null) ?? result.status });
  }

  return json({ ...counts, results: oneId ? results : undefined });
});
