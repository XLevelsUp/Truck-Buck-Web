/**
 * Classifies what an agent typed into global search, so the palette can say
 * what it is looking for before the server answers. The server
 * (ops_global_search) applies the same rules.
 */

export type SearchQueryKind = "empty" | "ref" | "phone" | "number" | "vehicle" | "text";

/** Indian registration numbers: MH12AB1234, MH 12 AB 1234, DL1CAB1234, 22BH1234AA (BH series). */
const VEHICLE = /^(?:[A-Z]{2}\d{1,2}[A-Z]{0,3}\d{4}|\d{2}BH\d{4}[A-Z]{1,2})$/;

export function normalizeVehicleNumber(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, "");
}

export function isValidVehicleNumber(input: string): boolean {
  return VEHICLE.test(normalizeVehicleNumber(input));
}

/** TB-BK-000123, BK-123, bk123, LD-1042 (mirrors ops_global_search). */
const REF = /^(?:tb-)?[a-z]{2}[\s-]?\d{1,9}$/i;

export function classifySearchQuery(input: string): SearchQueryKind {
  const query = input.trim();
  if (query.length === 0) return "empty";
  if (isValidVehicleNumber(query)) return "vehicle";
  if (REF.test(query)) return "ref";
  const compact = query.replace(/[\s()+-]/g, "");
  if (/^\d+$/.test(compact)) return compact.length >= 4 ? "phone" : "number";
  return "text";
}

export const SEARCH_HINTS: Record<SearchQueryKind, string> = {
  empty: "Phone, name, company, GSTIN, booking or ticket number, vehicle number",
  ref: "Reference (TB-BK-…, BK-123, LD-…)",
  phone: "Phone number (any part, last digits work)",
  number: "Type at least 4 digits for a phone number",
  vehicle: "Vehicle number",
  text: "Name, company or GSTIN",
};

/** Queries worth sending to the server. */
export function isSearchable(input: string): boolean {
  const kind = classifySearchQuery(input);
  return kind !== "empty" && kind !== "number" && input.trim().length >= 2;
}
