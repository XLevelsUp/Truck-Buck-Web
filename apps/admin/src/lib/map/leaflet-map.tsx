/**
 * Leaflet + OpenStreetMap provider for the map adapter. Loaded lazily (its own
 * chunk, CSS included). Circle markers take their colour from the theme
 * tokens, so light and dark both work and no image assets are needed.
 *
 * OpenStreetMap's tile policy allows light use with attribution. For heavy
 * use switch to a paid tile host or the Google provider (see the follow-ups doc).
 */
import "leaflet/dist/leaflet.css";

import { useEffect, useRef } from "react";
import L from "leaflet";

import type { MapMarker, MapViewProps } from "./map-provider";

const INDIA_CENTRE: L.LatLngTuple = [22.5, 79];
const TOKEN: Record<MapMarker["tone"], string> = {
  danger: "--tb-danger",
  warning: "--tb-warning",
  normal: "--tb-primary",
};

function tokenColour(tone: MapMarker["tone"]): string {
  return getComputedStyle(document.documentElement).getPropertyValue(TOKEN[tone]).trim();
}

export function LeafletMap({ markers, selectedId, onSelect, label }: MapViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const layer = useRef<L.LayerGroup | null>(null);
  const select = useRef(onSelect);
  // Fit to the trucks once; later refreshes keep the agent's zoom and pan.
  const fitted = useRef(false);
  useEffect(() => {
    select.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    if (!container.current) return;
    const instance = L.map(container.current, { zoomControl: true }).setView(INDIA_CENTRE, 5);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 18,
      attribution: "&copy; OpenStreetMap contributors",
    }).addTo(instance);
    map.current = instance;
    layer.current = L.layerGroup().addTo(instance);
    return () => {
      instance.remove();
      map.current = null;
      layer.current = null;
    };
  }, []);

  useEffect(() => {
    const group = layer.current;
    const instance = map.current;
    if (!group || !instance) return;
    group.clearLayers();
    for (const m of markers) {
      const selected = m.id === selectedId;
      const colour = tokenColour(m.tone);
      L.circleMarker([m.lat, m.lng], {
        radius: selected ? 10 : 7,
        color: colour,
        weight: selected ? 3 : 2,
        fillColor: colour,
        fillOpacity: selected ? 0.9 : 0.6,
      })
        .bindTooltip(m.label)
        .on("click", () => select.current(m.id))
        .addTo(group);
    }
    if (!fitted.current && markers.length > 0) {
      fitted.current = true;
      instance.fitBounds(L.latLngBounds(markers.map((m) => [m.lat, m.lng] as L.LatLngTuple)), {
        padding: [32, 32],
        maxZoom: 9,
      });
    }
  }, [markers, selectedId]);

  return (
    <div
      ref={container}
      role="region"
      aria-label={label}
      className="h-[calc(100vh-14rem)] min-h-80 w-full rounded-lg border"
    />
  );
}
