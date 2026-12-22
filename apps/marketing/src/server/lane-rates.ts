import "server-only";

import { cacheLife, cacheTag } from "next/cache";

import {
  type LaneRate,
  laneRate,
  type LaneStats,
  type LaneStatsRow,
  toLaneStats,
} from "@truckbuck/pricing";
import type { PastTripsResponse } from "@truckbuck/types";
import { toISTDateKey } from "@truckbuck/utils";

import { serverEnv } from "@/env.server";
import { log } from "@/server/log";

import { getCatalog, getRateCard } from "./catalog";
import type { ServiceArea, TruckType } from "./catalog-types";
import { areaRoute } from "./geo";
import { sampleLanes } from "./sample-data";
import { sampleTrips } from "./sample-lane-trips";
import { getSupabase, siteRpc } from "./supabase";

/*
 * What a lane costs, per truck. Every page and the lead action read rates
 * from here, so they can't disagree; the booking desk applies the same
 * laneRate() rule in the fare-quote Edge Function.
 */

export const WINDOW_DAYS = 90;
export const MIN_TRIPS = 5;
const DAY_MS = 86_400_000;

type StatsByTruck = Record<string, { stats: LaneStats; sample: boolean }>;

function percentile(sorted: number[], p: number): number {
  const at = (sorted.length - 1) * p;
  const low = sorted[Math.floor(at)]!;
  const high = sorted[Math.ceil(at)]!;
  return Math.round(low + (high - low) * (at - Math.floor(at)));
}
const sortedFares = (trips: { farePaise: number }[]) =>
  trips.map((t) => t.farePaise).sort((a, b) => a - b);

async function offlineTrips(from: ServiceArea, to: ServiceArea, truck: TruckType, now: Date) {
  const listed = sampleLanes.some((l) => l.from === from.slug && l.to === to.slug);
  if (!listed) return [];
  const { distanceKm } = await areaRoute(from, to);
  return sampleTrips(from.slug, to.slug, truck.slug, distanceKm, truck.payloadTonnes, now);
}

/** Mirrors app.refresh_lane_rates() for local builds without Supabase. */
async function offlineStats(from: ServiceArea, to: ServiceArea): Promise<StatsByTruck> {
  const now = new Date();
  const since = (days: number) => toISTDateKey(now.getTime() - days * DAY_MS);
  const { trucks } = await getCatalog();
  const out: StatsByTruck = {};
  for (const truck of trucks) {
    const trips = await offlineTrips(from, to, truck, now);
    const recent = trips.filter((t) => t.date > since(WINDOW_DAYS));
    const before = trips.filter(
      (t) => t.date <= since(WINDOW_DAYS) && t.date > since(2 * WINDOW_DAYS),
    );
    if (recent.length < MIN_TRIPS) continue;
    const fares = sortedFares(recent);
    out[truck.slug] = {
      sample: true,
      stats: {
        tripCount: recent.length,
        typicalPaise: percentile(fares, 0.5),
        lowPaise: percentile(fares, 0.1),
        highPaise: percentile(fares, 0.9),
        previousTypicalPaise:
          before.length >= MIN_TRIPS ? percentile(sortedFares(before), 0.5) : null,
        lastTripDate: recent[0]!.date,
      },
    };
  }
  return out;
}

async function laneStats(from: ServiceArea, to: ServiceArea): Promise<StatsByTruck> {
  if (!getSupabase()) return serverEnv.allowSampleData ? offlineStats(from, to) : {};
  const result = await siteRpc<Record<string, LaneStatsRow & { is_sample: boolean }>>(
    "site_lane_rates",
    { p_from: from.slug, p_to: to.slug, p_allow_sample: serverEnv.allowSampleData },
  );
  if (!result || result.error) {
    // No trip history (or its migration isn't applied yet): rate-card estimates still work.
    log.error("site_lane_rates failed", result?.error?.message);
    return {};
  }
  return Object.fromEntries(
    Object.entries(result.data ?? {}).map(([truck, row]) => [
      truck,
      { stats: toLaneStats(row), sample: row.is_sample },
    ]),
  );
}

export interface TruckLaneRate {
  truck: TruckType;
  /** Null = no approved rate card: the page offers "Get a quote". */
  rate: LaneRate | null;
  /** Any part of the figure comes from sample data. */
  sample: boolean;
}

/** Rates for every truck between two served cities, smallest truck first. */
export async function getLaneRates(fromSlug: string, toSlug: string): Promise<TruckLaneRate[]> {
  "use cache";
  cacheLife("hours");
  cacheTag("catalog", "lane-rates", "rate-cards");

  const { areas, trucks } = await getCatalog();
  const from = areas.find((a) => a.slug === fromSlug);
  const to = areas.find((a) => a.slug === toSlug);
  if (!from || !to || from === to) return [];
  const [route, stats] = await Promise.all([areaRoute(from, to), laneStats(from, to)]);
  const now = new Date();
  const rates = await Promise.all(
    trucks.map(async (truck): Promise<TruckLaneRate> => {
      const card = await getRateCard(truck.slug);
      if (!card) return { truck, rate: null, sample: false };
      const history = stats[truck.slug];
      return {
        truck,
        rate: laneRate(
          {
            distanceKm: route.distanceKm,
            truckType: truck.slug,
            stats: history?.stats ?? null,
            now,
          },
          card.card,
        ),
        sample: card.isSample || (history?.sample ?? false),
      };
    }),
  );
  return rates.sort((a, b) => a.truck.payloadTonnes - b.truck.payloadTonnes);
}

