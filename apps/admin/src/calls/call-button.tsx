import { useMutation, useQueryClient } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";

import type { CallTarget } from "@/data/calls-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { errorMessage } from "@/directory/directory-utils";
import { usePermission } from "@/hooks/use-permission";
import { useActiveMembership } from "@/tenant/tenant-context";

/** Rings the agent's phone, then this person. The call bar takes over from there. */
export function CallButton({
  target,
  id,
  name,
  bookingId,
}: {
  target: CallTarget;
  id: string;
  /** Who it rings, for screen readers. */
  name: string;
  bookingId?: string | null;
}) {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const canCall = usePermission("interactions.create");
  const start = useMutation({
    mutationFn: () => api.startCall(target, id, bookingId),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.callsAll(clientAccountId) }),
    onError: (e) =>
      toast({ title: "Call not started", description: errorMessage(e), variant: "danger" }),
  });
  if (!canCall) return null;
  return (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      className="min-h-7 px-2"
      loading={start.isPending}
      onClick={(event) => {
        event.stopPropagation();
        start.mutate();
      }}
    >
      Call <span className="sr-only">{name}</span>
    </Button>
  );
}
