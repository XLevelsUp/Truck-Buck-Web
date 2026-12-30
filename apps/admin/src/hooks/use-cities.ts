import { useQuery } from "@tanstack/react-query";

import type { City } from "@truckbuck/utils";

import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";

const NONE: City[] = [];

/** Served cities, A to Z. Empty while loading: every city field still takes typed text. */
export function useCities(): City[] {
  const api = useConsoleApi();
  const cities = useQuery({
    queryKey: queryKeys.cities(),
    queryFn: () => api.listCities(),
    staleTime: 60 * 60_000,
  });
  return cities.data ?? NONE;
}
