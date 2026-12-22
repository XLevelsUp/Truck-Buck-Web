// Booking desk geo lookups and fare quotes, priced on the server.
//
// POST with Authorization: Bearer <user JWT>, body { action, client_account_id, ... }:
//   autocomplete  { query, session }            -> { suggestions: [{ place_id, primary, secondary }] }
//   place         { place_id, session }         -> { place: { place_id, label, city, lat, lng } }
//   quote         { truck_type, pickup, drop, pickup_at, shipper_id?, enquiry_id?, weight_tonnes? }
//                                               -> { quote }
//
// Security:
//   * Every action first calls ops_quote_inputs as the caller: it refuses
//     roles without quotes.create / bookings.create and returns the rate card,
//     any shipper contract rate on the lane and the caller's fare limit.
//   * priceQuote() is the website's fare engine (copied by
//     scripts/sync-function-pricing.mjs). The quote is saved with
//     ops_save_quote_as (service role, acting as the caller for the audit log),
//     so staff can never write a suggested fare themselves.
//   * Fare order: the shipper's contract rate, then the market rate from recent
//     trips on the lane (laneRate(), the same rule as the website), then the
//     rate card with this pickup's night and same-day charges.
//   * GOOGLE_MAPS_API_KEY stays here (Places API (New) and Routes API). Without
//     it, places come from the served cities list and distance is straight
//     line x 1.3, flagged "approximate" on the quote.
import { createClient, type SupabaseClient } from "jsr:@supabase/supabase-js@2";

import { laneRate, type LaneStatsRow, toLaneStats } from "../_shared/pricing/lane-rate.ts";
import { priceQuote } from "../_shared/pricing/price-quote.ts";
import type { RateCard } from "../_shared/pricing/rate-card.ts";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-request-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROAD_FACTOR = 1.3;
const AREA_PREFIX = "area:";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

interface Place {
  place_id: string | null;
  label: string;
  city: string;
  lat: number;
  lng: number;
}

const googleKey = Deno.env.get("GOOGLE_MAPS_API_KEY") ?? "";

async function google<T>(url: string, body: unknown, fieldMask?: string): Promise<T> {
  const response = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": googleKey,
      ...(fieldMask ? { "X-Goog-FieldMask": fieldMask } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(6_000),
  });
  if (!response.ok) throw new HttpError(502, `Maps lookup failed (${response.status})`);
  return (await response.json()) as T;
}

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

function isPlace(value: unknown): value is Place {
  const p = value as Place | null;
  return (
    !!p &&
    typeof p.label === "string" &&
    typeof p.city === "string" &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    p.lat >= 6 &&
    p.lat <= 38 &&
    p.lng >= 67 &&
    p.lng <= 98
  );
}

async function autocomplete(admin: SupabaseClient, query: string, session: string) {
  const q = query.trim();
  if (q.length < 2) return [];
  if (!googleKey) {
    const { data } = await admin
      .from("service_areas")
      .select("slug, name, state")
      .eq("active", true)
      .ilike("name", `%${q.replace(/[%_]/g, "")}%`)
      .limit(6);
    return (data ?? []).map((a) => ({
      place_id: `${AREA_PREFIX}${a.slug}`,
      primary: a.name,
      secondary: a.state,
    }));
  }
  interface Response {
    suggestions?: {
      placePrediction?: {
        placeId: string;
        structuredFormat?: { mainText?: { text: string }; secondaryText?: { text: string } };
      };
    }[];
  }
  const data = await google<Response>("https://places.googleapis.com/v1/places:autocomplete", {
    input: q,
    sessionToken: session,
    includedRegionCodes: ["in"],
    languageCode: "en-IN",
  });
  return (data.suggestions ?? []).flatMap(({ placePrediction: p }) =>
    p
      ? [
          {
            place_id: p.placeId,
            primary: p.structuredFormat?.mainText?.text ?? "",
            secondary: p.structuredFormat?.secondaryText?.text ?? "",
          },
        ]
      : [],
  );
}

