import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";

import { formatINR } from "@truckbuck/utils";

import { StatusBadge } from "@/components/status-badge";
import type { RelatedQuery } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { formatShortIST } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

export type RelatedColumn = [
  key: string,
  label: string,
  kind?: "money" | "when" | "status" | "link",
];

const str = (value: unknown): string =>
  typeof value === "string" ? value : typeof value === "number" ? String(value) : "";

function cell(
  row: Record<string, unknown>,
  key: string,
  kind: RelatedColumn[2],
  linkBase?: string,
) {
  const value = row[key];
  if (value === null || value === undefined || value === "") return "—";
  if (kind === "money" && typeof value === "number") return formatINR(value);
  if (kind === "when") return formatShortIST(str(value));
  if (kind === "status") return <StatusBadge status={str(value)} />;
  if (kind === "link" && linkBase) {
    return (
      <Link to={`${linkBase}/${str(row.id)}`} className="font-mono text-xs text-link underline">
        {str(value)}
      </Link>
    );
  }
  return str(value);
}

/** A short list of rows linked to a record (a shipper's bookings, tickets, calls). */
export function RelatedList({
  table,
  column,
  value,
  columns,
  linkBase,
  empty,
}: {
  table: RelatedQuery["table"];
  column: string;
  value: string;
  columns: RelatedColumn[];
  linkBase?: string;
  empty: string;
}) {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const rows = useQuery({
    queryKey: queryKeys.related(clientAccountId, table, column, value),
    queryFn: () => api.relatedRows({ accountId: clientAccountId, table, column, value, limit: 25 }),
  });

  if (rows.isError) {
    return (
      <p role="alert" className="text-sm text-danger">
        {rows.error.message}
      </p>
    );
  }
  if (rows.isPending) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (rows.data.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b text-left text-xs text-muted-foreground">
          {columns.map(([key, label]) => (
            <th key={key} scope="col" className="py-1 pr-2 font-semibold">
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.data.map((row, index) => (
          <tr key={str(row.id) || index} className="border-b last:border-0">
            {columns.map(([key, , kind]) => (
              <td key={key} className="py-1 pr-2">
                {cell(row, key, kind, linkBase)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
