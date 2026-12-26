import "server-only";

import { priceQuote, referencePickup } from "@truckbuck/pricing";
import { toISTDateKey } from "@truckbuck/utils";

import { sampleRateCards } from "./sample-data";

/*
 * Invented trips for local builds without Supabase, so the rate screens can be
 * built and tested before real trip records arrive. Used only when sample data
 * is allowed; every figure they produce carries the "Sample" badge. Some trucks
 * have none on purpose, to show the "Estimate" state.
 */

export interface SampleTrip {
  date: string;
  fromArea: string | null;
  toArea: string | null;
  tonnes: number;
  distanceKm: number;
  /** Before GST, like lane_trips.fare_paise. */
  farePaise: number;
}

const NO_HISTORY = new Set(["open-16-tyre", "trailer-40ft"]);
const DAY_MS = 86_400_000;

/** Small deterministic generator: the same lane always gets the same trips. */
function random(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** Newest first, over the last six months. */
export function sampleTrips(
  from: string,
  to: string,
  truck: string,
  distanceKm: number,
  payloadTonnes: number,
  now: Date,
): SampleTrip[] {
  const card = sampleRateCards.find((c) => c.truckTypeSlug === truck);
  if (!card || NO_HISTORY.has(truck)) return [];
  const base = priceQuote(
    { distanceKm, truckType: truck, pickupAt: referencePickup(now), now },
    card,
  ).subtotalPaise;
  const next = random(`${from}>${to}:${truck}`);
  const drift = (next() - 0.5) * 0.16;
  const trips: SampleTrip[] = [];
  for (let day = 1 + Math.floor(next() * 4); day < 175; day += 3 + Math.floor(next() * 7)) {
    const fare = base * (1 - (day / 175) * drift) * (0.93 + next() * 0.14);
    trips.push({
      date: toISTDateKey(now.getTime() - day * DAY_MS),
      fromArea: null,
      toArea: null,
      tonnes: Math.round(payloadTonnes * (0.6 + next() * 0.4) * 10) / 10,
      distanceKm: Math.round(distanceKm),
      farePaise: Math.round(fare / 10_000) * 10_000,
    });
  }
  return trips;
}
