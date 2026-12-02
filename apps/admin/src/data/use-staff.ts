import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import { useActiveMembership } from "@/tenant/tenant-context";

import type { StaffMember } from "./console-api";
import { useConsoleApi } from "./console-api-context";
import { queryKeys } from "./query-keys";

/** Staff directory for the active account, plus an id -> member lookup. */
export function useStaffDirectory() {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const query = useQuery({
    queryKey: queryKeys.staff(clientAccountId),
    queryFn: () => api.listStaff(clientAccountId),
    staleTime: 60_000,
  });
  const byId = useMemo(
    () => new Map<string, StaffMember>((query.data ?? []).map((member) => [member.id, member])),
    [query.data],
  );
  return { ...query, byId };
}
