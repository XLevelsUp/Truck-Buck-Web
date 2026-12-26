/**
 * Whether a booking shows on the truck owner portal's load board, and at what
 * rate. The first verified owner to accept wins it, the same as an offer
 * accepted on the desk; the database refuses a rate that breaks the margin rule.
 */
import { type FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";

import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import type { DispatchBooking, LoadBoardState } from "@/data/dispatch-api";
import { queryKeys } from "@/data/query-keys";
import { errorMessage } from "@/directory/directory-utils";
import { Panel, TextField } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { formatRupees } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

export function LoadBoardPanel({ booking }: { booking: DispatchBooking }) {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const canEdit = usePermission("dispatch.edit");
  const [rate, setRate] = useState("");
  const [rateError, setRateError] = useState<string | undefined>();
  const key = queryKeys.loadBoard(clientAccountId, booking.id);

  const board = useQuery({
    queryKey: key,
    queryFn: () => api.loadBoard(booking.id),
    refetchInterval: 20_000,
  });
  const save = useMutation({
    mutationFn: (input: { open: boolean; ratePaise: number | null }) =>
      api.setLoadBoard(booking.id, input.open, input.ratePaise),
    onSuccess: (state: LoadBoardState, input) => {
      queryClient.setQueryData(key, state);
      setRate("");
      toast({
        title: input.open ? "On the load board" : "Taken off the load board",
        variant: "success",
      });
    },
    onError: (e) => toast({ title: "Not saved", description: errorMessage(e), variant: "danger" }),
  });

  if (board.isError)
    return (
      <Panel title="Truck owner load board" id="dispatch-load-board">
        <p role="alert" className="text-sm text-danger">
          {board.error.message}
        </p>
      </Panel>
    );
  const b = board.data;

  function submitRate(event: FormEvent) {
    event.preventDefault();
    const rupees = Number(rate.replace(/[,\s₹]/g, ""));
    if (!Number.isFinite(rupees) || rupees <= 0) {
      setRateError("Enter the rate in rupees");
      return;
    }
    setRateError(undefined);
    save.mutate({ open: true, ratePaise: Math.round(rupees * 100) });
  }

  return (
    <Panel
      title="Truck owner load board"
      id="dispatch-load-board"
      actions={
        canEdit && b ? (
          <Button
            size="sm"
            variant="secondary"
            className="min-h-7"
            loading={save.isPending}
            onClick={() =>
              save.mutate({ open: !b.open, ratePaise: b.rateSet ? b.ratePaise : null })
            }
          >
            {b.open ? "Take off the board" : "Put on the board"}
          </Button>
        ) : null
      }
    >
      {!b ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="grid gap-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              status={b.open ? "active" : "inactive"}
              label={b.open ? "On the board" : "Off the board"}
            />
            {b.setting === null ? (
              <span className="text-muted-foreground">
                (account default: {b.autoOpen ? "on" : "off"})
              </span>
            ) : null}
            {b.acceptedOnPortal ? (
              <StatusBadge status="accepted" label="Accepted on the portal" />
            ) : null}
          </div>
          <p>
            Owners see{" "}
            <strong>{b.ratePaise !== null ? formatRupees(b.ratePaise) : "no rate yet"}</strong>{" "}
            {b.rateSet ? "(set here)" : "(the target cost)"}, shown to them as a sample rate.
          </p>
          {canEdit ? (
            <form onSubmit={submitRate} className="flex flex-wrap items-end gap-2">
              <TextField
                id="load-board-rate"
                label="Board rate (₹)"
                inputMode="numeric"
                value={rate}
                error={rateError}
                onChange={(e) => setRate(e.target.value)}
                className="w-36"
              />
              <Button type="submit" size="sm" variant="secondary" className="min-h-8">
                Save rate
              </Button>
              {b.rateSet ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="min-h-8"
                  onClick={() => save.mutate({ open: b.open, ratePaise: null })}
                >
                  Use the target cost
                </Button>
              ) : null}
            </form>
          ) : null}
        </div>
      )}
    </Panel>
  );
}
