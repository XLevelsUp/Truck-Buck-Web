import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";

import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import { useConsoleApi } from "@/data/console-api-context";
import type { FareApproval } from "@/data/desk-api";
import type { CounterApproval } from "@/data/dispatch-api";
import { queryKeys } from "@/data/query-keys";
import type { PodToVerify } from "@/data/trips-api";
import { errorMessage } from "@/directory/directory-utils";
import { usePermission } from "@/hooks/use-permission";
import { formatAgo, formatRupees } from "@/lib/format";
import { RequirePermission } from "@/routes/records";
import { useActiveMembership } from "@/tenant/tenant-context";

export function FareApprovalsRoute() {
  return (
    <RequirePermission anyOf={["bookings.approve", "dispatch.approve", "trips.approve"]}>
      <Approvals />
    </RequirePermission>
  );
}

function Approvals() {
  const canFare = usePermission("bookings.approve");
  const canCounter = usePermission("dispatch.approve");
  const canPod = usePermission("trips.approve");
  return (
    <>
      <PageHeader
        title="Approvals"
        description="Fares below an agent's limit, counter offers below the minimum margin and PODs to verify. You can't decide your own request."
      />
      <div className="grid gap-5">
        {canFare ? <FareApprovals /> : null}
        {canCounter ? <CounterApprovals /> : null}
        {canPod ? <PodApprovals /> : null}
      </div>
    </>
  );
}

/**
 * Fares under an agent's limit, waiting for a team lead. Maker-checker: the
 * database refuses a decision on your own request, and a rejection needs a
 * note. The agent is notified either way.
 */
