import { useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "@/data/query-keys";
import { useActiveMembership } from "@/tenant/tenant-context";

/** Refreshes the board, every open trip and the booking lists after a trip change. */
export function useInvalidateTrips() {
  const queryClient = useQueryClient();
  const membership = useActiveMembership();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.tripsAll(membership.clientAccountId) }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.recordsAll(membership.clientAccountId, "bookings"),
      }),
    ]);
}
