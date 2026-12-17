import type { AuditEntry } from "@/data/console-api";
import { formatAgo, formatFullIST, humanize } from "@/lib/format";

const ACTION_LABEL: Record<AuditEntry["action"], string> = {
  INSERT: "Created",
  UPDATE: "Changed",
  DELETE: "Deleted",
  REVEAL: "Revealed contact details",
  EXPORT: "Exported",
};

function show(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

/** Who did what, when and why: one row's history from the audit log. */
export function AuditTimeline({
  entries,
  describeValue,
}: {
  entries: readonly AuditEntry[];
  /** Turn ids into names (e.g. assigned_to -> staff name). */
  describeValue?: (column: string, value: unknown) => string | undefined;
}) {
  if (entries.length === 0) return <p className="text-sm text-muted-foreground">No history yet.</p>;
  return (
    <ol className="grid gap-2 text-sm">
      {entries.map((entry) => (
        <li key={entry.id} className="border-l-2 border-border pl-2">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium">{entry.actorName}</span>
            <span>{ACTION_LABEL[entry.action]}</span>
            <time
              dateTime={entry.at}
              title={`${formatFullIST(entry.at)} IST`}
              className="text-xs text-muted-foreground"
            >
              {formatAgo(entry.at)}
            </time>
          </div>
          {entry.action === "UPDATE" && entry.changed ? (
            <ul className="text-xs text-muted-foreground">
              {entry.changed.map((column) => (
                <li key={column}>
                  {humanize(column)}:{" "}
                  <span className="line-through">
                    {describeValue?.(column, entry.before?.[column]) ??
                      show(entry.before?.[column])}
                  </span>{" "}
                  →{" "}
                  <span className="text-foreground">
                    {describeValue?.(column, entry.after?.[column]) ?? show(entry.after?.[column])}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {entry.reason ? (
            <p className="text-xs">
              <span className="text-muted-foreground">Reason:</span> {entry.reason}
            </p>
          ) : null}
        </li>
      ))}
    </ol>
  );
}
