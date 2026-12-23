// Creates, updates and cancels e-way bills through a GST provider (phase 7).
//
// POST { booking_id, action: "create" | "vehicle" | "cancel", details } with
// Authorization: Bearer <staff JWT>.
//
// Security: ops_begin_eway runs as the caller, so the database checks trips.edit
// and every field, and allows one open request per booking. Only then is the
// provider asked, and only svc_finish_eway (service role) records the answer.
// Provider replies are not logged or returned.
//
// EWAY_PROVIDER has no default: without it nothing is created and staff enter
// the number by hand. "mock" makes sample bills for staging, which are marked
// as not valid on every screen and on the LR.
import { createClient } from "jsr:@supabase/supabase-js@2";

interface Details {
  vehicle_number?: string;
  distance_km?: string;
  reason?: string;
  [field: string]: string | null | undefined;
}
interface Bill {
  number: string;
  valid_until: string;
}
interface Provider {
  name: string;
  create(d: Details): Promise<Bill>;
  vehicle(number: string, d: Details): Promise<{ valid_until?: string }>;
  cancel(number: string, d: Details): Promise<void>;
}

const TIMEOUT_MS = 20_000;

/** Sample bills: numbers start with 9999, valid one day for every 200 km. */
const mock: Provider = {
  name: "mock",
  create: (d) => {
    const digits = crypto.getRandomValues(new Uint32Array(1))[0] % 100_000_000;
    const days = Math.max(1, Math.ceil(Number(d.distance_km) / 200));
    const until = new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000);
    return Promise.resolve({
      number: `9999${String(digits).padStart(8, "0")}`,
      valid_until: until.toISOString().slice(0, 10),
    });
  },
  vehicle: () => Promise.resolve({}),
  cancel: () => Promise.resolve(),
};
const PROVIDERS: Record<string, Provider> = { mock };

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function inTime<T>(work: Promise<T>): Promise<T> {
  let timer: number | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const authorization = req.headers.get("Authorization");
  if (!authorization?.startsWith("Bearer ")) return json({ error: "Sign in first" }, 401);
  let body: { booking_id?: string; action?: string; details?: Record<string, unknown> };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const { booking_id, action } = body;
  if (
    !booking_id ||
    !UUID.test(booking_id) ||
    !["create", "vehicle", "cancel"].includes(action ?? "")
  )
    return json({ error: "booking_id and action are required" }, 400);

  const provider = PROVIDERS[Deno.env.get("EWAY_PROVIDER") ?? ""];
  if (!provider) {
    return json(
      {
        error:
          "E-way bill creation is not switched on. Create it on the GST portal and add the number",
      },
      501,
    );
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const options = { auth: { persistSession: false } };
  const asCaller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    ...options,
    global: { headers: { Authorization: authorization } },
  });
  const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, options);

  const { data, error } = await asCaller.rpc("ops_begin_eway", {
    p_booking: booking_id,
    p_action: action,
    p: body.details ?? {},
  });
  if (error) {
    return json(
      { error: error.message, code: error.hint ?? null },
      error.code === "42501" ? 403 : error.code === "23514" ? 409 : 400,
    );
  }
  const request = data as {
    id: string;
    details: Details;
    eway_number: string | null;
    made_by: string | null;
  };

  let bill: Partial<Bill> = {};
  let failure: string | null = null;
  try {
    if (action === "create") {
      bill = await inTime(provider.create(request.details));
    } else if (request.made_by !== provider.name) {
      failure = "This bill was made with another provider. Change it on the GST portal.";
    } else if (action === "vehicle") {
      bill = await inTime(provider.vehicle(request.eway_number!, request.details));
    } else {
      await inTime(provider.cancel(request.eway_number!, request.details));
    }
  } catch (e) {
    console.error(`eway-bill: ${action} failed: ${e instanceof Error ? e.name : "error"}`);
    // The provider may have done it anyway, so never suggest a plain retry.
    failure = "The provider did not confirm. Check the GST portal before trying again.";
  }
  const { data: saved, error: saveError } = await admin.rpc("svc_finish_eway", {
    p_id: request.id,
    p_provider: provider.name,
    p_error: failure,
    p_number: bill.number ?? null,
    p_valid_until: bill.valid_until ?? null,
  });
  if (failure) return json({ error: failure }, 502);
  if (saveError || saved !== true) {
    return json(
      { error: "The answer could not be saved. Check the GST portal before trying again" },
      500,
    );
  }
  return json({ number: bill.number ?? null, valid_until: bill.valid_until ?? null });
});
