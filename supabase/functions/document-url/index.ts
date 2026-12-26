// Returns a 10-minute signed URL for a KYC document file, a POD file, a
// WhatsApp attachment or a call recording (phase 7).
//
// Security:
//   * ops_document_access / ops_pod_file_access / ops_message_media_access /
//     ops_call_recording_access run with the caller's token: they check that the caller may see the file (verification.view or the
//     owner module's .view; trips.view for POD; interactions.listen for recordings), write a REVEAL row to the
//     audit log, and return the path.
//   * Only then is the URL signed with the service-role key (server side),
//     and only for the private buckets below. Staff have no read policy
//     on them, so a signed URL from here is the only way to open a file.
//
// POST { document_id }, { pod_file_id }, { interaction_id } or { call_id } with
// Authorization: Bearer <user JWT>.
import { createClient } from "jsr:@supabase/supabase-js@2";

const EXPIRES_IN_SECONDS = 600;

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

const BUCKETS = new Set([
  "kyc-documents",
  "pod-files",
  "inbound-media",
  "outbound-media",
  "call-recordings",
]);

/** Which database function checks, audits and returns each kind of file. */
const CHECKS = [
  { key: "call_id", rpc: "ops_call_recording_access", arg: "p_call" },
  { key: "interaction_id", rpc: "ops_message_media_access", arg: "p_id" },
  { key: "pod_file_id", rpc: "ops_pod_file_access", arg: "p_file" },
  { key: "document_id", rpc: "ops_document_access", arg: "p_document_id" },
] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in first" }, 401);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const check = CHECKS.find((c) => body[c.key] !== undefined);
  const id = check && body[check.key];
  if (!check || typeof id !== "string" || !UUID.test(id)) {
    return json({ error: "document_id, pod_file_id, interaction_id or call_id is required" }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  // Keep the browser's IP (IP allowlist, audit row) and agent on the caller's requests.
  const headers: Record<string, string> = { Authorization: authorization };
  for (const name of ["x-forwarded-for", "user-agent"]) {
    const value = req.headers.get(name);
    if (value) headers[name] = value;
  }
  const asCaller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers },
    auth: { persistSession: false },
  });
  const { data, error } = await asCaller.rpc(check.rpc, { [check.arg]: id }).maybeSingle<{
    bucket: string;
    storage_path: string;
    file_name: string | null;
    mime_type: string | null;
  }>();
  if (error || !data) {
    return json({ error: error?.message ?? "Not found or you cannot open this file" }, 403);
  }
  if (!BUCKETS.has(data.bucket)) return json({ error: "Not found" }, 404);

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const { data: signed, error: signError } = await admin.storage
    .from(data.bucket)
    .createSignedUrl(data.storage_path, EXPIRES_IN_SECONDS);
  if (signError || !signed) return json({ error: "File not found in storage" }, 404);

  return json({
    url: signed.signedUrl,
    expires_in: EXPIRES_IN_SECONDS,
    file_name: data.file_name,
    mime_type: data.mime_type,
  });
});
