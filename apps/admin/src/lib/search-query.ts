/**
 * Classifies what an agent typed into global search, so the palette can say
 * what it is looking for before the server answers. The server
 * (ops_global_search) applies the same rules.
 */

export type SearchQueryKind = "empty" | "lead_ref" | "phone" | "number" | "vehicle" | "text";

/** Indian registration numbers: MH12AB1234, MH 12 AB 1234, DL1CAB1234, 22BH1234AA (BH series). */
const VEHICLE = /^(?:[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|\d{2}BH\d{4}[A-Z]{1,2})$/;

export function normalizeVehicleNumber(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, "");
}

export function isValidVehicleNumber(input: string): boolean {
  return VEHICLE.test(normalizeVehicleNumber(input));
}

export function classifySearchQuery(input: string): SearchQueryKind {
  const query = input.trim();
  if (query.length === 0) return "empty";
  if (/^ld[\s-]?\d{1,12}$/i.test(query)) return "lead_ref";
  const compact = query.replace(/[\s()+-]/g, "");
  if (/^\d+$/.test(compact)) return compact.length >= 8 ? "phone" : "number";
  if (isValidVehicleNumber(query)) return "vehicle";
  return "text";
}

export const SEARCH_HINTS: Record<SearchQueryKind, string> = {
  empty: "Search by phone, LD-number or name",
  lead_ref: "Lead number",
  phone: "Phone number",
  number: "Lead number or last digits of a phone",
  vehicle: "Vehicle search arrives with the fleet module",
  text: "Name or company",
};

/** Queries worth sending to the server. */
export function isSearchable(input: string): boolean {
  const kind = classifySearchQuery(input);
  if (kind === "empty" || kind === "vehicle") return false;
  return input.trim().length >= 2 || kind === "number";
}
