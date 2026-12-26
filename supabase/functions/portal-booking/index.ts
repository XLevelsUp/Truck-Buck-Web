// Customer portal: price a trip and request a booking (apps/portal).
//
// POST with Authorization: Bearer <customer JWT>, body { action, ... }:
//   price   { from, to, truck }                 -> { price }
//   create  { from, to, truck, booking: {...} } -> { ref, price }
//
// Security:
//   * portal_quote_inputs runs as the caller. It refuses staff logins and anyone
//     without a portal membership, and returns only public pricing inputs (the
//     rate card and the lane's trip summary), never cost or margin.
//   * The fare is worked out here with laneRate(), the website's own code
//     (copied by scripts/sync-function-pricing.mjs), from city centre to city
//     centre exactly like the lane page, so the customer books at the price the
//     site showed. The browser never sends a price.
//   * The booking is written by portal_create_booking_as (service role), acting
//     as the caller for the audit log. Customers cannot call it themselves.
//   * Every price says whether it is sample data: the rate card or the lane's
//     trips are samples until the client's real rates are loaded.
import { createClient } from "jsr:@supabase/supabase-js@2";

import { laneRate, type LaneStatsRow, toLaneStats } from "../_shared/pricing/lane-rate.ts";
import type { RateCard } from "../_shared/pricing/rate-card.ts";

const ALLOWED_ORIGIN = Deno.env.get("PORTAL_ORIGIN") ?? "*";
const CORS = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  Vary: "Origin",
};
const SLUG = /^[a-z0-9-]{2,60}$/;
const ROAD_FACTOR = 1.3;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

interface CardRow {
  truck_type_slug: string;
  version: string;
  is_sample: boolean;
  base_fare_paise: number;
  min_km: number;
  km_slabs: { up_to_km: number | null; per_km_paise: number }[];
  loading_hours: number;
  avg_speed_kmph: number;
  night_surcharge_pct: number;
  night_start_hour_ist: number;
  night_end_hour_ist: number;
  urgent_surcharge_pct: number;
  urgent_within_hours: number;
  gst_pct: number;
  range_low_pct: number;
  range_high_pct: number;
  round_to_paise: number;
  includes: string[];
  excludes: string[];
}

function toRateCard(row: CardRow): RateCard {
  const n = (v: unknown) => Number(v);
  return {
    truckTypeSlug: row.truck_type_slug,
    version: row.version,
    baseFarePaise: n(row.base_fare_paise),
    minKm: n(row.min_km),
    kmSlabs: row.km_slabs.map((s) => ({ upToKm: s.up_to_km, perKmPaise: n(s.per_km_paise) })),
    loadingHours: n(row.loading_hours),
    avgSpeedKmph: n(row.avg_speed_kmph),
    nightSurchargePct: n(row.night_surcharge_pct),
    nightStartHourIst: n(row.night_start_hour_ist),
    nightEndHourIst: n(row.night_end_hour_ist),
    urgentSurchargePct: n(row.urgent_surcharge_pct),
    urgentWithinHours: n(row.urgent_within_hours),
    gstPct: n(row.gst_pct),
    rangeLowPct: n(row.range_low_pct),
    rangeHighPct: n(row.range_high_pct),
    roundToPaise: n(row.round_to_paise),
    includes: row.includes,
    excludes: row.excludes,
  };
}

interface Inputs {
  rate_card: CardRow | null;
  truck: { slug: string; name: string; payload_tonnes: number | null };
  lane: {
    stats: (LaneStatsRow & { is_sample?: boolean }) | null;
    from: { slug: string; name: string; lat: number; lng: number };
    to: { slug: string; name: string; lat: number; lng: number };
    site_distance_km: number | null;
  };
}

