import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { cn } from "@truckbuck/ui/lib/utils";
import { useToast } from "@truckbuck/ui/toaster";

import { CallButton } from "@/calls/call-button";
import { Kbd } from "@/components/kbd";
import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import { SelectField } from "@/components/select-field";
import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import type { EnquiryRow, InboxScope, NewEnquiryInput } from "@/data/desk-api";
import { queryKeys } from "@/data/query-keys";
import { errorMessage, normalisePhone } from "@/directory/directory-utils";
import { TextField } from "@/directory/form-bits";
import { FormDialog } from "@/directory/form-dialog";
import { useNow } from "@/hooks/use-now";
import { usePermission } from "@/hooks/use-permission";
import { useHotkeys } from "@/hotkeys/use-hotkeys";
import { formatAgo, formatDue, humanize } from "@/lib/format";
import { RequirePermission } from "@/routes/records";
import { useActiveMembership } from "@/tenant/tenant-context";

const SCOPES: { key: InboxScope; label: string }[] = [
  { key: "mine", label: "Mine" },
  { key: "queue", label: "Team queue" },
  { key: "open", label: "All open" },
];

export function EnquiryInboxRoute() {
  return (
    <RequirePermission anyOf={["enquiries.view"]}>
      <EnquiryInbox />
    </RequirePermission>
  );
}

/**
 * The enquiry inbox: website, call and WhatsApp enquiries, oldest deadline
 * first. New enquiries go round robin to an available shipper agent; the
 * first contact is due 15 minutes after arrival (account setting).
 * j / k move, Enter books, m takes it, u releases it, x marks it contacted,
 * l marks it lost, i adds an enquiry.
 */