export const PAST_TRIPS_PAGE = 10;

interface PastTripsRow {
  hidden: boolean;
  total: number;
  is_sample: boolean;
  months: { month: string; typical_paise: number; trip_count: number }[];
  trips: {
    date: string;
    from_area: string | null;
    to_area: string | null;
    tonnes: number | null;
    distance_km: number | null;
    fare_paise: number;
  }[];
}

const EMPTY = { hidden: false, total: 0, is_sample: false, months: [], trips: [] };

async function offlinePastTrips(
  from: ServiceArea,
  to: ServiceArea,
  truck: TruckType,
  offset: number,
): Promise<PastTripsRow> {
  const now = new Date();
  const trips = await offlineTrips(from, to, truck, now);
  const byMonth = new Map<string, typeof trips>();
  for (const trip of trips) {
    const month = trip.date.slice(0, 7);
    byMonth.set(month, [...(byMonth.get(month) ?? []), trip]);
  }
  return {
    hidden: false,
    total: trips.length,
    is_sample: true,
    months: [...byMonth]
      .filter(([, list]) => list.length >= 3)
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-6)
      .map(([month, list]) => ({
        month,
        typical_paise: percentile(sortedFares(list), 0.5),
        trip_count: list.length,
      })),
    trips: trips.slice(offset, offset + PAST_TRIPS_PAGE).map((t) => ({
      date: t.date,
      from_area: t.fromArea,
      to_area: t.toArea,
      tonnes: t.tonnes,
      distance_km: t.distanceKm,
      fare_paise: t.farePaise,
    })),
  };
}

/**
 * Six months of past trips for one lane and truck, GST included like every
 * price on the site. The database decides whether trips may be shown at all.
 * Null = unknown lane or truck; throws when the database can't answer.
 */
export async function getPastTrips(
  fromSlug: string,
  toSlug: string,
  truckSlug: string,
  offset: number,
): Promise<PastTripsResponse | null> {
  "use cache";
  cacheLife("hours");
  cacheTag("lane-rates");

  const { areas, trucks } = await getCatalog();
  const from = areas.find((a) => a.slug === fromSlug);
  const to = areas.find((a) => a.slug === toSlug);
  const truck = trucks.find((t) => t.slug === truckSlug);
  if (!from || !to || from === to || !truck) return null;

  let row: PastTripsRow = EMPTY;
  if (getSupabase()) {
    const result = await siteRpc<PastTripsRow>("site_lane_trips", {
      p_from: from.slug,
      p_to: to.slug,
      p_truck: truck.slug,
      p_allow_sample: serverEnv.allowSampleData,
      p_limit: PAST_TRIPS_PAGE,
      p_offset: offset,
    });
    if (!result?.data || result.error) {
      throw new Error(`site_lane_trips failed: ${result?.error?.message ?? "no data"}`);
    }
    row = result.data;
  } else if (serverEnv.allowSampleData) {
    row = await offlinePastTrips(from, to, truck, offset);
  }

  const gstPct = (await getRateCard(truck.slug))?.card.gstPct;
  if (gstPct === undefined) return { hidden: true, total: 0, sample: false, months: [], trips: [] };
  const withGst = (paise: number) => Math.round((Number(paise) * (1 + gstPct / 100)) / 100) * 100;
  return {
    hidden: row.hidden,
    total: row.total,
    sample: row.is_sample,
    months: row.months.map((m) => ({
      month: m.month,
      ratePaise: withGst(m.typical_paise),
      trips: Number(m.trip_count),
    })),
    trips: row.trips.map((t) => ({
      date: t.date,
      fromArea: t.from_area,
      toArea: t.to_area,
      tonnes: t.tonnes === null ? null : Number(t.tonnes),
      distanceKm: t.distance_km === null ? null : Math.round(Number(t.distance_km)),
      farePaise: withGst(t.fare_paise),
    })),
  };
}

export interface PopularLane {
  slug: string;
  from: ServiceArea;
  to: ServiceArea;
  /** Trucks with a price, smallest first. */
  rates: (TruckLaneRate & { rate: LaneRate })[];
  /** Any figure on the card comes from sample data. */
  sample: boolean;
}

/**
 * The catalogue's lanes with their rates, for rate cards (home, freight
 * calculator, container trucks, find load). Lanes with no priced truck are
 * left out. `truckFilter` narrows the trucks, e.g. container bodies only.
 */
export async function getPopularLanes(
  limit: number,
  truckFilter?: (truck: TruckType) => boolean,
): Promise<PopularLane[]> {
  const { areas, lanes } = await getCatalog();
  const bySlug = new Map(areas.map((area) => [area.slug, area]));
  const picked = lanes
    .filter((lane) => bySlug.has(lane.from) && bySlug.has(lane.to) && lane.from !== lane.to)
    .slice(0, limit);
  const cards = await Promise.all(
    picked.map(async (lane): Promise<PopularLane | null> => {
      const rates = (await getLaneRates(lane.from, lane.to)).filter(
        (r): r is TruckLaneRate & { rate: LaneRate } =>
          r.rate !== null && (!truckFilter || truckFilter(r.truck)),
      );
      if (rates.length === 0) return null;
      return {
        slug: `${lane.from}-to-${lane.to}`,
        from: bySlug.get(lane.from)!,
        to: bySlug.get(lane.to)!,
        rates,
        sample: lane.isSample || rates.some((r) => r.sample),
      };
    }),
  );
  return cards.filter((card): card is PopularLane => card !== null);
}
