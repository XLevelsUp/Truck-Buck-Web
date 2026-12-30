import { useQuery } from "@tanstack/react-query";

import { usePortalApi } from "@/app/api-context";
import type { Catalogue } from "@/lib/api";
import { queryKeys } from "@/lib/query-keys";

const NONE: Catalogue["cities"] = [];

/** Served cities. Empty while loading: a city can still be typed in the list's search box. */
export function useCities(): Catalogue["cities"] {
  const api = usePortalApi();
  const catalogue = useQuery({ queryKey: queryKeys.catalogue, queryFn: () => api.catalogue() });
  return catalogue.data?.cities ?? NONE;
}