function EnquiryInbox() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { toast } = useToast();
  const now = useNow();
  const canEdit = usePermission("enquiries.edit");
  const canCreate = usePermission("enquiries.create");
  const canBook = usePermission("bookings.create");
  const canOverride = usePermission("bookings.approve");
  const [scope, setScope] = useState<InboxScope>("mine");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [lostFor, setLostFor] = useState<EnquiryRow | null>(null);
  const [creating, setCreating] = useState(false);

  const inbox = useQuery({
    queryKey: queryKeys.enquiryInbox(membership.clientAccountId, scope),
    queryFn: () => api.listEnquiryInbox(membership.clientAccountId, scope, membership.staffId),
    refetchInterval: 30_000,
  });
  // Not yet contacted first (soonest deadline on top), then the rest, oldest first.
  const rows = [...(inbox.data ?? [])].sort(
    (a, b) =>
      Number(a.status !== "new") - Number(b.status !== "new") ||
      (a.firstContactDueAt ?? a.createdAt).localeCompare(b.firstContactDueAt ?? b.createdAt),
  );
  const index = Math.max(
    0,
    rows.findIndex((r) => r.id === selectedId),
  );
  const selected = rows[index] ?? null;

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: queryKeys.enquiryInboxAll(membership.clientAccountId),
      }),
      queryClient.invalidateQueries({
        queryKey: queryKeys.recordsAll(membership.clientAccountId, "enquiries"),
      }),
    ]);

  const claim = useMutation({
    mutationFn: ({ id, take }: { id: string; take: boolean }) => api.claimEnquiry(id, take),
    onSuccess: async (_d, { take }) => {
      await refresh();
      toast({ title: take ? "Assigned to you" : "Released to the team queue", variant: "success" });
    },
    onError: (e) =>
      toast({ title: "Not changed", description: errorMessage(e), variant: "danger" }),
  });
  const status = useMutation({
    mutationFn: ({ id, to, reason }: { id: string; to: "contacted" | "lost"; reason?: string }) =>
      api.setEnquiryStatus(id, to, reason),
    onSuccess: async (_d, { to }) => {
      await refresh();
      toast({ title: to === "lost" ? "Marked lost" : "Marked contacted", variant: "success" });
    },
    onError: (e) =>
      toast({ title: "Not changed", description: errorMessage(e), variant: "danger" }),
  });

  const mine = (row: EnquiryRow | null) => row?.assignedTo === membership.staffId;
  const canTake = (row: EnquiryRow | null) =>
    !!row && canEdit && !mine(row) && (row.assignedTo === null || canOverride);
  const canRelease = (row: EnquiryRow | null) =>
    !!row && canEdit && row.assignedTo !== null && (mine(row) || canOverride);

  useHotkeys({
    j: () => {
      const next = rows[Math.min(rows.length - 1, index + 1)];
      if (next) setSelectedId(next.id);
    },
    k: () => {
      const prev = rows[Math.max(0, index - 1)];
      if (prev) setSelectedId(prev.id);
    },
    Enter: () => {
      if (selected && canBook) void navigate(`/bookings/new?enquiry=${selected.id}`);
    },
    m: () => {
      if (selected && canTake(selected)) claim.mutate({ id: selected.id, take: true });
    },
    u: () => {
      if (selected && canRelease(selected)) claim.mutate({ id: selected.id, take: false });
    },
    x: () => {
      if (selected && canEdit && selected.status === "new")
        status.mutate({ id: selected.id, to: "contacted" });
    },
    l: () => {
      if (selected && canEdit) setLostFor(selected);
    },
    i: () => {
      if (canCreate) setCreating(true);
    },
  });

  const overdueCount = rows.filter(
    (r) => r.status === "new" && r.firstContactDueAt && formatDue(r.firstContactDueAt, now).overdue,
  ).length;

  return (
    <>
      <PageHeader
        title="Enquiries"
        description="Not yet contacted first, soonest deadline at the top. New enquiries are shared round robin among available shipper agents."
        actions={
          <>
            <Link to="/enquiries/all" className="text-sm text-link underline">
              Full list
            </Link>
            {canCreate ? (
              <Button size="sm" className="min-h-8" onClick={() => setCreating(true)}>
                New enquiry <Kbd keys="i" className="ml-1" />
              </Button>
            ) : null}
          </>
        }
      />
      <div role="tablist" aria-label="Inbox" className="mb-3 flex flex-wrap items-center gap-1">
        {SCOPES.map((s) => (
          <button
            key={s.key}
            type="button"
            role="tab"
            aria-selected={scope === s.key}
            onClick={() => {
              setScope(s.key);
              setSelectedId(null);
            }}
            className="rounded-md border px-3 py-1 text-sm focus-ring aria-selected:border-primary aria-selected:bg-primary-soft aria-selected:text-primary-soft-foreground"
          >
            {s.label}
          </button>
        ))}
        {overdueCount > 0 ? (
          <span className="ml-2 text-sm font-medium text-danger">
            {overdueCount} past the first-contact deadline
          </span>
        ) : null}
      </div>

      {inbox.isError ? (
        <p role="alert" className="text-sm text-danger">
          {inbox.error.message}
        </p>
      ) : inbox.isPending ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {scope === "mine" ? "Nothing assigned to you." : "No open enquiries."}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border bg-surface">
          <table className="w-full text-sm" aria-label="Enquiries">
            <thead className="bg-surface-muted text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-2 py-1.5 font-medium">Enquiry</th>
                <th className="px-2 py-1.5 font-medium">Contact</th>
                <th className="px-2 py-1.5 font-medium">Route</th>
                <th className="px-2 py-1.5 font-medium">Truck</th>
                <th className="px-2 py-1.5 font-medium">Status</th>
                <th className="px-2 py-1.5 font-medium">First contact</th>
                <th className="px-2 py-1.5 font-medium">Owner</th>
                <th className="px-2 py-1.5 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const due =
                  row.status === "new" && row.firstContactDueAt
                    ? formatDue(row.firstContactDueAt, now)
                    : null;
                const isSelected = row.id === selected?.id;
                return (
                  <tr
                    key={row.id}
                    aria-selected={isSelected}
                    onClick={() => setSelectedId(row.id)}
                    className={cn(
                      "border-t",
                      isSelected && "bg-primary-soft text-primary-soft-foreground",
                    )}
                  >
                    <td className="px-2 py-1.5">
                      <Link to={`/enquiries/${row.id}`} className="font-mono text-xs underline">
                        {row.ref}
                      </Link>
                      <span className="block text-xs text-muted-foreground">
                        {humanize(row.source)} · {formatAgo(row.createdAt, now)}
                      </span>
                    </td>
                    <td className="px-2 py-1.5">
                      {row.contactName ?? "—"}
                      <span className="block font-mono text-xs text-muted-foreground">
                        {row.phoneMasked ?? ""}
                      </span>
                      {row.phoneMasked ? (
                        <CallButton
                          target="enquiry"
                          id={row.id}
                          name={row.contactName ?? row.ref}
                        />
                      ) : null}
                    </td>
                    <td className="px-2 py-1.5">
                      {row.pickupText ?? "?"} → {row.dropText ?? "?"}
                    </td>
                    <td className="px-2 py-1.5">{row.truckTypeSlug ?? "—"}</td>
                    <td className="px-2 py-1.5">
                      <StatusBadge status={row.status} />
                    </td>
                    <td
                      className={cn(
                        "px-2 py-1.5",
                        due?.overdue ? "font-medium text-danger" : "text-muted-foreground",
                      )}
                    >
                      {due ? due.text : "Done"}
                    </td>
                    <td className="px-2 py-1.5">
                      {row.assignedTo === null ? (
                        <span className="text-muted-foreground">Unassigned</span>
                      ) : mine(row) ? (
                        "You"
                      ) : (
                        row.assigneeName
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      <div className="flex flex-wrap justify-end gap-1">
                        {canTake(row) ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            className="min-h-7 px-2"
                            onClick={() => claim.mutate({ id: row.id, take: true })}
                          >
                            Take
                          </Button>
                        ) : null}
                        {canRelease(row) ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="min-h-7 px-2"
                            onClick={() => claim.mutate({ id: row.id, take: false })}
                          >
                            Release
                          </Button>
                        ) : null}
                        {canEdit && row.status === "new" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="min-h-7 px-2"
                            onClick={() => status.mutate({ id: row.id, to: "contacted" })}
                          >
                            Contacted
                          </Button>
                        ) : null}
                        {canEdit ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="min-h-7 px-2"
                            onClick={() => setLostFor(row)}
                          >
                            Lost
                          </Button>
                        ) : null}
                        {canBook ? (
                          <Link
                            to={`/bookings/new?enquiry=${row.id}`}
                            className="inline-flex min-h-7 items-center rounded-md bg-primary px-2 text-sm text-primary-foreground focus-ring hover:bg-primary-hover"
                          >
                            Book
                          </Link>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <p className="mt-2 text-xs text-muted-foreground">
        <Kbd keys="j" /> <Kbd keys="k" /> move · <Kbd keys="Enter" /> book · <Kbd keys="m" /> take ·{" "}
        <Kbd keys="u" /> release · <Kbd keys="x" /> contacted · <Kbd keys="l" /> lost ·{" "}
        <Kbd keys="i" /> new enquiry
      </p>

      <ReasonDialog
        open={lostFor !== null}
        onOpenChange={(open) => {
          if (!open) setLostFor(null);
        }}
        title={`Mark ${lostFor?.ref ?? "enquiry"} lost`}
        description="Why we lost it. Used in the funnel report."
        confirmLabel="Mark lost"
        suggestions={["Price too high", "Booked elsewhere", "No truck available", "Not reachable"]}
        onConfirm={async (reason) => {
          if (lostFor) await status.mutateAsync({ id: lostFor.id, to: "lost", reason });
        }}
      />
      <NewEnquiryDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

/** An enquiry taken on a call or WhatsApp, or keyed in by hand. */
function NewEnquiryDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const truckTypes = useQuery({ queryKey: queryKeys.truckTypes(), queryFn: api.listTruckTypes });
  const blank = {
    source: "call" as NewEnquiryInput["source"],
    name: "",
    phone: "",
    pickup: "",
    drop: "",
    truck: "",
    date: "",
  };
  const [form, setForm] = useState(blank);
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (open) {
      setForm(blank);
      setError(null);
    }
  }
  const set = (key: keyof typeof blank) => (value: string) =>
    setForm((f) => ({ ...f, [key]: value }));

  const create = useMutation({
    mutationFn: (input: NewEnquiryInput) => api.createEnquiry(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.enquiryInboxAll(membership.clientAccountId),
      });
      toast({ title: "Enquiry added and assigned", variant: "success" });
      onOpenChange(false);
    },
    onError: (e) => setError(errorMessage(e)),
  });

  function submit() {
    const phone = form.phone.trim() ? normalisePhone(form.phone) : null;
    if (form.name.trim().length < 2) return setError("Enter the caller's name or company");
    if (form.phone.trim() && !phone) return setError("Enter a 10-digit mobile number");
    setError(null);
    create.mutate({
      accountId: membership.clientAccountId,
      source: form.source,
      contactName: form.name.trim(),
      phoneE164: phone ? `+91${phone}` : null,
      pickupText: form.pickup.trim() || null,
      dropText: form.drop.trim() || null,
      truckTypeSlug: form.truck || null,
      pickupDate: form.date || null,
    });
  }

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title="New enquiry"
      description="It goes to the next available shipper agent, with a 15-minute first-contact deadline."
      submitLabel="Add enquiry"
      pending={create.isPending}
      error={error}
      onSubmit={submit}
    >
      <label className="grid gap-1 text-sm font-medium" htmlFor="enquiry-source">
        Source
        <SelectField
          id="enquiry-source"
          value={form.source}
          onChange={(e) => set("source")(e.target.value)}
          aria-label="Source"
        >
          <option value="call">Call</option>
          <option value="whatsapp">WhatsApp</option>
          <option value="manual">Manual</option>
        </SelectField>
      </label>
      <TextField
        id="enquiry-name"
        label="Name or company"
        value={form.name}
        onChange={(e) => set("name")(e.target.value)}
      />
      <TextField
        id="enquiry-phone"
        label="Mobile"
        inputMode="tel"
        value={form.phone}
        onChange={(e) => set("phone")(e.target.value)}
      />
      <div className="grid grid-cols-2 gap-2">
        <TextField
          id="enquiry-pickup"
          label="From"
          value={form.pickup}
          onChange={(e) => set("pickup")(e.target.value)}
        />
        <TextField
          id="enquiry-drop"
          label="To"
          value={form.drop}
          onChange={(e) => set("drop")(e.target.value)}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="grid gap-1 text-sm font-medium">
          Truck
          <SelectField value={form.truck} onChange={(e) => set("truck")(e.target.value)}>
            <option value="">Not sure</option>
            {(truckTypes.data ?? []).map((t) => (
              <option key={t.slug} value={t.slug}>
                {t.name}
              </option>
            ))}
          </SelectField>
        </label>
        <TextField
          id="enquiry-date"
          type="date"
          label="Pickup date"
          value={form.date}
          onChange={(e) => set("date")(e.target.value)}
        />
      </div>
    </FormDialog>
  );
}
