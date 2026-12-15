import { type ReactNode, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useNavigate, useParams } from "react-router";

import {
  canRevealLead,
  canWorkLead,
  formatLeadRef,
  LEAD_STATUSES,
  LEAD_TYPE_LABELS,
  type LeadStatus,
  leadStatusNeedsReason,
  type LeadType,
} from "@truckbuck/types/ops";
import { Button } from "@truckbuck/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@truckbuck/ui/dialog";
import { useToast } from "@truckbuck/ui/toaster";
import { formatIndianMobile } from "@truckbuck/utils";

import { CallButton } from "@/calls/call-button";
import { AuditTimeline } from "@/components/audit-timeline";
import { Kbd } from "@/components/kbd";
import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import { StatusBadge } from "@/components/status-badge";
import type { LeadDetail } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { useRoles, useStaffDirectory } from "@/data/use-staff";
import { useHotkeys } from "@/hotkeys/use-hotkeys";
import { formatAgo, formatFareRange, formatFullIST, humanize } from "@/lib/format";
import { RequireCapability } from "@/routes/require-capability";
import { useActiveMembership } from "@/tenant/tenant-context";

const REVEAL_SECONDS = 60;

export function LeadDetailPage() {
  const { id = "" } = useParams();
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const navigate = useNavigate();
  const location = useLocation();
  const backTo =
    typeof (location.state as { from?: unknown } | null)?.from === "string"
      ? (location.state as { from: string }).from
      : "/leads";

  const lead = useQuery({
    queryKey: queryKeys.lead(membership.clientAccountId, id),
    queryFn: () => api.getLead(membership.clientAccountId, id),
  });

  useHotkeys({ Escape: () => void navigate(backTo) });

  if (lead.isPending) return <p className="text-sm text-muted-foreground">Loading lead…</p>;
  if (lead.isError) {
    return (
      <p role="alert" className="text-sm text-danger">
        {lead.error.message}
      </p>
    );
  }
  if (!lead.data) {
    return (
      <div className="grid gap-2">
        <PageHeader title="Lead not found" />
        <p className="text-sm text-muted-foreground">
          It doesn&apos;t exist in this account, or your role can&apos;t see this type of lead.
        </p>
        <Link to="/leads" className="text-sm text-link underline">
          Back to leads
        </Link>
      </div>
    );
  }
  return <LeadView lead={lead.data} backTo={backTo} />;
}

