/**
 * Map adapter. Screens render the component from `mapViewFor` with plain markers; the provider behind
 * it is picked by VITE_MAP_PROVIDER and loaded lazily so the map library never
 * lands in the main bundle. Leaflet + OpenStreetMap today; a Google provider
 * slots in here once a restricted browser key exists.
 */
import { type ComponentType, lazy, type LazyExoticComponent } from "react";

export interface MapMarker {
  id: string;
  lat: number;
  lng: number;
  /** Shown in the marker's tooltip, e.g. "TB-BK-000201 · TN33AB1234". */
  label: string;
  tone: "danger" | "warning" | "normal";
}

export interface MapViewProps {
  markers: readonly MapMarker[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Accessible name for the map region. */
  label: string;
}

export type MapProviderName = "leaflet" | "none";

/** Markers need real coordinates; the rest go to the "last known city" list. */
export function splitByCoordinates<T extends { lastLat: number | null; lastLng: number | null }>(
  items: readonly T[],
): { located: T[]; unlocated: T[] } {
  const located: T[] = [];
  const unlocated: T[] = [];
  for (const item of items) {
    if (
      item.lastLat !== null &&
      item.lastLng !== null &&
      Math.abs(item.lastLat) <= 90 &&
      Math.abs(item.lastLng) <= 180
    ) {
      located.push(item);
    } else {
      unlocated.push(item);
    }
  }
  return { located, unlocated };
}

/** The provider's map component (lazy, its own chunk), or null when maps are off. */
export function mapViewFor(
  provider: MapProviderName,
): LazyExoticComponent<ComponentType<MapViewProps>> | null {
  if (provider === "leaflet") {
    return lazy(async () => ({ default: (await import("./leaflet-map")).LeafletMap }));
  }
  return null;
}
