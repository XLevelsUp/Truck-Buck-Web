// Draws an issued invoice or credit note as a PDF, and can send it to the shipper.
//
// POST { invoice_id, send? } with Authorization: Bearer <user JWT>.
//
//   1. ops_prepare_invoice_pdf runs as the caller: checks finance.view (or
//      finance.create to send), returns the frozen figures and, with send,
//      queues the `invoice_sent` WhatsApp message.
//   2. The PDF is drawn here and stored in the private `invoice-pdfs` bucket
//      with the service role. Staff have no storage policy on that bucket.
//   3. Returns a 10-minute signed URL.
//
// Every figure comes from the database. Nothing is calculated here.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { PDFDocument, type PDFFont, rgb, StandardFonts } from "npm:pdf-lib@1.17.1";

const EXPIRES_IN_SECONDS = 600;
const BUCKET = "invoice-pdfs";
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
const RED = rgb(0.75, 0.1, 0.1);
const RULE = rgb(0.8, 0.8, 0.82);
const WIDTH = 595.28; // A4
const LEFT = 48;
const RIGHT = WIDTH - LEFT;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/** The standard PDF fonts cover Latin only: drop anything else (names in Tamil or Hindi). */
const latin = (value: unknown) =>
  String(value ?? "")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const inr = (paise: number) =>
  new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    paise / 100,
  );

