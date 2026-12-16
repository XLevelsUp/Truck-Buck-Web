/** Shapes shared by the map adapter and its providers, kept apart so neither imports the other. */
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
