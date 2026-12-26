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

/** The part of India a state is grouped under in the city picker; null if unknown. */
export function regionOf(state: string): Region | null {
  return regionOrder.find((region) => states[region].includes(state)) ?? null;
}
