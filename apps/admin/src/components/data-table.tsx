import { useRef, useState } from "react";
import { type ColumnDef, flexRender, getCoreRowModel, useReactTable } from "@tanstack/react-table";

import { cn } from "@truckbuck/ui/lib/utils";

import { useHotkeys } from "@/hotkeys/use-hotkeys";

interface DataTableProps<T> {
  data: readonly T[];
  columns: ColumnDef<T, unknown>[];
  caption: string;
  getRowId: (row: T) => string;
  /** Enter / click on a row. */
  onOpen?: (row: T) => void;
  emptyMessage?: string;
  loading?: boolean;
  /** compact: 32px rows (default); comfortable: 40px. */
  density?: "compact" | "comfortable";
}

/**
 * Dense, keyboard-first table (TanStack Table, server-side paging). 32px rows
 * fit ~18 rows on a 1366×768 screen. j/k or the arrow keys move the
 * selection; Enter opens. Rows are focusable so screen readers follow along.
 */
export function DataTable<T>({
  data,
  columns,
  caption,
  getRowId,
  onOpen,
  emptyMessage = "Nothing here.",
  loading = false,
  density = "compact",
}: DataTableProps<T>) {
  // TanStack Table v8 returns functions the React Compiler cannot memoize; it skips this component.
  // eslint-disable-next-line react-hooks/incompatible-library -- known v8 limitation, see above
  const table = useReactTable({
    data: data as T[],
    columns,
    getCoreRowModel: getCoreRowModel(),
    getRowId,
    manualPagination: true,
  });
  const rows = table.getRowModel().rows;
  const [active, setActive] = useState(-1);
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);

  // New page of data: drop the selection (state reset during render, not in an effect).
  const [shownData, setShownData] = useState(data);
  if (shownData !== data) {
    setShownData(data);
    setActive(-1);
  }

  function move(delta: number) {
    if (rows.length === 0) return;
    const next = Math.min(rows.length - 1, Math.max(0, active + delta));
    setActive(next);
    rowRefs.current[next]?.focus();
  }

  useHotkeys({
    j: () => move(1),
    k: () => move(-1),
  });

  return (
    <div className="overflow-x-auto rounded-lg border bg-surface">
      <table className="w-full text-sm" aria-busy={loading || undefined}>
        <caption className="sr-only">{caption}</caption>
        <thead className="sticky top-0 bg-surface-muted">
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id} className="border-b">
              {group.headers.map((header) => (
                <th
                  key={header.id}
                  scope="col"
                  className="h-8 px-2 text-left text-xs font-semibold whitespace-nowrap text-muted-foreground"
                  style={{ width: header.getSize() === 150 ? undefined : header.getSize() }}
                >
                  {header.isPlaceholder
                    ? null
                    : flexRender(header.column.columnDef.header, header.getContext())}
                </th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-2 py-6 text-center text-muted-foreground">
                {loading ? "Loading…" : emptyMessage}
              </td>
            </tr>
          ) : (
            rows.map((row, index) => (
              <tr
                key={row.id}
                ref={(element) => {
                  rowRefs.current[index] = element;
                }}
                tabIndex={onOpen ? 0 : undefined}
                aria-selected={index === active || undefined}
                data-row-id={row.id}
                className={cn(
                  "border-b last:border-0 hover:bg-surface-muted/60 focus:bg-primary-soft focus:outline-none",
                  density === "compact" ? "h-8" : "h-10",
                  onOpen && "cursor-pointer",
                  index === active && "bg-primary-soft",
                )}
                onFocus={() => setActive(index)}
                onClick={() => onOpen?.(row.original)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && event.target === event.currentTarget)
                    onOpen?.(row.original);
                  else if (event.key === "ArrowDown") {
                    event.preventDefault();
                    move(1);
                  } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    move(-1);
                  }
                }}
              >
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className="px-2 py-1 align-middle whitespace-nowrap">
                    {flexRender(cell.column.columnDef.cell, cell.getContext())}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

/** Prev / next paging for server-paged tables. */
export function Pager({
  page,
  pageSize,
  total,
  onPage,
}: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  return (
    <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
      <span aria-live="polite">
        {from}–{to} of {total.toLocaleString("en-IN")}
      </span>
      <span className="flex gap-1">
        <button
          type="button"
          className="rounded border px-2 py-0.5 focus-ring hover:bg-surface-muted disabled:opacity-50"
          disabled={page === 0}
          onClick={() => onPage(page - 1)}
        >
          Previous
        </button>
        <button
          type="button"
          className="rounded border px-2 py-0.5 focus-ring hover:bg-surface-muted disabled:opacity-50"
          disabled={page + 1 >= pages}
          onClick={() => onPage(page + 1)}
        >
          Next
        </button>
      </span>
    </div>
  );
}
