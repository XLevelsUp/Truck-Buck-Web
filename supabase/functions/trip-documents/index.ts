// Trip papers for the customer portal and the console: the LR as a PDF,
// signed links to the signed LR, e-way bill and POD files, and a signed
// upload for the customer's e-way bill.
//
// POST with Authorization: Bearer <user JWT>, one of:
//   { action: "lr_pdf", ref }            customer (portal_lr_document)
//   { action: "lr_pdf", booking_id }     staff, trips.view (ops_lr_document)
//   { action: "file", ref, kind, id? }   customer: lr_signed | eway_bill | pod_file
//   { action: "file", booking_id, kind } staff: lr_signed | eway_bill (audited)
//   { action: "eway_upload", ref, mime } customer: a signed upload into their booking's folder
//   { action: "owner_lr_pdf", ref }      truck owner (portal_owner_lr_document)
//   { action: "owner_file", ref, kind, id? }   truck owner: lr_signed | pod_file
//   { action: "owner_trip_upload", ref, kind, mime }   truck owner: lr_signed | pod
//   { action: "owner_paper_upload", owner_type, owner_id, doc_type, mime }
//                                        truck owner: a KYC paper into kyc-documents
//
// Security: every lookup runs as the caller, so the database decides who may
// see what (a customer only reaches their own company's bookings, a truck owner
// only their own trips and fleet, staff need trips.view). Only then does the
// service role sign a 10-minute URL, and only for the private buckets below.
// Nothing is priced here: an LR carries no fare.
import { createClient } from "jsr:@supabase/supabase-js@2";
import { PDFDocument, type PDFFont, rgb, StandardFonts } from "npm:pdf-lib@1.17.1";

const EXPIRES_IN_SECONDS = 600;
const BUCKET = "trip-documents";
const SIGNABLE = new Set(["trip-documents", "pod-files"]);
const KYC_BUCKET = "kyc-documents";
// Until the client approves the LR wording, every LR says it is a draft format.
const LR_TERMS_APPROVED = false;
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REF = /^[A-Za-z0-9-]{4,40}$/;
const ORANGE = rgb(252 / 255, 134 / 255, 3 / 255);
const BLUE = rgb(31 / 255, 58 / 255, 138 / 255);
const INK = rgb(0.1, 0.1, 0.1);
const MUTED = rgb(0.4, 0.4, 0.4);
const RED = rgb(0.75, 0.1, 0.1);
const RULE = rgb(0.8, 0.8, 0.82);
const WIDTH = 595.28; // A4
const HEIGHT = 841.89;
const LEFT = 48;
const RIGHT = WIDTH - LEFT;
const MID = WIDTH / 2 + 6;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

/** Postgres error codes from the portal and ops functions, as HTTP statuses. */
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

/** The standard PDF fonts cover Latin only: drop anything else (names in Tamil or Hindi). */
const latin = (value: unknown) =>
  String(value ?? "")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const day = (value: string | null | undefined) =>
  value
    ? new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(new Date(value.length === 10 ? `${value}T00:00:00+05:30` : value))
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

interface Party {
  name?: string | null;
  gstin?: string | null;
  contact?: string | null;
  address?: string | null;
  city?: string | null;
}
interface LrDocument {
  number: string;
  issued_at: string;
  path: string;
  details: {
    booking_ref?: string;
    consignor?: Party;
    consignee?: Party;
    from_city?: string | null;
    to_city?: string | null;
    material?: string | null;
    weight_tonnes?: number | null;
    packages?: number | null;
    truck_type?: string | null;
    vehicle_number?: string | null;
    driver?: string | null;
    pickup_date?: string | null;
    eway_bill_number?: string | null;
  };
}