function LeadView({ lead, backTo }: { lead: LeadDetail; backTo: string }) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { byId, data: staff } = useStaffDirectory();
  const { byId: rolesById } = useRoles();
  const canWork = canWorkLead(membership.permissions, lead.type);
  const canReveal = canRevealLead(membership.permissions, lead.type);

  const [statusOpen, setStatusOpen] = useState(false);
  const [reasonFor, setReasonFor] = useState<LeadStatus | null>(null);
  const [revealOpen, setRevealOpen] = useState(false);
  const [revealed, setRevealed] = useState<{ phone: string; email: string | null } | null>(null);

  const history = useQuery({
    queryKey: [...queryKeys.auditAll(membership.clientAccountId), "leads", lead.id],
    queryFn: () =>
      api.auditFeed({ accountId: membership.clientAccountId, table: "leads", rowId: lead.id }),
  });

  // Revealed numbers disappear after a minute: no stale PII left on screen.
  useEffect(() => {
    if (!revealed) return;
    const timer = window.setTimeout(() => setRevealed(null), REVEAL_SECONDS * 1000);
    return () => window.clearTimeout(timer);
  }, [revealed]);

  const update = useMutation({
    mutationFn: api.updateLead,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.lead(membership.clientAccountId, lead.id),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.leadsAll(membership.clientAccountId) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.leadCounts(membership.clientAccountId),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.auditAll(membership.clientAccountId) }),
      ]);
    },
  });

  async function changeStatus(status: LeadStatus, reason?: string) {
    await update.mutateAsync({ id: lead.id, status, ...(reason ? { reason } : {}) });
    toast({ title: `Marked ${humanize(status).toLowerCase()}`, variant: "success" });
  }

  function pickStatus(status: LeadStatus) {
    setStatusOpen(false);
    if (status === lead.status) return;
    if (leadStatusNeedsReason(lead.status, status)) setReasonFor(status);
    else
      void changeStatus(status).catch((error: unknown) =>
        toast({ title: "Not saved", description: (error as Error).message, variant: "danger" }),
      );
  }

  async function assignToMe() {
    try {
      await update.mutateAsync({ id: lead.id, assignedTo: membership.staffId });
      toast({ title: "Assigned to you", variant: "success" });
    } catch (error) {
      toast({ title: "Not assigned", description: (error as Error).message, variant: "danger" });
    }
  }

  const anyDialog = statusOpen || reasonFor !== null || revealOpen;
  useHotkeys(
    canWork
      ? {
          s: () => setStatusOpen(true),
          m: () => void assignToMe(),
          ...(canReveal ? { r: () => setRevealOpen(true) } : {}),
        }
      : {},
    !anyDialog,
  );

  const fare = formatFareRange(lead.fareMinPaise, lead.fareMaxPaise);
  const owner = lead.assignedTo ? byId.get(lead.assignedTo) : undefined;
  const assignable = (staff ?? []).filter(
    (member) =>
      member.active && canWorkLead(rolesById.get(member.roleId)?.permissions ?? [], lead.type),
  );

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-base text-muted-foreground">
              {formatLeadRef(lead.ref)}
            </span>
            {lead.name}
            <StatusBadge status={lead.status} />
          </span>
        }
        description={`${LEAD_TYPE_LABELS[lead.type as LeadType] ?? humanize(lead.type)} · received ${formatAgo(lead.createdAt)} (${formatFullIST(lead.createdAt)} IST)`}
        actions={
          <>
            <Link to={backTo} className="text-sm text-link underline">
              Back to leads <Kbd keys="Escape" className="ml-1" />
            </Link>
          </>
        }
      />

      {canWork ? (
        <div
          className="mb-3 flex flex-wrap items-center gap-2"
          role="toolbar"
          aria-label="Lead actions"
        >
          <Button size="sm" className="min-h-8" onClick={() => setStatusOpen(true)}>
            Change status <Kbd keys="s" />
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="min-h-8"
            disabled={lead.assignedTo === membership.staffId}
            onClick={() => void assignToMe()}
          >
            Assign to me <Kbd keys="m" />
          </Button>
          <label className="flex items-center gap-1 text-sm">
            Owner
            <select
              className="h-8 rounded-md border border-border-strong bg-surface px-2 text-sm focus-ring"
              value={lead.assignedTo ?? ""}
              onChange={(event) =>
                void update
                  .mutateAsync({ id: lead.id, assignedTo: event.target.value || null })
                  .catch((error: unknown) =>
                    toast({
                      title: "Not assigned",
                      description: (error as Error).message,
                      variant: "danger",
                    }),
                  )
              }
            >
              <option value="">Unassigned</option>
              {assignable.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.fullName}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : (
        <p className="mb-3 rounded-md bg-surface-muted px-3 py-2 text-sm text-muted-foreground">
          Read-only for your role.
        </p>
      )}

      <div className="grid gap-3 lg:grid-cols-[1fr_22rem]">
        <section aria-labelledby="lead-contact" className="grid content-start gap-3">
          <Panel title="Contact" id="lead-contact">
            <Facts>
              <Fact label="Phone">
                {revealed ? (
                  <span className="flex flex-wrap items-center gap-2">
                    <a className="font-mono text-link underline" href={`tel:${revealed.phone}`}>
                      {formatIndianMobile(revealed.phone) ?? revealed.phone}
                    </a>
                    <span className="text-xs text-muted-foreground">
                      hides after {REVEAL_SECONDS} s
                    </span>
                  </span>
                ) : (
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono">{lead.phoneMasked}</span>
                    <CallButton target="lead" id={lead.id} name={lead.name ?? "this lead"} />
                    {canReveal ? (
                      <Button
                        size="sm"
                        variant="link"
                        onClick={() => setRevealOpen(true)}
                        aria-keyshortcuts="r"
                      >
                        Reveal (audited)
                      </Button>
                    ) : null}
                  </span>
                )}
              </Fact>
              <Fact label="Email">
                {revealed ? (revealed.email ?? "—") : (lead.emailMasked ?? "—")}
              </Fact>
              <Fact label="Company">{lead.company ?? "—"}</Fact>
              <Fact label="City">{lead.city ?? "—"}</Fact>
              <Fact label="Owner">{owner?.fullName ?? "Unassigned"}</Fact>
              <Fact label="Consent to contact">{lead.consentContact ? "Yes" : "No"}</Fact>
              <Fact label="Language">{lead.locale}</Fact>
            </Facts>
          </Panel>

          <Panel title="Request" id="lead-request">
            <Facts>
              <Fact label="Truck">{lead.truckTypeSlug ?? "—"}</Fact>
              <Fact label="Material">{lead.material ?? "—"}</Fact>
              <Fact label="Weight">
                {lead.weightTonnes != null ? `${lead.weightTonnes} t` : "—"}
              </Fact>
              <Fact label="Distance">
                {lead.distanceKm != null ? `${lead.distanceKm} km` : "—"}
              </Fact>
              <Fact label="Pickup date">{lead.pickupDate ?? "—"}</Fact>
              <Fact label="Website estimate">{fare ?? "—"}</Fact>
              <Fact label="Pickup">{placeLabel(lead.pickup)}</Fact>
              <Fact label="Drop">{placeLabel(lead.drop)}</Fact>
              <Fact label="Source page">{lead.sourcePath ?? "—"}</Fact>
            </Facts>
            {Object.keys(lead.details).length > 0 ? (
              <details className="mt-2 text-xs">
                <summary className="cursor-pointer text-muted-foreground">Form details</summary>
                <pre className="rounded mt-1 overflow-x-auto bg-surface-muted p-2">
                  {JSON.stringify(lead.details, null, 2)}
                </pre>
              </details>
            ) : null}
          </Panel>
        </section>

        <Panel title="History" id="lead-history">
          {history.isError ? (
            <p className="text-sm text-danger">{history.error.message}</p>
          ) : (
            <AuditTimeline
              entries={history.data ?? []}
              describeValue={(column, value) =>
                column === "assigned_to" && typeof value === "string"
                  ? (byId.get(value)?.fullName ?? "Staff")
                  : undefined
              }
            />
          )}
        </Panel>
      </div>

      <Dialog open={statusOpen} onOpenChange={setStatusOpen}>
        <DialogContent className="max-w-sm gap-3 p-5">
          <DialogHeader>
            <DialogTitle className="text-lg">Change status</DialogTitle>
          </DialogHeader>
          <ul className="grid gap-1" aria-label="Statuses">
            {LEAD_STATUSES.map((status, index) => (
              <li key={status}>
                <button
                  type="button"
                  disabled={status === lead.status}
                  className="flex w-full items-center justify-between rounded-md border px-3 py-1.5 text-left text-sm focus-ring hover:bg-surface-muted disabled:opacity-50"
                  onClick={() => pickStatus(status)}
                  // eslint-disable-next-line jsx-a11y/no-autofocus -- keyboard flow: s, then arrow/Enter
                  autoFocus={index === 0 && status !== lead.status}
                >
                  <span>{humanize(status)}</span>
                  <span className="text-xs text-muted-foreground">
                    {status === lead.status
                      ? "current"
                      : leadStatusNeedsReason(lead.status, status)
                        ? "needs a reason"
                        : ""}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      <ReasonDialog
        open={reasonFor !== null}
        onOpenChange={(open) => {
          if (!open) setReasonFor(null);
        }}
        title={reasonFor ? `Mark as ${humanize(reasonFor).toLowerCase()}` : "Change status"}
        description="This is an override. The reason is stored in the audit log with your name."
        confirmLabel="Save status"
        suggestions={
          reasonFor === "spam"
            ? ["Test or junk submission", "Not a real enquiry"]
            : reasonFor === "lost"
              ? [
                  "Chose another transporter",
                  "Price too high",
                  "Not reachable after 3 calls",
                  "Load cancelled",
                ]
              : ["Customer called back", "Closed by mistake"]
        }
        onConfirm={async (reason) => {
          if (reasonFor) await changeStatus(reasonFor, reason);
        }}
      />

      <ReasonDialog
        open={revealOpen}
        onOpenChange={setRevealOpen}
        title="Reveal contact details"
        description="The number shows for 60 seconds. Your name, the time and the reason go in the audit log."
        confirmLabel="Reveal"
        suggestions={[
          "Calling back about the enquiry",
          "Customer asked for a callback",
          "Number check during call",
        ]}
        onConfirm={async (reason) => {
          const contact = await api.revealLeadContact(lead.id, reason);
          setRevealed(contact);
          await queryClient.invalidateQueries({
            queryKey: queryKeys.auditAll(membership.clientAccountId),
          });
        }}
      />
    </>
  );
}

function placeLabel(value: unknown): string {
  if (typeof value === "object" && value !== null) {
    const place = value as Record<string, unknown>;
    const label = place.label ?? place.name ?? place.address ?? place.description;
    if (typeof label === "string") return label;
  }
  return "—";
}

function Panel({ title, id, children }: { title: string; id: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="rounded-lg border bg-surface p-3">
      <h2 id={id} className="mb-2 text-sm font-semibold">
        {title}
      </h2>
      {children}
    </section>
  );
}

function Facts({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-[8.5rem_1fr] gap-x-3 gap-y-1 text-sm">{children}</dl>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </>
  );
}

/** Route entry: hidden from roles without leads.view (the database refuses them too). */
export function LeadDetailRoute() {
  return (
    <RequireCapability capability="leads.view">
      <LeadDetailPage />
    </RequireCapability>
  );
}
