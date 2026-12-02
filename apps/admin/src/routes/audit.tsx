import { useMemo } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Link, useSearchParams } from "react-router";

import { STAFF_ROLE_LABELS, type StaffRole } from "@truckbuck/types/ops";
import { Button } from "@truckbuck/ui/button";

import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { SelectField } from "@/components/select-field";
import type { AuditEntry } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { formatAuditValue, formatFullIST, formatShortIST, humanize } from "@/lib/format";
import { RequireCapability } from "@/routes/require-capability";
import { useActiveMembership } from "@/tenant/tenant-context";

const PAGE = 100;
const TABLES = ["leads", "staff", "teams", "client_accounts"] as const;

function summarize(entry: AuditEntry): string {
  if (entry.action === "REVEAL") return "Viewed phone / email";
  if (entry.action === "INSERT") return "Created";
  if (entry.action === "DELETE") return "Deleted";
  return (entry.changed ?? [])
    .map(
      (column) =>
        `${humanize(column)}: ${formatAuditValue(entry.before?.[column])} → ${formatAuditValue(entry.after?.[column])}`,
    )
    .join("; ");
}

/** Read-only audit feed for super admins, ops managers and QA. Newest first. */
export function AuditPage() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const [params, setParams] = useSearchParams();
  const table = params.get("table") ?? undefined;

  const feed = useInfiniteQuery({
    queryKey: queryKeys.audit({
      accountId: membership.clientAccountId,
      ...(table ? { table } : {}),
    }),
    queryFn: ({ pageParam }) =>
      api.auditFeed({
        accountId: membership.clientAccountId,
        limit: PAGE,
        ...(table ? { table } : {}),
        ...(pageParam ? { beforeId: pageParam } : {}),
      }),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.length === PAGE ? last[last.length - 1]?.id : undefined),
  });
  const rows = useMemo(() => feed.data?.pages.flat() ?? [], [feed.data]);

  const columns = useMemo<ColumnDef<AuditEntry, unknown>[]>(
    () => [
      {
        header: "When (IST)",
        cell: ({ row }) => (
          <time dateTime={row.original.at} title={formatFullIST(row.original.at)}>
            {formatShortIST(row.original.at)}
          </time>
        ),
      },
      {
        header: "Who",
        cell: ({ row }) => (
          <span>
            {row.original.actorName}
            {row.original.actorStaffRole ? (
              <span className="text-xs text-muted-foreground">
                {" "}
                ·{" "}
                {STAFF_ROLE_LABELS[row.original.actorStaffRole as StaffRole] ??
                  row.original.actorStaffRole}
              </span>
            ) : null}
          </span>
        ),
      },
      { header: "Action", cell: ({ row }) => humanize(row.original.action.toLowerCase()) },
      {
        header: "Record",
        cell: ({ row }) =>
          row.original.tableName === "leads" && row.original.rowId ? (
            <Link className="text-link underline" to={`/leads/${row.original.rowId}`}>
              Lead
            </Link>
          ) : (
            humanize(row.original.tableName)
          ),
      },
      {
        header: "Change",
        cell: ({ row }) => (
          <span className="block max-w-md truncate" title={summarize(row.original)}>
            {summarize(row.original)}
          </span>
        ),
      },
      {
        header: "Reason",
        cell: ({ row }) => (
          <span className="block max-w-xs truncate" title={row.original.reason ?? ""}>
            {row.original.reason ?? "—"}
          </span>
        ),
      },
    ],
    [],
  );

  return (
    <>
      <PageHeader
        title="Audit log"
        description="Every write and every contact reveal: who, when, before, after and why. Phone and email values are redacted."
      />
      <div className="mb-2 flex items-center gap-2">
        <label className="flex items-center gap-1 text-sm">
          Record type
          <SelectField
            value={table ?? ""}
            onChange={(event) => {
              const next = new URLSearchParams(params);
              if (event.target.value) next.set("table", event.target.value);
              else next.delete("table");
              setParams(next, { replace: true });
            }}
          >
            <option value="">All</option>
            {TABLES.map((t) => (
              <option key={t} value={t}>
                {humanize(t)}
              </option>
            ))}
          </SelectField>
        </label>
        {feed.isError ? (
          <span role="alert" className="text-sm text-danger">
            {feed.error.message}
          </span>
        ) : null}
      </div>
      <DataTable
        data={rows}
        columns={columns}
        caption="Audit log, newest first"
        getRowId={(row) => String(row.id)}
        loading={feed.isPending}
        emptyMessage="No audit entries."
      />
      {feed.hasNextPage ? (
        <Button
          size="sm"
          variant="secondary"
          className="mt-2 min-h-8"
          loading={feed.isFetchingNextPage}
          onClick={() => void feed.fetchNextPage()}
        >
          Load older entries
        </Button>
      ) : null}
    </>
  );
}

/** Route entry: hidden from roles without audit.view_all (the database refuses them too). */
export function AuditRoute() {
  return (
    <RequireCapability capability="audit.view_all">
      <AuditPage />
    </RequireCapability>
  );
}
