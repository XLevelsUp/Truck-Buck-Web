import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useToast } from "@truckbuck/ui/toaster";

import { SelectField } from "@/components/select-field";
import type { AgentStatus } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { useActiveMembership } from "@/tenant/tenant-context";

const STATUS_LABELS: Record<AgentStatus, string> = {
  available: "Available",
  on_call: "On call",
  break: "Break",
  offline: "Offline",
};

/** Agent status (Available / On call / Break / Offline). Team leads see it live. */
export function StatusSelect() {
  const api = useConsoleApi();
  const { staffId } = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const status = useQuery({
    queryKey: queryKeys.myStatus(staffId),
    queryFn: () => api.myStatus(staffId),
  });
  const save = useMutation({
    mutationFn: api.setStatus,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.myStatus(staffId) }),
    onError: (error) =>
      toast({ title: "Status not saved", description: error.message, variant: "danger" }),
  });

  return (
    <label className="flex items-center gap-1 text-xs text-muted-foreground">
      <span className="sr-only md:not-sr-only">Status</span>
      <SelectField
        aria-label="My status"
        value={status.data ?? "offline"}
        onChange={(event) => save.mutate(event.target.value as AgentStatus)}
        className="h-8 text-xs"
      >
        {Object.entries(STATUS_LABELS).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </SelectField>
    </label>
  );
}
