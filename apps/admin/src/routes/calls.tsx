import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Link, useNavigate, useSearchParams } from "react-router";

import { Button } from "@truckbuck/ui/button";

import { CallButton } from "@/calls/call-button";
import { callLength, callTitle, outcomeLabel, partyPath } from "@/calls/call-utils";
import { useOpenFile } from "@/comms/use-open-media";
import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import type { CallRow, CallScope } from "@/data/calls-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { usePermission } from "@/hooks/use-permission";
import { formatShortIST } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

const SCOPES: readonly { key: CallScope; label: string }[] = [
  { key: "mine", label: "My calls" },
  { key: "callback", label: "To call back" },
  { key: "team", label: "Everyone" },
];

/** Calls made and received, and who is waiting to be called back (missed calls and promises). */
export function CallsRoute() {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const navigate = useNavigate();
  const canListen = usePermission("interactions.listen");
  const [params, setParams] = useSearchParams();
  const scope = SCOPES.find((s) => s.key === params.get("show"))?.key ?? "mine";
  const calls = useQuery({
    queryKey: queryKeys.calls(clientAccountId, scope),
    queryFn: () => api.listCalls(clientAccountId, scope),
    refetchInterval: 60_000,
  });
  const {
    mutate: play,
    isPending,
    variables: playing,
  } = useOpenFile((id) => api.callRecordingUrl(id));

  const columns = useMemo<ColumnDef<CallRow, unknown>[]>(
    () => [
      { header: "Time", cell: ({ row }) => formatShortIST(row.original.startedAt) },
      {
        header: "With",
        cell: ({ row }) => (
          <span>
            <span className="font-medium">{callTitle(row.original)}</span>
            {row.original.partyName ? (
              <span className="block font-mono text-xs text-muted-foreground">
                {row.original.masked}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        header: "Call",
        cell: ({ row }) =>
          `${row.original.direction === "inbound" ? "Incoming" : "Outgoing"}${
            row.original.durationSeconds ? ` · ${callLength(row.original.durationSeconds)}` : ""
          }`,
      },
      {
        header: "Outcome",
        cell: ({ row }) => (
          <span>
            {outcomeLabel(row.original)}
            {row.original.callbackAt ? ` · ${formatShortIST(row.original.callbackAt)}` : ""}
            {row.original.note ? (
              <span className="block max-w-80 truncate text-xs text-muted-foreground">
                {row.original.note}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        header: "Booking",
        cell: ({ row }) =>
          row.original.bookingId ? (
            <Link
              to={`/bookings/${row.original.bookingId}`}
              className="font-mono text-xs underline"
              onClick={(event) => event.stopPropagation()}
            >
              {row.original.bookingRef}
            </Link>
          ) : (
            "—"
          ),
      },
      { header: "Agent", cell: ({ row }) => row.original.staffName ?? "Nobody free" },
      {
        id: "actions",
        header: () => <span className="sr-only">Actions</span>,
        cell: ({ row: { original: c } }) => (
          <span className="flex justify-end gap-1">
            {canListen && c.hasRecording ? (
              <Button
                size="sm"
                variant="ghost"
                className="min-h-7"
                loading={isPending && playing === c.id}
                onClick={(event) => {
                  event.stopPropagation();
                  play(c.id);
                }}
              >
                Listen <span className="sr-only">to the call with {callTitle(c)}</span>
              </Button>
            ) : null}
            {c.target && c.targetId ? (
              <CallButton
                target={c.target}
                id={c.targetId}
                name={callTitle(c)}
                bookingId={c.bookingId}
              />
            ) : null}
          </span>
        ),
      },
    ],
    [canListen, isPending, play, playing],
  );

  return (
    <>
      <PageHeader
        title="Calls"
        description="Calls from the console and to your phone. Missed calls and promised call-backs wait under To call back until someone rings them."
      />
      <div role="group" aria-label="Show" className="mb-2 flex gap-1">
        {SCOPES.map((s) => (
          <Button
            key={s.key}
            size="sm"
            variant={s.key === scope ? "primary" : "secondary"}
            className="min-h-8"
            aria-pressed={s.key === scope}
            onClick={() => setParams(s.key === "mine" ? {} : { show: s.key }, { replace: true })}
          >
            {s.label}
          </Button>
        ))}
      </div>
      {calls.isError ? (
        <p role="alert" className="mb-2 text-sm text-danger">
          {calls.error.message}
        </p>
      ) : null}
      <DataTable
        data={calls.data ?? []}
        columns={columns}
        caption={`Calls: ${SCOPES.find((s) => s.key === scope)?.label}`}
        getRowId={(row) => row.id}
        onOpen={(row) => {
          const path = partyPath(row) ?? (row.bookingId ? `/bookings/${row.bookingId}` : null);
          if (path) void navigate(path);
        }}
        loading={calls.isPending}
      />
    </>
  );
}
