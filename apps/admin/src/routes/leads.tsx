import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { useNavigate, useSearchParams } from "react-router";

import {
  canReadLead,
  formatLeadRef,
  LEAD_STATUSES,
  LEAD_TYPE_LABELS,
  LEAD_TYPES,
  type LeadStatus,
  LeadStatusSchema,
  type LeadType,
} from "@truckbuck/types/ops";
import { Badge } from "@truckbuck/ui/badge";

import { DataTable, Pager } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { SelectField } from "@/components/select-field";
import { StatusBadge } from "@/components/status-badge";
import type { LeadRow } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { useStaffDirectory } from "@/data/use-staff";
import { formatAgo, formatFullIST, humanize } from "@/lib/format";
import { RequireCapability } from "@/routes/require-capability";
import { useActiveMembership } from "@/tenant/tenant-context";

const PAGE_SIZE = 50;

/**
 * Leads from the website (and, from phase 2, created by agents). Filters live
 * in the URL so a link reproduces the view. Shows only the lead types this
 * role may read; phones are always masked here.
 */
export function LeadsPage() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { byId } = useStaffDirectory();

  const statusParam = params.get("status");
  const status: LeadStatus | "open" | undefined =
    statusParam === "open" ? "open" : (LeadStatusSchema.safeParse(statusParam).data ?? undefined);
  const type = params.get("type") ?? undefined;
  const mine = params.get("mine") === "1";
  const page = Math.max(0, Number(params.get("page") ?? 0) || 0);

  const readableTypes = LEAD_TYPES.filter((t) => canReadLead(membership.permissions, t));

  const listParams = {
    accountId: membership.clientAccountId,
    page,
    pageSize: PAGE_SIZE,
    ...(status ? { status } : {}),
    ...(type ? { type } : {}),
    ...(mine ? { assignedTo: membership.staffId } : {}),
  };
  const leads = useQuery({
    queryKey: queryKeys.leads(listParams),
    queryFn: () => api.listLeads(listParams),
    placeholderData: keepPreviousData,
  });

  function setFilter(key: string, value: string | null) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    if (key !== "page") next.delete("page");
    setParams(next, { replace: true });
  }

  const columns = useMemo<ColumnDef<LeadRow, unknown>[]>(
    () => [
      {
        header: "Lead",
        size: 80,
        cell: ({ row }) => (
          <span className="font-mono text-xs">{formatLeadRef(row.original.ref)}</span>
        ),
      },
      {
        header: "Received",
        size: 90,
        cell: ({ row }) => (
          <time
            dateTime={row.original.createdAt}
            title={`${formatFullIST(row.original.createdAt)} IST`}
          >
            {formatAgo(row.original.createdAt)}
          </time>
        ),
      },
      {
        header: "Name",
        cell: ({ row }) => (
          <span className="flex items-center gap-1.5">
            <span className="max-w-48 truncate font-medium">{row.original.name}</span>
            {row.original.isTest ? (
              <Badge variant="neutral" className="px-1.5 py-0 text-[0.625rem]">
                test
              </Badge>
            ) : null}
          </span>
        ),
      },
      {
        header: "Phone",
        size: 130,
        cell: ({ row }) => <span className="font-mono text-xs">{row.original.phoneMasked}</span>,
      },
      {
        header: "Type",
        cell: ({ row }) =>
          LEAD_TYPE_LABELS[row.original.type as LeadType] ?? humanize(row.original.type),
      },
      { header: "City", cell: ({ row }) => row.original.city ?? "—" },
      {
        header: "Company",
        cell: ({ row }) => (
          <span className="block max-w-40 truncate">{row.original.company ?? "—"}</span>
        ),
      },
      {
        header: "Status",
        size: 90,
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        header: "Owner",
        cell: ({ row }) =>
          row.original.assignedTo ? (byId.get(row.original.assignedTo)?.fullName ?? "Staff") : "—",
      },
    ],
    [byId],
  );

  const total = leads.data?.total ?? 0;

  return (
    <>
      <PageHeader
        title="Leads"
        description="Website enquiries. Phones are masked; reveal from a lead with a reason."
      />
      <div className="mb-2 flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
        <label className="flex items-center gap-1 text-sm">
          Status
          <SelectField
            value={statusParam ?? ""}
            onChange={(e) => setFilter("status", e.target.value || null)}
          >
            <option value="">All</option>
            <option value="open">Open (new + contacted)</option>
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {humanize(s)}
              </option>
            ))}
          </SelectField>
        </label>
        <label className="flex items-center gap-1 text-sm">
          Type
          <SelectField
            value={type ?? ""}
            onChange={(e) => setFilter("type", e.target.value || null)}
          >
            <option value="">All I can see</option>
            {readableTypes.map((t) => (
              <option key={t} value={t}>
                {LEAD_TYPE_LABELS[t]}
              </option>
            ))}
          </SelectField>
        </label>
        <label className="flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={mine}
            onChange={(e) => setFilter("mine", e.target.checked ? "1" : null)}
            className="size-4 accent-primary"
          />
          Assigned to me
        </label>
        {leads.isError ? (
          <span role="alert" className="text-sm text-danger">
            {leads.error.message}
          </span>
        ) : null}
      </div>
      <DataTable
        data={leads.data?.rows ?? []}
        columns={columns}
        caption="Leads, newest first"
        getRowId={(row) => row.id}
        onOpen={(row) => void navigate(`/leads/${row.id}`, { state: { from: `/leads?${params}` } })}
        loading={leads.isPending}
        emptyMessage="No leads match these filters."
      />
      <Pager
        page={page}
        pageSize={PAGE_SIZE}
        total={total}
        onPage={(next) => setFilter("page", next > 0 ? String(next) : null)}
      />
    </>
  );
}

/** Route entry: hidden from roles without leads.view (the database refuses them too). */
export function LeadsRoute() {
  return (
    <RequireCapability capability="leads.view">
      <LeadsPage />
    </RequireCapability>
  );
}