/** The customer-facing price. Nothing here is internal. */
function priceFrom(inputs: Inputs) {
  if (!inputs.rate_card) return null;
  const card = toRateCard(inputs.rate_card);
  const { lane } = inputs;
  const distanceKm =
    lane.site_distance_km ??
    Math.max(1, Math.round(haversineKm(lane.from, lane.to) * ROAD_FACTOR * 10) / 10);
  const rate = laneRate(
    {
      distanceKm,
      truckType: inputs.truck.slug,
      stats: lane.stats ? toLaneStats(lane.stats) : null,
    },
    card,
  );
  const isSample =
    Boolean(inputs.rate_card.is_sample) ||
    (rate.basis === "market" && Boolean(lane.stats?.is_sample));
  return {
    truck: inputs.truck,
    from: { slug: lane.from.slug, name: lane.from.name },
    to: { slug: lane.to.slug, name: lane.to.name },
    distance_km: distanceKm,
    basis: rate.basis,
    is_sample: isSample,
    rate_paise: rate.ratePaise,
    low_paise: rate.lowPaise,
    high_paise: rate.highPaise,
    pre_tax_paise: rate.preTaxPaise,
    gst_pct: rate.gstPct,
    trend: rate.trend,
    trip_count: rate.tripCount,
    last_trip_date: rate.lastTripDate,
    transit_hours: rate.transitHours,
    includes: rate.includes,
    excludes: rate.excludes,
    version: rate.version,
  };
}

const BOOKING_FIELDS = [
  "pickup_date",
  "pickup_slot",
  "pickup_address",
  "drop_address",
  "material",
  "weight_tonnes",
  "payment_option",
  "contact_name",
  "contact_phone",
  "drop_contact_name",
  "drop_contact_phone",
  "instructions",
] as const;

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
  const from = String(body.from ?? "");
  const to = String(body.to ?? "");
  const truck = String(body.truck ?? "");
  if (!SLUG.test(from) || !SLUG.test(to) || !SLUG.test(truck)) {
    return json({ error: "Choose the cities and the truck", code: "invalid_route" }, 400);
  }

  const url = Deno.env.get("SUPABASE_URL")!;
  const headers: Record<string, string> = { Authorization: authorization };
  for (const name of ["x-forwarded-for", "user-agent", "x-request-id"]) {
    const value = req.headers.get(name);
    if (value) headers[name] = value;
  }
  const asCaller = createClient(url, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers },
    auth: { persistSession: false },
  });

  try {
    const { data, error } = await asCaller.rpc("portal_quote_inputs", {
      p_truck: truck,
      p_from: from,
      p_to: to,
    });
    if (error) {
      const status = error.code === "42501" ? 403 : 400;
      return json({ error: error.message, code: error.hint ?? null }, status);
    }
    const price = priceFrom(data as Inputs);
    if (!price)
      return json({ error: "We cannot price this truck yet. Call us.", code: "no_price" }, 422);

    if (body.action === "price") return json({ price });
    if (body.action !== "create") return json({ error: "Unknown action" }, 400);

    const input = (body.booking ?? {}) as Record<string, unknown>;
    const booking: Record<string, unknown> = {};
    for (const key of BOOKING_FIELDS) {
      const value = input[key];
      if (value === undefined || value === null) continue;
      if (typeof value !== "string" && typeof value !== "number") {
        return json({ error: `Invalid ${key}`, code: "invalid_input" }, 400);
      }
      booking[key] = typeof value === "string" ? value.slice(0, 600) : value;
    }

    const { data: user } = await asCaller.auth.getUser();
    if (!user.user) return json({ error: "Sign in first" }, 401);
    const admin = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { persistSession: false },
    });
    const { data: ref, error: createError } = await admin.rpc("portal_create_booking_as", {
      p_user: user.user.id,
      p: {
        ...booking,
        truck_type_slug: price.truck.slug,
        from_slug: price.from.slug,
        to_slug: price.to.slug,
        fare_paise: price.pre_tax_paise,
        gst_pct: price.gst_pct,
        price_basis: price.basis,
        price_is_sample: price.is_sample,
        rate_card_version: price.version,
        distance_km: price.distance_km,
        breakdown: {
          rate_incl_gst_paise: price.rate_paise,
          low_paise: price.low_paise,
          high_paise: price.high_paise,
          trip_count: price.trip_count,
        },
      },
    });
    if (createError) {
      const status = createError.code === "42501" ? 403 : createError.code === "54000" ? 429 : 400;
      return json({ error: createError.message, code: createError.hint ?? null }, status);
    }
    return json({ ref, price });
  } catch (error) {
    console.error(error);
    return json({ error: "Could not complete this. Try again." }, 500);
  }
});
