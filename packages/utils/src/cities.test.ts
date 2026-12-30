import { describe, expect, it } from "vitest";

import { cityMatches, groupByRegion, regionOf } from "./cities";

const bengaluru = { name: "Bengaluru", state: "Karnataka", aliases: ["Bangalore"] };
const chennai = { name: "Chennai", state: "Tamil Nadu" };
const delhi = { name: "Delhi", state: "Delhi" };
const elsewhere = { name: "Elsewhere", state: "Unknown" };

describe("cities", () => {
  it("groups by region, north first, unknown states last", () => {
    expect(groupByRegion([elsewhere, chennai, bengaluru, delhi])).toEqual([
      { region: "north", cities: [delhi] },
      { region: "south", cities: [bengaluru, chennai] },
      { region: null, cities: [elsewhere] },
    ]);
    expect(regionOf("Goa")).toBe("west");
  });

  it("matches the name, the state and other names", () => {
    expect(cityMatches(bengaluru, " bangal ")).toBe(true);
    expect(cityMatches(bengaluru, "karna")).toBe(true);
    expect(cityMatches(chennai, "bangal")).toBe(false);
    expect(cityMatches(chennai, "")).toBe(true);
  });
});