function FareApprovals() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [rejecting, setRejecting] = useState<FareApproval | null>(null);

  const list = useQuery({
    queryKey: queryKeys.fareApprovalsAll(membership.clientAccountId),
    queryFn: () => api.listFareApprovals(membership.clientAccountId),
    refetchInterval: 30_000,
  });

  const decide = useMutation({
    mutationFn: ({ id, approve, note }: { id: string; approve: boolean; note?: string }) =>
      api.decideFareApproval(id, approve, note),
    onSuccess: async (_d, { approve }) => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.fareApprovalsAll(membership.clientAccountId),
      });
      toast({
        title: approve ? "Approved: agent notified" : "Rejected: agent notified",
        variant: "success",
      });
    },
    onError: (e) =>
      toast({ title: "Not decided", description: errorMessage(e), variant: "danger" }),
  });

  const rows = list.data ?? [];
  return (
    <section aria-labelledby="fare-approvals">
      <h2 id="fare-approvals" className="mb-2 text-sm font-semibold">
        Fares
      </h2>
      {list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {list.error.message}
        </p>
      ) : list.isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing waiting.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-surface">
          <table className="w-full text-sm" aria-label="Fare approvals">
            <thead className="bg-surface-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 font-medium">Quote</th>
                <th className="px-2 py-1.5 font-medium">Agent</th>
                <th className="px-2 py-1.5 text-right font-medium">Asked</th>
                <th className="px-2 py-1.5 text-right font-medium">Their limit</th>
                <th className="px-2 py-1.5 text-right font-medium">Suggested</th>
                <th className="px-2 py-1.5 font-medium">Reason</th>
                <th className="px-2 py-1.5 font-medium">
                  <span className="sr-only">Decision</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => {
                const off =
                  a.suggestedPaise > 0
                    ? Math.round(
                        ((a.suggestedPaise - a.requestedFarePaise) / a.suggestedPaise) * 1000,
                      ) / 10
                    : 0;
                return (
                  <tr key={a.id} className="border-t">
                    <td className="px-2 py-1.5">
                      <span className="font-mono text-xs">{a.quoteRef ?? "—"}</span>
                      <span className="block text-xs text-muted-foreground">{a.route ?? ""}</span>
                    </td>
                    <td className="px-2 py-1.5">
                      {a.requestedByName ?? "—"}
                      <span className="block text-xs text-muted-foreground">
                        {formatAgo(a.createdAt)}
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-right font-medium">
                      {formatRupees(a.requestedFarePaise)}
                      <span className="block text-xs font-normal text-muted-foreground">
                        {off}% off
                      </span>
                    </td>
                    <td className="px-2 py-1.5 text-right">{formatRupees(a.floorPaise)}</td>
                    <td className="px-2 py-1.5 text-right">{formatRupees(a.suggestedPaise)}</td>
                    <td className="max-w-72 px-2 py-1.5 break-words">{a.reason}</td>
                    <td className="px-2 py-1.5">
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          className="min-h-7 px-2"
                          disabled={decide.isPending}
                          onClick={() => decide.mutate({ id: a.id, approve: true })}
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="min-h-7 px-2"
                          disabled={decide.isPending}
                          onClick={() => setRejecting(a)}
                        >
                          Reject
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ReasonDialog
        open={rejecting !== null}
        onOpenChange={(open) => {
          if (!open) setRejecting(null);
        }}
        title={`Reject ${rejecting ? formatRupees(rejecting.requestedFarePaise) : "fare"}`}
        description="The agent sees this note."
        confirmLabel="Reject"
        suggestions={[
          "Margin too low for this lane",
          "Offer the suggested fare first",
          "Use the contract rate",
        ]}
        onConfirm={async (note) => {
          if (rejecting) await decide.mutateAsync({ id: rejecting.id, approve: false, note });
        }}
      />
    </section>
  );
}

/**
 * Counter offers that leave less than the minimum margin (dispatch.approve).
 * Approving lets the agent accept that counter; the agent is notified with a
 * link back to the dispatch desk.
 */
function CounterApprovals() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [rejecting, setRejecting] = useState<CounterApproval | null>(null);

  const list = useQuery({
    queryKey: queryKeys.counterApprovals(membership.clientAccountId),
    queryFn: () => api.listCounterApprovals(membership.clientAccountId),
    refetchInterval: 30_000,
  });
  const decide = useMutation({
    mutationFn: ({ id, approve, note }: { id: string; approve: boolean; note?: string }) =>
      api.decideFareApproval(id, approve, note),
    onSuccess: async (_d, { approve }) => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.dispatchAll(membership.clientAccountId),
      });
      toast({
        title: approve ? "Counter approved: agent notified" : "Counter rejected: agent notified",
        variant: "success",
      });
    },
    onError: (e) =>
      toast({ title: "Not decided", description: errorMessage(e), variant: "danger" }),
  });

  const rows = list.data ?? [];
  return (
    <section aria-labelledby="counter-approvals">
      <h2 id="counter-approvals" className="mb-2 text-sm font-semibold">
        Counter offers
      </h2>
      {list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {list.error.message}
        </p>
      ) : list.isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing waiting.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-surface">
          <table className="w-full text-sm" aria-label="Counter approvals">
            <thead className="bg-surface-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 font-medium">Booking</th>
                <th className="px-2 py-1.5 font-medium">Agent</th>
                <th className="px-2 py-1.5 text-right font-medium">Counter</th>
                <th className="px-2 py-1.5 text-right font-medium">Most without approval</th>
                <th className="px-2 py-1.5 text-right font-medium">Target</th>
                <th className="px-2 py-1.5 font-medium">Reason</th>
                <th className="px-2 py-1.5 font-medium">
                  <span className="sr-only">Decision</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id} className="border-t">
                  <td className="px-2 py-1.5">
                    {a.bookingId ? (
                      <Link
                        to={`/dispatch?booking=${a.bookingId}`}
                        className="font-mono text-xs underline"
                      >
                        {a.bookingRef ?? "Booking"}
                      </Link>
                    ) : (
                      "—"
                    )}
                    <span className="block text-xs text-muted-foreground">
                      {a.transporterName ?? ""}
                    </span>
                  </td>
                  <td className="px-2 py-1.5">
                    {a.requestedByName ?? "—"}
                    <span className="block text-xs text-muted-foreground">
                      {formatAgo(a.createdAt)}
                    </span>
                  </td>
                  <td className="px-2 py-1.5 text-right font-medium">
                    {formatRupees(a.counterPaise)}
                  </td>
                  <td className="px-2 py-1.5 text-right">{formatRupees(a.maxPaise)}</td>
                  <td className="px-2 py-1.5 text-right">{formatRupees(a.targetPaise)}</td>
                  <td className="max-w-72 px-2 py-1.5 break-words">{a.reason}</td>
                  <td className="px-2 py-1.5">
                    <div className="flex justify-end gap-1">
                      <Button
                        size="sm"
                        className="min-h-7 px-2"
                        disabled={decide.isPending}
                        onClick={() => decide.mutate({ id: a.id, approve: true })}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="min-h-7 px-2"
                        disabled={decide.isPending}
                        onClick={() => setRejecting(a)}
                      >
                        Reject
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ReasonDialog
        open={rejecting !== null}
        onOpenChange={(open) => {
          if (!open) setRejecting(null);
        }}
        title={`Reject the ${rejecting ? formatRupees(rejecting.counterPaise) : ""} counter`}
        description="The agent sees this note."
        confirmLabel="Reject"
        suggestions={[
          "Margin too low",
          "Offer the next transporter first",
          "Negotiate to the target",
        ]}
        onConfirm={async (note) => {
          if (rejecting) await decide.mutateAsync({ id: rejecting.id, approve: false, note });
        }}
      />
    </section>
  );
}