/** A calendar date (no time zone), as 16 Dec 2026. */
const day = (value: string | null) =>
  value
    ? new Intl.DateTimeFormat("en-IN", {
        timeZone: "UTC",
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(new Date(`${value}T00:00:00Z`))
    : "";

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && font.widthOfTextAtSize(next, size) > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

interface Prepared {
  path: string;
  number: string;
  kind: "invoice" | "credit_note";
  date: string;
  sandbox: boolean;
  original_number: string | null;
  original_date: string | null;
  reason: string | null;
  seller: { legal_name?: string; address?: string; gstin?: string };
  buyer: { name?: string; address?: string | null; gstin?: string | null };
  mode: "forward" | "reverse";
  place: string | null;
  booking_ref: string | null;
  vehicle: string | null;
  due_on: string | null;
  lines: { description: string; sac: string | null; amount_paise: number; rate_pct: number }[];
  subtotal_paise: number;
  cgst_paise: number;
  sgst_paise: number;
  igst_paise: number;
  round_off_paise: number;
  total_paise: number;
}

async function renderPdf(d: Prepared): Promise<Uint8Array> {
  const credit = d.kind === "credit_note";
  const doc = await PDFDocument.create();
  doc.setTitle(`${credit ? "Credit note" : "Invoice"} ${d.number}`);
  doc.setAuthor(latin(d.seller.legal_name) || "TruckBuck");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  let page = doc.addPage([WIDTH, 841.89]);
  let y = 785;

  const text = (value: string, x: number, size = 10, f = font, color = INK) =>
    page.drawText(value, { x, y, size, font: f, color });
  const right = (value: string, size = 10, f = font, color = INK) =>
    text(value, RIGHT - f.widthOfTextAtSize(value, size), size, f, color);
  const rule = () =>
    page.drawLine({
      start: { x: LEFT, y },
      end: { x: RIGHT, y },
      thickness: 0.7,
      color: RULE,
    });
  /** Starts a new page when fewer than `needed` points are left. */
  const room = (needed: number) => {
    if (y > needed + 60) return;
    page = doc.addPage([WIDTH, 841.89]);
    y = 785;
  };

  if (d.sandbox) {
    text("TEST DOCUMENT - NOT A VALID TAX INVOICE", LEFT, 10, bold, RED);
    y -= 26;
  }
  text("TRUCK", LEFT, 22, bold);
  text("BUCK", LEFT + bold.widthOfTextAtSize("TRUCK ", 22), 22, bold, ORANGE);
  right(credit ? "Credit note" : "Tax invoice", 18, bold, BLUE);
  y -= 24;

  const top = y;
  const block = (title: string, x: number, lines: string[]) => {
    y = top;
    text(title, x, 9, font, MUTED);
    y -= 14;
    lines.filter(Boolean).forEach((line, i) => {
      for (const part of wrap(line, i ? font : bold, 10, 230)) {
        text(part, x, 10, i ? font : bold);
        y -= 13;
      }
    });
    return y;
  };
  const sellerEnd = block("From", LEFT, [
    latin(d.seller.legal_name),
    latin(d.seller.address),
    d.seller.gstin ? `GSTIN ${latin(d.seller.gstin)}` : "",
  ]);
  const buyerEnd = block("Bill to", 320, [
    latin(d.buyer.name) || "Shipper",
    latin(d.buyer.address),
    d.buyer.gstin ? `GSTIN ${latin(d.buyer.gstin)}` : "GSTIN not registered",
  ]);
  y = Math.min(sellerEnd, buyerEnd) - 10;
  rule();
  y -= 18;

  const facts: [string, string][] = [
    [credit ? "Credit note no." : "Invoice no.", d.number],
    ["Date", day(d.date)],
    ["Place of supply", latin(d.place)],
    ["Booking", latin(d.booking_ref)],
    ["Vehicle", latin(d.vehicle)],
    ["Against invoice", credit ? `${d.original_number ?? ""}, ${day(d.original_date)}` : ""],
    ["Reason", credit ? latin(d.reason) : ""],
    ["Due", credit ? "" : day(d.due_on)],
    ["Tax payable under reverse charge", d.mode === "reverse" ? "Yes" : "No"],
  ];
  for (const [label, value] of facts.filter(([, v]) => v)) {
    text(label, LEFT, 10, font, MUTED);
    for (const part of wrap(value, font, 10, 300)) {
      text(part, LEFT + 170);
      y -= 15;
    }
  }
  y -= 6;
  rule();
  y -= 16;

  text("Description", LEFT, 9, bold, MUTED);
  text("SAC", 360, 9, bold, MUTED);
  text("GST", 415, 9, bold, MUTED);
  right("Amount (Rs)", 9, bold, MUTED);
  y -= 18;
  for (const line of d.lines) {
    room(30);
    const parts = wrap(latin(line.description), font, 10, 300);
    parts.forEach((part, i) => {
      text(part, LEFT);
      if (i === 0) {
        text(latin(line.sac), 360);
        text(`${Number(line.rate_pct)}%`, 415);
        right(inr(line.amount_paise));
      }
      y -= 14;
    });
    y -= 4;
  }
  room(190);
  rule();
  y -= 18;

  const sums: [string, number, boolean][] = [["Taxable value", d.subtotal_paise, true]];
  if (d.cgst_paise || d.sgst_paise)
    sums.push(["CGST", d.cgst_paise, true], ["SGST", d.sgst_paise, true]);
  if (d.igst_paise) sums.push(["IGST", d.igst_paise, true]);
  sums.push(["Round-off", d.round_off_paise, d.round_off_paise !== 0]);
  for (const [label, value] of sums.filter(([, , show]) => show)) {
    text(label, 360, 10, font, MUTED);
    right(inr(value));
    y -= 16;
  }
  y -= 4;
  text(credit ? "Total credit" : "Total", 360, 13, bold);
  right(`Rs ${inr(d.total_paise)}`, 13, bold);
  y -= 34;

  const notes = [
    d.mode === "reverse"
      ? "GST on this supply is payable by the recipient under reverse charge."
      : "",
    credit ? "" : "Please quote the invoice number with your payment.",
    "This is a computer-generated document.",
  ].filter(Boolean);
  for (const note of notes) {
    text(note, LEFT, 9, font, MUTED);
    y -= 13;
  }
  for (const p of doc.getPages())
    p.drawText(`${d.number}  |  truckbuck.in`, { x: LEFT, y: 36, size: 8, font, color: MUTED });
  return await doc.save();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in first" }, 401);

  let body: { invoice_id?: string; send?: boolean };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  if (!body.invoice_id || !UUID.test(body.invoice_id))
    return json({ error: "invoice_id is required" }, 400);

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

  const prepare = (send: boolean) =>
    asCaller.rpc("ops_prepare_invoice_pdf", { p_id: body.invoice_id, p_send: send });

  // The file is stored first, so a queued message always finds its attachment.
  const { data, error } = await prepare(false);
  if (error) return json({ error: error.message, hint: error.hint ?? null }, 403);
  const prepared = data as Prepared;
  const { error: uploadError } = await admin.storage
    .from(BUCKET)
    .upload(prepared.path, await renderPdf(prepared), {
      contentType: "application/pdf",
      upsert: true,
    });
  if (uploadError) return json({ error: "The PDF could not be stored. Try again" }, 500);
  if (body.send === true) {
    const { error: sendError } = await prepare(true);
    if (sendError) return json({ error: sendError.message, hint: sendError.hint ?? null }, 403);
  }
  const { data: signed } = await admin.storage
    .from(BUCKET)
    .createSignedUrl(prepared.path, EXPIRES_IN_SECONDS, {
      download: `${prepared.number.replaceAll("/", "-")}.pdf`,
    });
  return json({
    number: prepared.number,
    sent: body.send === true,
    url: signed?.signedUrl ?? null,
    expires_in: EXPIRES_IN_SECONDS,
  });
});
