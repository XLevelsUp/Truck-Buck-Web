/** A served city, from `service_areas`. */
export interface City {
  slug: string;
  name: string;
  state: string;
  /** Other names people type, e.g. "Bangalore" for Bengaluru. */
  aliases?: readonly string[] | undefined;
}

export type Region = "north" | "east" | "west" | "south";
export const regionOrder: readonly Region[] = ["north", "east", "west", "south"];

const states: Record<Region, readonly string[]> = {
  north: [
    "Chandigarh",
    "Delhi",
    "Haryana",
    "Himachal Pradesh",
    "Jammu and Kashmir",
    "Ladakh",
    "Punjab",
    "Rajasthan",
    "Uttar Pradesh",
    "Uttarakhand",
  ],
  east: [
    "Arunachal Pradesh",
    "Assam",
    "Bihar",
    "Chhattisgarh",
    "Jharkhand",
    "Manipur",
    "Meghalaya",
    "Mizoram",
    "Nagaland",
    "Odisha",
    "Sikkim",
    "Tripura",
    "West Bengal",
  ],
  west: [
    "Dadra and Nagar Haveli and Daman and Diu",
    "Goa",
    "Gujarat",
    "Madhya Pradesh",
    "Maharashtra",
  ],
  south: ["Andhra Pradesh", "Karnataka", "Kerala", "Puducherry", "Tamil Nadu", "Telangana"],
};

/** The part of India a state is grouped under in the city lists; null if unknown. */
export function regionOf(state: string): Region | null {
  return regionOrder.find((region) => states[region].includes(state)) ?? null;
}

/** Cities by region, north first, each region A to Z. Unknown states come last under null. */
export function groupByRegion<T extends { name: string; state: string }>(
  cities: readonly T[],
): { region: Region | null; cities: T[] }[] {
  return [...regionOrder, null]
    .map((region) => ({
      region,
      cities: cities
        .filter((city) => regionOf(city.state) === region)
        .sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .filter((group) => group.cities.length > 0);
}

/** Whether the typed text is in the city's name, state or another name for it. */
export function cityMatches(
  city: { name: string; state: string; aliases?: readonly string[] | undefined },
  query: string,
): boolean {
  const needle = query.trim().toLowerCase();
  return [city.name, city.state, ...(city.aliases ?? [])].some((text) =>
    text.toLowerCase().includes(needle),
  );
}
