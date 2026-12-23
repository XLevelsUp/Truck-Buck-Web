// Sends portal alerts to phones and browsers (FR8 parity phase 8).
//
// pg_cron calls this every minute while messages wait (app.kick_push_send) with
// the x-cron-secret header. It claims messages, encrypts each one for each of
// the person's browsers (Web Push, RFC 8291) and posts it to the browser's own
// push service. A browser that is gone (404 or 410) is forgotten.
//
// VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (a mailto: or https:
// contact) must be set; without them nothing is claimed. The public key is also
// the portal's VITE_PUSH_PUBLIC_KEY. Endpoints and keys are never logged.
//
// verify_jwt is off because cron has no user token; the secret is checked here.
import { createClient } from "jsr:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

interface Device {
  endpoint: string;
  p256dh: string;
  auth: string;
}
interface Message {
  id: string;
  title: string;
  body: string;
  link: string;
  devices: Device[];
}

const TIMEOUT_MS = 10_000;
const TTL_SECONDS = 6 * 3600;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const admin = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    { auth: { persistSession: false } },
  );
  const { data: allowed } = await admin.rpc("svc_cron_secret_ok", {
    p_secret: req.headers.get("x-cron-secret") ?? "",
  });
  if (allowed !== true) return json({ error: "Forbidden" }, 403);

  const publicKey = Deno.env.get("VAPID_PUBLIC_KEY");
  const privateKey = Deno.env.get("VAPID_PRIVATE_KEY");
  const subject = Deno.env.get("VAPID_SUBJECT");
  if (!publicKey || !privateKey || !subject) {
    return json({ error: "Push keys are not configured" }, 501);
  }

  const { data, error } = await admin.rpc("svc_claim_push", { p_limit: 50 });
  if (error) return json({ error: "Messages could not be read" }, 500);
  const messages = (data ?? []) as Message[];
  const sent: string[] = [];
  const gone: string[] = [];

  /** True when the push service took it, or never will. */
  async function deliver(message: Message, device: Device): Promise<boolean> {
    try {
      const request = webpush.generateRequestDetails(
        { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
        JSON.stringify({ title: message.title, body: message.body, link: message.link }),
        {
          TTL: TTL_SECONDS,
          vapidDetails: { subject: subject!, publicKey: publicKey!, privateKey: privateKey! },
        },
      );
      const response = await fetch(request.endpoint, {
        method: "POST",
        headers: request.headers as Record<string, string>,
        body: request.body,
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      await response.body?.cancel();
      if (response.status === 404 || response.status === 410) {
        gone.push(device.endpoint);
        return true;
      }
      return response.ok;
    } catch {
      return false;
    }
  }

  // Ten messages at a time, inside the cron timeout. A retry may repeat an alert
  // on a browser that already had it; the service worker replaces it (same tag).
  for (let i = 0; i < messages.length; i += 10) {
    await Promise.all(
      messages.slice(i, i + 10).map(async (message) => {
        const results = await Promise.all(message.devices.map((d) => deliver(message, d)));
        if (results.every(Boolean)) sent.push(message.id);
      }),
    );
  }
  const { error: saveError } = await admin.rpc("svc_finish_push", { p_sent: sent, p_gone: gone });
  if (saveError) return json({ error: "Results could not be saved" }, 500);
  const failed = messages.length - sent.length;
  if (failed) console.error(`push-send: ${failed} of ${messages.length} messages will be retried`);
  return json({ messages: messages.length, sent: sent.length, gone: gone.length });
});