async function renderLr(lr: LrDocument): Promise<Uint8Array> {
  const d = lr.details;
  const doc = await PDFDocument.create();
  doc.setTitle(`Lorry receipt ${lr.number}`);
  doc.setAuthor("TruckBuck");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const page = doc.addPage([WIDTH, HEIGHT]);
  let y = 785;

  const text = (value: string, x: number, size = 10, f = font, color = INK) =>
    page.drawText(value, { x, y, size, font: f, color });
  const right = (value: string, size = 10, f = font, color = INK) =>
    text(value, RIGHT - f.widthOfTextAtSize(value, size), size, f, color);
  const rule = () =>
    page.drawLine({ start: { x: LEFT, y }, end: { x: RIGHT, y }, thickness: 0.7, color: RULE });

  if (!LR_TERMS_APPROVED) {
    text("DRAFT LR FORMAT - WORDING AWAITING APPROVAL", LEFT, 9, bold, RED);
    y -= 22;
  }
  text("TRUCK", LEFT, 22, bold);
  text("BUCK", LEFT + bold.widthOfTextAtSize("TRUCK ", 22), 22, bold, ORANGE);
  right("Lorry receipt", 18, bold, BLUE);
  y -= 22;
  right(`LR no. ${latin(lr.number)}`, 11, bold);
  y -= 15;
  right(`Date ${day(d.pickup_date ?? lr.issued_at)}`, 10);
  y -= 15;
  right(`Booking ${latin(d.booking_ref)}`, 10, font, MUTED);
  y -= 18;
  rule();
  y -= 22;

  // Consignor and consignee side by side.
  const party = (title: string, p: Party | undefined, x: number, top: number) => {
    let py = top;
    page.drawText(title, { x, y: py, size: 9, font: bold, color: MUTED });
    py -= 15;
    const lines = [
      latin(p?.name),
      latin(p?.contact),
      ...wrap(latin(p?.address), font, 10, MID - LEFT - 20),
      latin(p?.city),
      p?.gstin ? `GSTIN ${latin(p.gstin)}` : "",
    ].filter(Boolean);
    for (const line of lines) {
      page.drawText(line, { x, y: py, size: 10, font, color: INK });
      py -= 13;
    }
    return py;
  };
  const top = y;
  const leftEnd = party("CONSIGNOR (FROM)", d.consignor, LEFT, top);
  const rightEnd = party("CONSIGNEE (TO)", d.consignee, MID, top);
  y = Math.min(leftEnd, rightEnd) - 10;
  rule();
  y -= 20;

  const rows: [string, string][] = [
    ["Route", `${latin(d.from_city)} to ${latin(d.to_city)}`],
    ["Vehicle", `${latin(d.vehicle_number)}${d.truck_type ? `  (${latin(d.truck_type)})` : ""}`],
    ["Driver", latin(d.driver)],
    ["Goods", latin(d.material)],
    ["Packages", d.packages == null ? "" : String(d.packages)],
    ["Weight", d.weight_tonnes == null ? "" : `${d.weight_tonnes} tonnes`],
    ["E-way bill", latin(d.eway_bill_number)],
    ["Freight", "As agreed in the booking"],
  ];
  for (const [label, value] of rows) {
    text(label, LEFT, 10, bold, MUTED);
    text(value || "-", LEFT + 110, 10);
    y -= 17;
  }
  y -= 6;
  rule();
  y -= 18;
  for (const line of wrap(
    "Goods are carried under TruckBuck's terms of carriage. Check the packages and seals at delivery and write any shortage or damage on this receipt before signing.",
    font,
    9,
    RIGHT - LEFT,
  )) {
    text(line, LEFT, 9, font, MUTED);
    y -= 12;
  }

  // Signature boxes.
  y -= 60;
  const boxWidth = (RIGHT - LEFT - 24) / 3;
  ["Consignor", "Driver", "For TruckBuck"].forEach((label, index) => {
    const x = LEFT + index * (boxWidth + 12);
    page.drawLine({ start: { x, y }, end: { x: x + boxWidth, y }, thickness: 0.7, color: INK });
    page.drawText(label, { x, y: y - 13, size: 9, font, color: MUTED });
  });

  page.drawText(`${latin(lr.number)}  |  truckbuck.in`, {
    x: LEFT,
    y: 36,
    size: 8,
    font,
    color: MUTED,
  });
  return await doc.save();
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in first" }, 401);

  let body: {
    action?: string;
    ref?: string;
    booking_id?: string;
    kind?: string;
    id?: string;
    mime?: string;
    owner_type?: string;
    owner_id?: string;
    doc_type?: string;
  };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const byRef = typeof body.ref === "string" && REF.test(body.ref);
  const byBooking = typeof body.booking_id === "string" && UUID.test(body.booking_id);
  const isOwner = typeof body.action === "string" && body.action.startsWith("owner_");
  if (body.action === "owner_paper_upload") {
    if (!(typeof body.owner_id === "string" && UUID.test(body.owner_id)))
      return json({ error: "Bad owner id" }, 400);
  } else if (isOwner ? !byRef || byBooking : byRef === byBooking) {
    return json({ error: isOwner ? "Give ref" : "Give ref or booking_id" }, 400);
  }
  if (body.id !== undefined && !(typeof body.id === "string" && UUID.test(body.id)))
    return json({ error: "Bad file id" }, 400);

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

  if (body.action === "lr_pdf" || body.action === "owner_lr_pdf") {
    const { data, error } =
      body.action === "owner_lr_pdf"
        ? await asCaller.rpc("portal_owner_lr_document", { p_ref: body.ref })
        : byRef
          ? await asCaller.rpc("portal_lr_document", { p_ref: body.ref })
          : await asCaller.rpc("ops_lr_document", { p_booking: body.booking_id });
    if (error) return fail(error);
    const lr = data as LrDocument;
    const { error: uploadError } = await admin.storage
      .from(BUCKET)
      .upload(lr.path, await renderLr(lr), { contentType: "application/pdf", upsert: true });
    if (uploadError) return json({ error: "The LR could not be stored. Try again" }, 500);
    const { data: signed } = await admin.storage
      .from(BUCKET)
      .createSignedUrl(lr.path, EXPIRES_IN_SECONDS, { download: `${lr.number}.pdf` });
    return json({
      number: lr.number,
      url: signed?.signedUrl ?? null,
      expires_in: EXPIRES_IN_SECONDS,
    });
  }

  if (body.action === "file" || body.action === "owner_file") {
    const kinds = isOwner
      ? ["lr_signed", "pod_file"]
      : byRef
        ? ["lr_signed", "eway_bill", "pod_file"]
        : ["lr_signed", "eway_bill"];
    if (!body.kind || !kinds.includes(body.kind)) return json({ error: "Unknown file kind" }, 400);
    const { data, error } = isOwner
      ? await asCaller.rpc("portal_owner_trip_file", {
          p_ref: body.ref,
          p_kind: body.kind,
          p_id: body.id ?? null,
        })
      : byRef
        ? await asCaller.rpc("portal_document_file", {
            p_ref: body.ref,
            p_kind: body.kind,
            p_id: body.id ?? null,
          })
        : await asCaller.rpc("ops_trip_document_file", {
            p_booking: body.booking_id,
            p_kind: body.kind,
          });
    if (error) return fail(error);
    const file = data as { bucket: string; path: string; name: string };
    if (!SIGNABLE.has(file.bucket)) return json({ error: "Not found" }, 404);
    const extension = file.path.split(".").pop() ?? "";
    const { data: signed } = await admin.storage
      .from(file.bucket)
      .createSignedUrl(file.path, EXPIRES_IN_SECONDS, {
        download: file.name.includes(".") ? file.name : `${file.name}.${extension}`,
      });
    if (!signed?.signedUrl) return json({ error: "The file could not be opened. Try again" }, 500);
    return json({ url: signed.signedUrl, expires_in: EXPIRES_IN_SECONDS });
  }

  if (body.action === "eway_upload") {
    if (!byRef) return json({ error: "Staff upload in the console" }, 400);
    const { data, error } = await asCaller.rpc("portal_eway_upload_path", {
      p_ref: body.ref,
      p_mime: body.mime ?? "",
    });
    if (error) return fail(error);
    const path = data as string;
    const { data: signed, error: signError } = await admin.storage
      .from(BUCKET)
      .createSignedUploadUrl(path);
    if (signError || !signed) return json({ error: "The upload could not start. Try again" }, 500);
    return json({ path, token: signed.token });
  }

  if (body.action === "owner_trip_upload") {
    if (body.kind !== "lr_signed" && body.kind !== "pod")
      return json({ error: "Unknown upload" }, 400);
    const { data, error } = await asCaller.rpc("portal_owner_trip_upload_path", {
      p_ref: body.ref,
      p_kind: body.kind,
      p_mime: body.mime ?? "",
    });
    if (error) return fail(error);
    const target = data as { bucket: string; path: string };
    if (!SIGNABLE.has(target.bucket)) return json({ error: "Not found" }, 404);
    const { data: signed, error: signError } = await admin.storage
      .from(target.bucket)
      .createSignedUploadUrl(target.path);
    if (signError || !signed) return json({ error: "The upload could not start. Try again" }, 500);
    return json({ bucket: target.bucket, path: target.path, token: signed.token });
  }

  if (body.action === "owner_paper_upload") {
    const { data, error } = await asCaller.rpc("portal_owner_paper_path", {
      p_owner_type: body.owner_type ?? "",
      p_owner_id: body.owner_id,
      p_doc_type: body.doc_type ?? "",
      p_mime: body.mime ?? "",
    });
    if (error) return fail(error);
    const path = data as string;
    const { data: signed, error: signError } = await admin.storage
      .from(KYC_BUCKET)
      .createSignedUploadUrl(path);
    if (signError || !signed) return json({ error: "The upload could not start. Try again" }, 500);
    return json({ bucket: KYC_BUCKET, path, token: signed.token });
  }

  return json({ error: "Unknown action" }, 400);
});