async function placeDetails(
  admin: SupabaseClient,
  placeId: string,
  session: string,
): Promise<Place> {
  if (placeId.startsWith(AREA_PREFIX)) {
    const { data } = await admin
      .from("service_areas")
      .select("slug, name, state, lat, lng")
      .eq("slug", placeId.slice(AREA_PREFIX.length))
      .maybeSingle();
    if (!data) throw new HttpError(404, "Place not found");
    return {
      place_id: placeId,
      label: `${data.name}, ${data.state}`,
      city: data.name,
      lat: data.lat,
      lng: data.lng,
    };
  }
  if (!googleKey) throw new HttpError(400, "Maps search is not set up: pick a served city");
  interface Details {
    formattedAddress?: string;
    displayName?: { text: string };
    location?: { latitude: number; longitude: number };
    addressComponents?: { longText: string; types: string[] }[];
  }
  const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?sessionToken=${encodeURIComponent(session)}&languageCode=en-IN`;
  const d = await google<Details>(
    url,
    undefined,
    "formattedAddress,displayName,location,addressComponents",
  );
  if (!d.location) throw new HttpError(404, "Place not found");
  const part = (type: string) => d.addressComponents?.find((c) => c.types.includes(type))?.longText;
  const city =
    part("locality") ??
    part("administrative_area_level_3") ??
    part("administrative_area_level_2") ??
    d.displayName?.text ??
    "";
  return {
    place_id: placeId,
    label: d.formattedAddress ?? d.displayName?.text ?? city,
    city,
    lat: d.location.latitude,
    lng: d.location.longitude,
  };
}

async function roadDistance(
  from: Place,
  to: Place,
): Promise<{ km: number; source: "google" | "approximate" }> {
  if (googleKey) {
    interface Routes {
      routes?: { distanceMeters?: number }[];
    }
    const data = await google<Routes>(
      "https://routes.googleapis.com/directions/v2:computeRoutes",
      {
        origin: { location: { latLng: { latitude: from.lat, longitude: from.lng } } },
        destination: { location: { latLng: { latitude: to.lat, longitude: to.lng } } },
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_UNAWARE",
      },
      "routes.distanceMeters",
    );
    const meters = data.routes?.[0]?.distanceMeters;
    if (meters && meters > 0) return { km: meters / 1000, source: "google" };
  }
  return { km: Math.max(1, haversineKm(from, to) * ROAD_FACTOR), source: "approximate" };
}

interface CardRow {
  truck_type_slug: string;
  version: string;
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

interface QuoteInputs {
  rate_card: CardRow | null;
  contract_rate: {
    id: string;
    rate_basis: "per_trip" | "per_km" | "per_tonne";
    shipper_rate_paise: number;
    target_cost_paise: number | null;
  } | null;
  /** Set when both cities are served: recent trips, and what the website needs to price the lane. */
  lane: {
    stats: LaneStatsRow | null;
    from: { slug: string; lat: number; lng: number };
    to: { slug: string; lat: number; lng: number };
    site_distance_km: number | null;
  } | null;
  target_cost_pct: number;
  fare_limit_pct: number;
}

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
  const account = String(body.client_account_id ?? "");
  if (!UUID.test(account)) return json({ error: "client_account_id is required" }, 400);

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

  try {
    const truckType = typeof body.truck_type === "string" ? body.truck_type : "";
    const pickup = body.pickup;
    const drop = body.drop;
    const shipperId =
      typeof body.shipper_id === "string" && UUID.test(body.shipper_id) ? body.shipper_id : null;
    const { data: inputs, error } = await asCaller.rpc("ops_quote_inputs", {
      p_account: account,
      p_truck_type: truckType,
      p_shipper: shipperId,
      p_from_city: isPlace(pickup) ? pickup.city : null,
      p_to_city: isPlace(drop) ? drop.city : null,
    });
    if (error) return json({ error: error.message }, 403);
    const session =
      typeof body.session === "string" ? body.session.slice(0, 80) : crypto.randomUUID();

    switch (body.action) {
      case "autocomplete":
        return json({ suggestions: await autocomplete(admin, String(body.query ?? ""), session) });
      case "place": {
        const placeId = String(body.place_id ?? "");
        if (!placeId) return json({ error: "place_id is required" }, 400);
        return json({ place: await placeDetails(admin, placeId, session) });
      }
      case "quote":
        break;
      default:
        return json({ error: "Unknown action" }, 400);
    }

    const { rate_card, contract_rate, lane, target_cost_pct, fare_limit_pct } =
      inputs as QuoteInputs;
    if (!rate_card)
      return json({ error: `No active rate card for ${truckType || "this truck"}` }, 422);
    if (!isPlace(pickup) || !isPlace(drop))
      return json({ error: "Pick the pickup and drop places" }, 400);
    const pickupAt = new Date(String(body.pickup_at ?? ""));
    if (Number.isNaN(pickupAt.getTime()))
      return json({ error: "pickup_at must be a date and time" }, 400);

    const card = toRateCard(rate_card);
    const distance = await roadDistance(pickup, drop);
    const engine = priceQuote({ distanceKm: distance.km, truckType, pickupAt }, card);
    const unit = card.roundToPaise;
    let suggested = Math.max(unit, Math.round(engine.subtotalPaise / unit) * unit);
    let basis: "contract" | "market" | "estimate" = "estimate";
    // The figure the website shows for this lane and truck, GST included.
    const website = lane
      ? laneRate(
          {
            // City centre to city centre, like the lane page, not this trip's addresses.
            distanceKm:
              lane.site_distance_km ??
              Math.max(1, Math.round(haversineKm(lane.from, lane.to) * ROAD_FACTOR * 10) / 10),
            truckType,
            stats: lane.stats ? toLaneStats(lane.stats) : null,
          },
          card,
        )
      : null;
    if (website?.basis === "market") {
      suggested = website.preTaxPaise;
      basis = "market";
    }
    let target = Math.round((suggested * Number(target_cost_pct)) / 100);
    let contractId: string | null = null;
    const weight = Number(body.weight_tonnes);
    if (contract_rate) {
      const rate = Number(contract_rate.shipper_rate_paise);
      const contractFare =
        contract_rate.rate_basis === "per_trip"
          ? rate
          : contract_rate.rate_basis === "per_km"
            ? Math.round(rate * engine.chargeableKm)
            : Number.isFinite(weight) && weight > 0
              ? Math.round(rate * weight)
              : null;
      if (contractFare) {
        suggested = contractFare;
        contractId = contract_rate.id;
        basis = "contract";
        target = contract_rate.target_cost_paise
          ? Number(contract_rate.target_cost_paise)
          : Math.round((suggested * Number(target_cost_pct)) / 100);
      }
    }

    const { data: user } = await asCaller.auth.getUser();
    if (!user.user) return json({ error: "Sign in first" }, 401);
    const breakdown = {
      lines: engine.lines,
      engine_subtotal_paise: engine.subtotalPaise,
      chargeable_km: engine.chargeableKm,
      range_incl_gst: engine.fare,
      surcharges: engine.surcharges,
      transit_hours: engine.transitHours,
      contract: contractId !== null,
      basis,
      market_trips: basis === "market" ? (website?.tripCount ?? 0) : null,
      website_rate_paise: website?.ratePaise ?? null,
    };
    const { data: quoteId, error: saveError } = await admin.rpc("ops_save_quote_as", {
      p_user: user.user.id,
      p_quote: {
        client_account_id: account,
        enquiry_id:
          typeof body.enquiry_id === "string" && UUID.test(body.enquiry_id)
            ? body.enquiry_id
            : null,
        shipper_id: shipperId,
        truck_type_slug: truckType,
        suggested_fare_paise: suggested,
        transporter_target_paise: target,
        rate_card_version: card.version,
        breakdown,
        gst_pct: card.gstPct,
        distance_km: Math.round(distance.km * 10) / 10,
        distance_source: distance.source,
        pickup_label: pickup.label,
        drop_label: drop.label,
        from_city: pickup.city,
        to_city: drop.city,
        pickup_at: pickupAt.toISOString(),
        contract_rate_id: contractId,
      },
    });
    if (saveError) return json({ error: saveError.message }, 403);
    const { data: saved } = await admin
      .from("quotes")
      .select("ref, valid_until")
      .eq("id", quoteId)
      .single();

    const limit = Math.min(Math.max(Number(fare_limit_pct) || 0, 0), 100);
    return json({
      quote: {
        id: quoteId,
        ref: saved?.ref ?? null,
        valid_until: saved?.valid_until ?? null,
        suggested_fare_paise: suggested,
        floor_paise: Math.ceil((suggested * (100 - limit)) / 100),
        fare_limit_pct: limit,
        target_cost_paise: target,
        gst_pct: card.gstPct,
        distance_km: Math.round(distance.km * 10) / 10,
        distance_source: distance.source,
        transit_hours: engine.transitHours,
        lines: engine.lines,
        surcharges: engine.surcharges,
        contract: contractId !== null,
        basis,
        website: website
          ? {
              rate_paise: website.ratePaise,
              low_paise: website.lowPaise,
              high_paise: website.highPaise,
              basis: website.basis,
              trip_count: website.tripCount,
              last_trip_date: website.lastTripDate,
            }
          : null,
        rate_card_version: card.version,
      },
    });
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    console.error(error);
    return json({ error: "Could not price this trip. Try again." }, 500);
  }
});
