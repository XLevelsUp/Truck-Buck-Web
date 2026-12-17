// Sends a quote: marks it sent, queues the WhatsApp template and renders the PDF.
//
// POST { quote_id, fare_paise } with Authorization: Bearer <user JWT>.
//
//   1. ops_prepare_quote_send runs as the caller: checks quotes.edit and the
//      fare floor (or an approved request), marks the quote sent and queues
//      the `quote_sent` WhatsApp message (delivered by the phase 7 hub, which
//      attaches the PDF from the path it returns).
//   2. The PDF is drawn here and stored in the private `quote-pdfs` bucket
//      with the service role. Staff have no storage policy on that bucket.
//   3. Returns a 10-minute signed URL so the agent can open or download it.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { PDFDocument, rgb, StandardFonts } from "npm:pdf-lib@1.17.1";

const EXPIRES_IN_SECONDS = 600;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Brand colours as RGB fractions (logo orange, brand blue, ink).
const ORANGE = rgb(252 / 255, 134 / 255, 3 / 255);
const BLUE = rgb(31 / 255, 58 / 255, 138 / 255);
const INK = rgb(0.1, 0.1, 0.1);
const MUTED = rgb(0.4, 0.4, 0.4);

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/** The standard PDF fonts cover Latin only: drop anything else (names in Tamil or Hindi). */
const latin = (value: unknown) =>
  String(value ?? "")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const inr = (paise: number) =>
  "Rs " +
  new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(paise / 100));

const ist = (iso: unknown) =>
  iso
    ? new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(String(iso)))
    : "";

interface Prepared {
  ref: string;
  path: string;
  shipper_name: string | null;
  truck_type: string | null;
  pickup: string | null;
  drop: string | null;
  pickup_at: string | null;
  distance_km: number | null;
  fare_paise: number;
  gst_pct: number | null;
  valid_until: string | null;
  created_at: string;
}

async function renderPdf(q: Prepared): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`TruckBuck quote ${q.ref}`);
  doc.setAuthor("TruckBuck");
  const page = doc.addPage([595.28, 841.89]); // A4
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const left = 56;
  let y = 780;

  page.drawText("TRUCK", { x: left, y, size: 26, font: bold, color: INK });
  page.drawText("BUCK", {
    x: left + bold.widthOfTextAtSize("TRUCK ", 26),
    y,
    size: 26,
    font: bold,
    color: ORANGE,
  });
  page.drawText("Quotation", { x: 420, y: y + 4, size: 18, font: bold, color: BLUE });
  y -= 22;
  page.drawText(`${q.ref}  |  ${ist(q.created_at)} IST`, {
    x: left,
    y,
    size: 10,
    font,
    color: MUTED,
  });
  y -= 36;

  const gstPct = Number(q.gst_pct ?? 0);
  const gst = Math.round((q.fare_paise * gstPct) / 100);
  const rows: [string, string][] = [
    ["Prepared for", latin(q.shipper_name) || "Shipper"],
    ["Pickup", latin(q.pickup)],
    ["Drop", latin(q.drop)],
    ["Pickup date", `${ist(q.pickup_at)} IST`],
    ["Truck", latin(q.truck_type)],
    ["Distance", q.distance_km ? `${q.distance_km} km (approx.)` : ""],
  ];
  for (const [label, value] of rows) {
    page.drawText(label, { x: left, y, size: 11, font, color: MUTED });
    // Long addresses wrap at ~70 characters.
    const lines = value.match(/.{1,70}(\s|$)/g) ?? [value];
    for (const line of lines) {
      page.drawText(line.trim(), { x: left + 120, y, size: 11, font, color: INK });
      y -= 16;
    }
    y -= 4;
  }

  y -= 16;
  page.drawRectangle({
    x: left - 8,
    y: y - 70,
    width: 595.28 - 2 * (left - 8),
    height: 88,
    color: rgb(0.96, 0.96, 0.97),
  });
  const money: [string, string, boolean][] = [
    ["Freight", inr(q.fare_paise), false],
    [`GST (${gstPct}%)`, inr(gst), false],
    ["Total", inr(q.fare_paise + gst), true],
  ];
  for (const [label, value, strong] of money) {
    const f = strong ? bold : font;
    const size = strong ? 14 : 11;
    page.drawText(label, { x: left, y, size, font: f, color: INK });
    page.drawText(value, {
      x: 595.28 - left - f.widthOfTextAtSize(value, size),
      y,
      size,
      font: f,
      color: INK,
    });
    y -= 24;
  }

  y -= 30;
  const notes = [
    `Valid until ${ist(q.valid_until)} IST.`,
    "Includes the truck, driver, fuel and tolls on the agreed route.",
    "Excludes loading and unloading labour, detention beyond free time and permits not listed.",
    "Reply YES on WhatsApp or tell your TruckBuck agent to confirm the booking.",
  ];
  for (const note of notes) {
    page.drawText(note, { x: left, y, size: 10, font, color: MUTED });
    y -= 15;
  }
  page.drawText("TruckBuck  |  truckbuck.in", { x: left, y: 40, size: 9, font, color: MUTED });
  return await doc.save();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in first" }, 401);

  let body: { quote_id?: string; fare_paise?: number };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  if (!body.quote_id || !UUID.test(body.quote_id))
    return json({ error: "quote_id is required" }, 400);
  const fare = Number(body.fare_paise);
  if (!Number.isInteger(fare) || fare <= 0)
    return json({ error: "fare_paise must be a positive integer" }, 400);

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
  const { data, error } = await asCaller.rpc("ops_prepare_quote_send", {
    p_quote: body.quote_id,
    p_fare: fare,
  });
  if (error) return json({ error: error.message, hint: error.hint ?? null }, 403);
  const prepared = data as Prepared;

  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  const pdf = await renderPdf(prepared);
  const { error: uploadError } = await admin.storage
    .from("quote-pdfs")
    .upload(prepared.path, pdf, { contentType: "application/pdf", upsert: true });
  if (uploadError) return json({ error: "Quote saved, but the PDF could not be stored" }, 500);
  const { data: signed } = await admin.storage
    .from("quote-pdfs")
    .createSignedUrl(prepared.path, EXPIRES_IN_SECONDS, { download: `${prepared.ref}.pdf` });

  return json({
    ref: prepared.ref,
    url: signed?.signedUrl ?? null,
    expires_in: EXPIRES_IN_SECONDS,
  });
});
