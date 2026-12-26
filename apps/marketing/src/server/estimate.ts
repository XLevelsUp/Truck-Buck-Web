import "server-only";

import { cacheLife } from "next/cache";

import { priceQuote } from "@truckbuck/pricing";
import type { EstimateRequest, EstimateResponse } from "@truckbuck/types";
import { toISTDateKey } from "@truckbuck/utils";

import { log } from "@/server/log";

import { getCatalog, getRateCard } from "./catalog";
import {
  GeoUnavailableError,
  NoRouteError,
  placeDetails,
  routeInfo,
  servedArea,
  staticMapPath,
} from "./geo";
import { getLaneRates } from "./lane-rates";

export type EstimateError =
  "place_not_found" | "invalid_truck" | "no_route" | "unavailable" | "past_date";

export type EstimateOutcome =
  { ok: true; estimate: EstimateResponse } | { ok: false; error: EstimateError };

/** Default pickup time when only a future date is chosen: 09:00 IST. */
const DEFAULT_PICKUP_HOUR_IST = 9;

export function pickupInstant(date: string, now: Date): Date | null {
  const today = toISTDateKey(now);
  if (date < today) return null;
  if (date === today) return now;
  return new Date(`${date}T${String(DEFAULT_PICKUP_HOUR_IST).padStart(2, "0")}:00:00+05:30`);
}

/**
 * The one place an estimate is computed — used by POST /api/estimate and
 * again inside the lead action, so a lead never trusts a fare the browser
 * sent. Not-served routes still return distance, with `quote: null`.
 *
 * Between two served cities the fare is the lane rate, the same figure the
 * lane page shows for any address or date. Trips within one city have no lane,
 * so they are priced from the rate card.
 */
export async function computeEstimate(
  request: EstimateRequest,
  now: Date = new Date(),
): Promise<EstimateOutcome> {
  try {
    const pickupAt = pickupInstant(request.date, now);
    if (!pickupAt) return { ok: false, error: "past_date" };

    const catalog = await getCatalog();
    const truck = catalog.trucks.find((t) => t.slug === request.truck);
    if (!truck) return { ok: false, error: "invalid_truck" };

    const [from, to] = await Promise.all([placeDetails(request.from), placeDetails(request.to)]);
    if (!from || !to) return { ok: false, error: "place_not_found" };

    const route = await routeInfo(from, to);
    const fromArea = servedArea(catalog.areas, from);
    const toArea = servedArea(catalog.areas, to);
    const served = fromArea !== null && toArea !== null;
    let quote: EstimateResponse["quote"] = null;
    if (served && fromArea.slug !== toArea.slug) {
      const lane = (await getLaneRates(fromArea.slug, toArea.slug)).find(
        (r) => r.truck.slug === truck.slug,
      );
      if (lane?.rate) {
        const { rate } = lane;
        quote = {
          fare: { minPaise: rate.lowPaise, maxPaise: rate.highPaise },
          typicalPaise: rate.ratePaise,
          transitHours: rate.transitHours,
          gstPct: rate.gstPct,
          includes: rate.includes,
          excludes: rate.excludes,
          surcharges: { night: false, urgent: false },
          rateCardVersion: rate.version,
          sample: lane.sample,
        };
      }
    } else if (served) {
      const rate = await getRateCard(truck.slug);
      if (rate) {
        const local = priceQuote(
          { distanceKm: route.distanceKm, truckType: truck.slug, pickupAt, now },
          rate.card,
        );
        quote = {
          fare: local.fare,
          typicalPaise: null,
          transitHours: local.transitHours,
          gstPct: local.gstPct,
          includes: local.includes,
          excludes: local.excludes,
          surcharges: local.surcharges,
          rateCardVersion: local.rateCardVersion,
          sample: rate.isSample,
        };
      }
    }

    return {
      ok: true,
      estimate: {
        from,
        to,
        truck: { slug: truck.slug, name: truck.name },
        date: request.date,
        distanceKm: Math.round(route.distanceKm),
        served,
        quote,
        mapUrl: staticMapPath(from, to),
      },
    };
  } catch (error) {
    if (error instanceof NoRouteError) return { ok: false, error: "no_route" };
    if (error instanceof GeoUnavailableError) return { ok: false, error: "unavailable" };
    log.error("computeEstimate failed", error);
    return { ok: false, error: "unavailable" };
  }
}

/**
 * computeEstimate for GET /api/estimate, cached 5 minutes per identical
 * request (the CDN caches the same response by URL). Errors aren't cached.
 */
export async function computeEstimateCached(request: EstimateRequest): Promise<EstimateOutcome> {
  "use cache";
  cacheLife({ stale: 60, revalidate: 300, expire: 600 });
  const outcome = await computeEstimate(request);
  if (!outcome.ok) cacheLife("seconds");
  return outcome;
}
