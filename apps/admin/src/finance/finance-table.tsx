import type { ReactNode } from "react";

import { cn } from "@truckbuck/ui/lib/utils";

export interface FinanceColumn<T> {
  header: string;
  cell: (row: T) => ReactNode;
  /** Right-aligned figures. */
  money?: boolean;
}

/** Dense table for the finance tabs. It scrolls sideways inside its panel on small screens. */
export function FinanceTable<T>({
  label,
  columns,
  rows,
  rowKey,
  empty,
}: {
  label: string;
  columns: FinanceColumn<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  empty: string;
}) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <div className="overflow-x-auto">
      <table aria-label={label} className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            {columns.map((c) => (
              <th
                key={c.header}
                scope="col"
                className={cn("py-1 pr-3 font-semibold", c.money && "text-right")}
              >
                {c.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)} className="border-b last:border-0">
              {columns.map((c) => (
                <td
                  key={c.header}
                  className={cn(
                    "py-1 pr-3 align-middle",
                    c.money && "text-right whitespace-nowrap tabular-nums",
                  )}
                >
                  {c.cell(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
