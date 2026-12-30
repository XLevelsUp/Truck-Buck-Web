/** Trucks in the catalogue that have pictures of their own, by slug, shortest load first. */
export const truckModels = [
  "open-19ft",
  "mcv-20ft",
  "truck-22ft",
  "open-10-tyre",
  "truck-24ft",
  "open-12-tyre",
  "open-14-tyre",
  "open-16-tyre",
  "container-32ft-sxl",
  "container-32ft",
  "trailer-40ft",
] as const;
export type TruckModel = (typeof truckModels)[number];

/** Every picture: the catalogue's trucks, and classes it may add later. */
export const truckKinds = [...truckModels, "mini", "pickup", "lcv", "reefer"] as const;
export type TruckKind = (typeof truckKinds)[number];

/** Picture for a truck that isn't in the list above, by its `icon_key`. */
const byClass: Record<string, TruckKind> = {
  mini: "mini",
  pickup: "pickup",
  mcv: "mcv-20ft",
  container: "container-32ft",
  open: "open-10-tyre",
  trailer: "trailer-40ft",
  reefer: "reefer",
};

export function isTruckModel(slug: string): slug is TruckModel {
  return (truckModels as readonly string[]).includes(slug);
}

/** A truck's own picture, or its class's if ops add a truck before it is drawn. */
export function truckKindFor({ slug, iconKey }: { slug: string; iconKey: string }): TruckKind {
  return isTruckModel(slug) ? slug : (byClass[iconKey] ?? "lcv");
}