/**
 * PODs waiting for verification (trips.approve). Maker-checker: whoever
 * submitted a POD can't verify it. Verifying moves the booking to POD verified
 * and queues the delivery message; rejecting tells the submitter why.
 */
function PodApprovals() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [rejecting, setRejecting] = useState<PodToVerify | null>(null);

  const list = useQuery({
    queryKey: queryKeys.podsToVerify(membership.clientAccountId),
    queryFn: () => api.podsToVerify(membership.clientAccountId),
    refetchInterval: 30_000,
  });
  const decide = useMutation({
    mutationFn: ({ id, approve, reason }: { id: string; approve: boolean; reason?: string }) =>
      api.verifyPod(id, approve, reason),
    onSuccess: async (_d, { approve }) => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.tripsAll(membership.clientAccountId),
      });
      toast({
        title: approve ? "POD verified: delivery message queued" : "POD rejected: submitter told",
        variant: "success",
      });
    },
    onError: (e) =>
      toast({ title: "Not decided", description: errorMessage(e), variant: "danger" }),
  });

  const rows = list.data ?? [];
  return (
    <section aria-labelledby="pod-approvals">
      <h2 id="pod-approvals" className="mb-2 text-sm font-semibold">
        POD to verify
      </h2>
      {list.isError ? (
        <p role="alert" className="text-sm text-danger">
          {list.error.message}
        </p>
      ) : list.isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing waiting.</p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-surface">
          <table className="w-full text-sm" aria-label="PODs to verify">
            <thead className="bg-surface-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 font-medium">Booking</th>
                <th className="px-2 py-1.5 font-medium">Received by</th>
                <th className="px-2 py-1.5 text-right font-medium">Packages</th>
                <th className="px-2 py-1.5 font-medium">Notes</th>
                <th className="px-2 py-1.5 font-medium">Submitted</th>
                <th className="px-2 py-1.5 font-medium">
                  <span className="sr-only">Decision</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.podId} className="border-t">
                  <td className="px-2 py-1.5">
                    <Link
                      to={`/trips?booking=${p.bookingId}`}
                      className="font-mono text-xs underline"
                    >
                      {p.ref}
                    </Link>
                    <span className="block text-xs text-muted-foreground">
                      {p.shipperName ?? ""} · {p.files} file{p.files === 1 ? "" : "s"}
                    </span>
                  </td>
                  <td className="px-2 py-1.5">{p.receivedBy ?? "—"}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">
                    {p.packagesReceived ?? "—"}
                    {p.bookedPackages ? ` / ${p.bookedPackages}` : ""}
                  </td>
                  <td className="max-w-64 px-2 py-1.5 break-words">
                    {[p.shortageNotes, p.damageNotes].filter(Boolean).join(" · ") || "—"}
                  </td>
                  <td className="px-2 py-1.5">
                    {p.submittedBy ?? "—"}
                    <span className="block text-xs text-muted-foreground">
                      {formatAgo(p.submittedAt)}
                    </span>
                  </td>
                  <td className="px-2 py-1.5">
                    {p.submittedByMe ? (
                      <span className="text-xs text-muted-foreground">
                        Yours: someone else verifies
                      </span>
                    ) : (
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          className="min-h-7 px-2"
                          disabled={decide.isPending}
                          onClick={() => decide.mutate({ id: p.podId, approve: true })}
                        >
                          Verify
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="min-h-7 px-2"
                          disabled={decide.isPending}
                          onClick={() => setRejecting(p)}
                        >
                          Reject
                        </Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <ReasonDialog
        open={rejecting !== null}
        onOpenChange={(open) => {
          if (!open) setRejecting(null);
        }}
        title={`Reject the POD for ${rejecting?.ref ?? "the booking"}`}
        description="The submitter is told why and asked for a new one."
        confirmLabel="Reject"
        suggestions={["Stamp or signature not readable", "Wrong document", "Packages do not match"]}
        onConfirm={async (reason) => {
          if (rejecting) await decide.mutateAsync({ id: rejecting.podId, approve: false, reason });
        }}
      />
    </section>
  );
}
