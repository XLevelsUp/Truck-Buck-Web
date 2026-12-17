// WhatsApp webhook for the communication hub (phase 7 F2).
//
// GET:  Meta's subscription handshake (hub.verify_token = WHATSAPP_VERIFY_TOKEN).
// POST: messages and delivery statuses, in Meta's Cloud API shape.
//
// Security:
//   * Every POST must carry X-Hub-Signature-256, an HMAC-SHA256 of the raw
//     body. With WHATSAPP_PROVIDER=meta the key is WHATSAPP_APP_SECRET (set by
//     Meta); otherwise (mock) it is the Vault secret `comms_webhook_secret`,
//     so tests can post signed messages without a Meta account.
//   * Recording and routing happen in svc_ingest_whatsapp and
//     svc_update_delivery_status (service role only). Duplicates are ignored
//     there on the provider's message id.
//   * Media is downloaded from Meta with the server token into the private
//     bucket `inbound-media`; staff open it through document-url (audited).
//
// verify_jwt is off: Meta does not send a Supabase token. Always answers 200
// to a correctly signed POST, so Meta does not retry what was recorded.
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";

const GRAPH_VERSION = "v21.0";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

async function hmacHex(key: string, body: Uint8Array): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, body));
  return Array.from(mac, (b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

interface MetaMessage {
  from: string;
  id: string;
  timestamp?: string;
  type: string;
  context?: { id?: string };
  text?: { body?: string };
  button?: { text?: string; payload?: string };
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  image?: MetaMedia;
  document?: MetaMedia;
  audio?: MetaMedia;
  video?: MetaMedia;
}
interface MetaMedia {
  id: string;
  mime_type?: string;
  filename?: string;
  caption?: string;
}
interface MetaStatus {
  id: string;
  status: string;
  timestamp?: string;
  errors?: { code?: number; title?: string; message?: string }[];
}

const EXT: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/aac": "aac",
  "audio/mp4": "m4a",
  "video/mp4": "mp4",
};

/** Text the routing understands: typed text, a button's label, or "lat,lng" for a location. */
function messageText(m: MetaMessage): string | null {
  if (m.text?.body) return m.text.body;
  if (m.button?.text) return m.button.text;
  if (m.interactive?.button_reply?.title) return m.interactive.button_reply.title;
  if (m.interactive?.list_reply?.title) return m.interactive.list_reply.title;
  if (m.location) return `${m.location.latitude},${m.location.longitude}`;
  const media = m.image ?? m.document ?? m.video;
  return media?.caption ?? null;
}

/** Copies a Meta media file into inbound-media. Returns null when it cannot (mock, too big, failed). */
async function storeMedia(
  admin: SupabaseClient,
  m: MetaMessage,
): Promise<{ path: string; mime_type: string; kind: string } | null> {
  const media = m.image ?? m.document ?? m.audio ?? m.video;
  const token = Deno.env.get("WHATSAPP_CLOUD_TOKEN");
  if (!media || !token || Deno.env.get("WHATSAPP_PROVIDER") !== "meta") return null;
  try {
    const meta = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${media.id}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    }).then((r) => r.json() as Promise<{ url?: string; mime_type?: string; file_size?: number }>);
    if (!meta.url || (meta.file_size ?? 0) > 16 * 1024 * 1024) return null;
    const file = await fetch(meta.url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!file.ok) return null;
    const mime = meta.mime_type ?? media.mime_type ?? "application/octet-stream";
    const ext = EXT[mime.split(";")[0]!.trim()];
    if (!ext) return null;
    const path = `${new Date().toISOString().slice(0, 10)}/${m.id.replace(/[^A-Za-z0-9_.-]/g, "_")}.${ext}`;
    const { error } = await admin.storage
      .from("inbound-media")
      .upload(path, new Uint8Array(await file.arrayBuffer()), { contentType: mime, upsert: true });
    if (error) return null;
    return { path: `inbound-media/${path}`, mime_type: mime, kind: m.type };
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const provider = Deno.env.get("WHATSAPP_PROVIDER") === "meta" ? "meta" : "mock";

  // ---- Meta's subscription handshake. -------------------------------------------------------
  if (req.method === "GET") {
    const verify = Deno.env.get("WHATSAPP_VERIFY_TOKEN") ?? "";
    if (
      verify &&
      url.searchParams.get("hub.mode") === "subscribe" &&
      safeEqual(url.searchParams.get("hub.verify_token") ?? "", verify)
    ) {
      return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
    }
    return new Response("Forbidden", { status: 403 });
  }
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    {
      auth: { persistSession: false },
    },
  );

  // ---- Signature. ---------------------------------------------------------------------------
  const raw = new Uint8Array(await req.arrayBuffer());
  let key = provider === "meta" ? (Deno.env.get("WHATSAPP_APP_SECRET") ?? "") : "";
  if (provider === "mock") {
    const { data } = await admin.rpc("svc_webhook_secret");
    key = typeof data === "string" ? data : "";
  }
  const given = (req.headers.get("x-hub-signature-256") ?? "").replace(/^sha256=/, "");
  if (!key || !given || !safeEqual(given, await hmacHex(key, raw))) {
    return json({ error: "Bad signature" }, 401);
  }

  let payload: {
    entry?: {
      changes?: {
        value?: {
          metadata?: { phone_number_id?: string };
          messages?: MetaMessage[];
          statuses?: MetaStatus[];
        };
      }[];
    }[];
  };
  try {
    payload = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }

  const results: { id: string; routed?: string; status?: string | null; error?: string }[] = [];
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      const phoneNumberId = value.metadata?.phone_number_id ?? null;

      for (const m of value.messages ?? []) {
        const media = await storeMedia(admin, m);
        const { data, error } = await admin.rpc("svc_ingest_whatsapp", {
          p_provider: provider,
          p_phone_number_id: phoneNumberId,
          p_from: m.from,
          p_msg_id: m.id,
          p_text: messageText(m),
          p_media: media,
          p_context_id: m.context?.id ?? null,
          p_at: m.timestamp
            ? new Date(Number(m.timestamp) * 1000).toISOString()
            : new Date().toISOString(),
        });
        if (error) console.error("[whatsapp-webhook] ingest failed", m.id, error.message);
        results.push({
          id: m.id,
          ...(error
            ? { error: "not recorded" }
            : { routed: (data as { routed?: string })?.routed }),
        });
      }

      for (const s of (value.statuses ?? []).filter((x) =>
        ["sent", "delivered", "read", "failed"].includes(x.status),
      )) {
        const e = s.errors?.[0];
        const { data, error } = await admin.rpc("svc_update_delivery_status", {
          p_provider: provider,
          p_ref: s.id,
          p_status: s.status,
          p_error: e ? [e.code, e.title ?? e.message].filter(Boolean).join(": ") : null,
          p_at: s.timestamp
            ? new Date(Number(s.timestamp) * 1000).toISOString()
            : new Date().toISOString(),
        });
        if (error) console.error("[whatsapp-webhook] status failed", s.id, error.message);
        results.push({
          id: s.id,
          ...(error ? { error: "not recorded" } : { status: data as string | null }),
        });
      }
    }
  }
  return json({ ok: true, results });
});
