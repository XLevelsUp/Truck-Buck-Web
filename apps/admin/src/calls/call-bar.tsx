import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { cn } from "@truckbuck/ui/lib/utils";
import { useToast } from "@truckbuck/ui/toaster";

import { LANGUAGE } from "@/comms/comms-utils";
import type { MyCall } from "@/data/calls-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { errorMessage } from "@/directory/directory-utils";
import { usePermission } from "@/hooks/use-permission";
import { useActiveMembership } from "@/tenant/tenant-context";

import { callLength, callTitle, partyPath } from "./call-utils";
import { OutcomeDialog } from "./outcome-dialog";

/**
 * The agent's current call, on every page: who it is (also for incoming
 * calls), their open bookings, the time and End. When the call is over it
 * asks for the outcome. Live through Realtime, with polling as a fallback.
 */
export function CallBar() {
  const canCall = usePermission("interactions.create");
  return canCall ? <ActiveCallBar /> : null;
}

function ActiveCallBar() {
  const api = useConsoleApi();
  const { clientAccountId, staffId } = useActiveMembership();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: queryKeys.myCall(clientAccountId),
    queryFn: () => api.myCall(clientAccountId),
    refetchInterval: (q) => (q.state.data ? 5_000 : 30_000),
  });
  useEffect(
    () =>
      api.subscribeMyCalls(staffId, () => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.callsAll(clientAccountId) });
      }),
    [api, staffId, clientAccountId, queryClient],
  );

  const call = query.data;
  if (!call) return null;
  if (call.state === "ended") return <OutcomeDialog key={call.id} call={call} />;
  return <LiveCall call={call} />;
}

function LiveCall({ call }: { call: MyCall }) {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const canBook = usePermission("bookings.create");
  const end = useMutation({
    mutationFn: () => api.endCall(call.id),
    onError: (e) =>
      toast({ title: "Call not ended", description: errorMessage(e), variant: "danger" }),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.callsAll(clientAccountId) }),
  });
  const incoming = call.direction === "inbound";
  const path = partyPath(call);
  const title = callTitle(call);

  return (
    <section
      aria-label="Current call"
      className={cn(
        "flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-1.5 text-sm",
        call.state === "answered"
          ? "bg-surface-muted"
          : "bg-primary-soft text-primary-soft-foreground",
      )}
    >
      <p role="status" className="font-medium">
        {call.state === "answered"
          ? "On a call with "
          : incoming
            ? "Incoming call, pick up your phone: "
            : "Calling, your phone rings first: "}
        {path ? (
          <Link to={path} className="rounded underline focus-ring">
            {title}
          </Link>
        ) : (
          title
        )}
      </p>
      {title === call.masked ? null : <span className="font-mono text-xs">{call.masked}</span>}
      {call.language === "en" ? null : <span className="text-xs">{LANGUAGE[call.language]}</span>}
      {call.answeredAt ? <CallTimer since={call.answeredAt} /> : null}
      {call.bookings.map((b) => (
        <Link
          key={b.id}
          to={`/bookings/${b.id}`}
          title={`${b.from_city ?? "?"} → ${b.to_city ?? "?"}`}
          className="rounded font-mono text-xs underline focus-ring"
        >
          {b.ref}
        </Link>
      ))}
      <span className="ml-auto flex items-center gap-2">
        {canBook && (call.partyType === "shipper" || call.partyType === "unknown") ? (
          <Button asChild size="sm" variant="secondary" className="min-h-7">
            <Link
              to={
                call.partyType === "shipper" && call.partyId
                  ? `/bookings/new?shipper=${call.partyId}`
                  : "/bookings/new"
              }
            >
              Book for this caller
            </Link>
          </Button>
        ) : null}
        {/* An incoming call that still rings is answered or left on the phone itself. */}
        {incoming && call.state !== "answered" ? null : (
          <Button
            size="sm"
            variant="danger"
            className="min-h-7"
            loading={end.isPending}
            onClick={() => end.mutate()}
          >
            End call
          </Button>
        )}
      </span>
    </section>
  );
}

function CallTimer({ since }: { since: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span role="timer" aria-label="Call time" className="font-mono tabular-nums">
      {callLength((now - new Date(since).getTime()) / 1000)}
    </span>
  );
}
