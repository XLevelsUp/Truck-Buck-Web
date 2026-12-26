// GENERATED from packages/pricing/src by scripts/sync-function-pricing.mjs. Do not edit.
import { priceQuote } from "./price-quote.ts";
import type { RateCard } from "./rate-card.ts";

/** Summary of recent trips on one lane for one truck (`lane_rates`). Paise, before GST. */
export interface LaneStats {
  tripCount: number;
  /** Median fare. */
  typicalPaise: number;
  /** Where most fares fall: 10th and 90th percentile. */
  lowPaise: number;
  highPaise: number;
  /** Median of the period before, or null with too few trips to compare. */
  previousTypicalPaise: number | null;
  /** YYYY-MM-DD (IST). */
  lastTripDate: string;
}

export interface LaneRateInput {
  distanceKm: number;
  truckType: string;
  /** Null when the lane has too few recent trips for a market rate. */
  stats: LaneStats | null;
  now?: Date;
}

export interface LaneRate {
  truckType: string;
  /** "market" = recent trips; "estimate" = rate card, no trip history yet. */
  basis: "market" | "estimate";
  /** Typical fare including GST: the figure every page shows. */
  ratePaise: number;
  lowPaise: number;
  highPaise: number;
  /** The same fare before GST: what the console quotes from. */
  preTaxPaise: number;
  gstPct: number;
  /** Against the period before; null = steady, or nothing to compare with. */
  trend: "up" | "down" | null;
  tripCount: number;
  lastTripDate: string | null;
  transitHours: { min: number; max: number };
  includes: string[];
  excludes: string[];
  /** Where the figure came from, kept on leads. */
  version: string;
}

/** Changes smaller than this are noise, not a trend. */
const TREND_PCT = 3;

/** 09:00 IST a week ahead: no night or same-day charge applies. */
export function referencePickup(now: Date): Date {
  const ist = new Date(now.getTime() + 7 * 86_400_000 + 330 * 60_000).toISOString().slice(0, 10);
  return new Date(`${ist}T09:00:00+05:30`);
}

const roundTo = (paise: number, unit: number) => Math.max(unit, Math.round(paise / unit) * unit);

/**
 * The one rule for a lane's price, shared by the website and the booking desk:
 * the median of recent trips when there are enough, else the rate card for a
 * daytime pickup booked ahead. The rate card also supplies the GST rate,
 * rounding, transit time and inclusions, so a truck without a card has no
 * lane rate ("Get a quote").
 */
export function laneRate(input: LaneRateInput, card: RateCard): LaneRate {
  const now = input.now ?? new Date();
  const { distanceKm, truckType, stats } = input;
  const quote = priceQuote({ distanceKm, truckType, pickupAt: referencePickup(now), now }, card);
  // Whole rupees, so the total matches the invoice for the rounded fare.
  const withGst = (paise: number) => Math.round((paise * (1 + card.gstPct / 100)) / 100) * 100;
  const common = {
    truckType,
    gstPct: card.gstPct,
    transitHours: quote.transitHours,
    includes: quote.includes,
    excludes: quote.excludes,
  };

  if (stats) {
    const unit = card.roundToPaise;
    const typical = roundTo(stats.typicalPaise, unit);
    const previous = stats.previousTypicalPaise;
    const change = previous ? ((stats.typicalPaise - previous) / previous) * 100 : 0;
    return {
      ...common,
      basis: "market",
      preTaxPaise: typical,
      ratePaise: withGst(typical),
      lowPaise: withGst(
        Math.min(typical, Math.max(unit, Math.floor(stats.lowPaise / unit) * unit)),
      ),
      highPaise: withGst(Math.max(typical, Math.ceil(stats.highPaise / unit) * unit)),
      trend: change >= TREND_PCT ? "up" : change <= -TREND_PCT ? "down" : null,
      tripCount: stats.tripCount,
      lastTripDate: stats.lastTripDate,
      version: `market:${stats.lastTripDate}`,
    };
  }

  const preTaxPaise = roundTo(quote.subtotalPaise, card.roundToPaise);
  const ratePaise = withGst(preTaxPaise);
  return {
    ...common,
    basis: "estimate",
    preTaxPaise,
    ratePaise,
    lowPaise: Math.min(quote.fare.minPaise, ratePaise),
    highPaise: Math.max(quote.fare.maxPaise, ratePaise),
    trend: null,
    tripCount: 0,
    lastTripDate: null,
    version: quote.rateCardVersion,
  };
}

/** A `lane_rates` entry as the database functions return it. */
export interface LaneStatsRow {
  trip_count: number;
  typical_paise: number;
  low_paise: number;
  high_paise: number;
  previous_typical_paise: number | null;
  last_trip_date: string;
}

export function toLaneStats(row: LaneStatsRow): LaneStats {
  return {
    tripCount: Number(row.trip_count),
    typicalPaise: Number(row.typical_paise),
    lowPaise: Number(row.low_paise),
    highPaise: Number(row.high_paise),
    previousTypicalPaise:
      row.previous_typical_paise === null ? null : Number(row.previous_typical_paise),
    lastTripDate: row.last_trip_date,
  };
}
