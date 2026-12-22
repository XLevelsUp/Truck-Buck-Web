import { describe, expect, it } from "vitest";

import { laneRate, type LaneStats, referencePickup, toLaneStats } from "./lane-rate";
import type { RateCard } from "./rate-card";

/** Round test numbers, not real rates. */
const card: RateCard = {
  truckTypeSlug: "lcv-14ft",
  version: "test-1",
  baseFarePaise: 200_000,
  minKm: 50,
  kmSlabs: [{ upToKm: null, perKmPaise: 3_000 }],
  loadingHours: 2,
  avgSpeedKmph: 40,
  nightSurchargePct: 10,
  nightStartHourIst: 22,
  nightEndHourIst: 6,
  urgentSurchargePct: 20,
  urgentWithinHours: 24,
  gstPct: 12,
  rangeLowPct: 10,
  rangeHighPct: 10,
  roundToPaise: 10_000,
  includes: ["Fuel"],
  excludes: ["Tolls"],
};
const stats: LaneStats = {
  tripCount: 9,
  typicalPaise: 1_204_000,
  lowPaise: 1_083_000,
  highPaise: 1_351_000,
  previousTypicalPaise: 1_100_000,
  lastTripDate: "2026-12-18",
};
const now = new Date("2026-12-21T17:30:00Z"); // 23:00 IST
const rate = (s: LaneStats | null, c = card, at = now) =>
  laneRate({ distanceKm: 300, truckType: "lcv-14ft", stats: s, now: at }, c);

describe("laneRate from recent trips", () => {
  it("uses the median, rounded, with GST added", () => {
    expect(rate(stats)).toMatchObject({
      basis: "market",
      preTaxPaise: 1_200_000,
      ratePaise: 1_344_000,
      tripCount: 9,
      version: "market:2026-12-18",
    });
  });

  it("rounds the range outwards", () => {
    expect(rate(stats)).toMatchObject({ lowPaise: 1_209_600, highPaise: 1_523_200 });
  });

  it("keeps the rate inside the range when every trip cost the same", () => {
    const same = rate({ ...stats, lowPaise: 1_204_000, highPaise: 1_204_000 });
    expect(same.lowPaise).toBeLessThanOrEqual(same.ratePaise);
    expect(same.highPaise).toBeGreaterThanOrEqual(same.ratePaise);
  });

  it("shows a trend only for changes of 3% or more", () => {
    expect(rate(stats).trend).toBe("up");
    expect(rate({ ...stats, previousTypicalPaise: 1_400_000 }).trend).toBe("down");
    expect(rate({ ...stats, previousTypicalPaise: 1_200_000 }).trend).toBeNull();
    expect(rate({ ...stats, previousTypicalPaise: null }).trend).toBeNull();
  });
});

describe("laneRate without trips", () => {
  it("prices from the rate card and says it is an estimate", () => {
    // 2,000 + 300 km x 30 = 11,000; + 12% GST
    expect(rate(null)).toMatchObject({
      basis: "estimate",
      preTaxPaise: 1_100_000,
      ratePaise: 1_232_000,
      trend: null,
      version: "test-1",
    });
  });

  it("gives the same figure at any time of day: no night or same-day charge", () => {
    const noon = rate(null, card, new Date("2026-12-21T06:30:00Z"));
    expect(noon.ratePaise).toBe(rate(null).ratePaise);
  });

  it("contains the rate in its range", () => {
    const flat = rate(null, { ...card, rangeLowPct: 0, rangeHighPct: 0 });
    expect(flat.lowPaise).toBeLessThanOrEqual(flat.ratePaise);
    expect(flat.highPaise).toBeGreaterThanOrEqual(flat.ratePaise);
  });
});

it("referencePickup is 09:00 IST a week ahead", () => {
  expect(referencePickup(now).toISOString()).toBe("2026-12-28T03:30:00.000Z");
});

it("reads database rows, whose bigints may arrive as text", () => {
  const row = {
    trip_count: 5,
    typical_paise: "1200000" as unknown as number,
    low_paise: 1,
    high_paise: 2,
    previous_typical_paise: null,
    last_trip_date: "2026-12-01",
  };
  expect(toLaneStats(row)).toMatchObject({ typicalPaise: 1_200_000, previousTypicalPaise: null });
});
