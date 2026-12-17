const str = (value: unknown): string =>
  value === null || value === undefined
    ? ""
    : typeof value === "string"
      ? value
      : JSON.stringify(value);

/** Small read-only table for child rows on a record page (contacts, trucks, stops). */
export function MiniTable({
  rows,
  columns,
}: {
  rows: Record<string, unknown>[];
  columns: [string, string][];
}) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">None.</p>;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b text-left text-xs text-muted-foreground">
          {columns.map(([, label]) => (
            <th key={label} scope="col" className="py-1 pr-2 font-semibold">
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          // Child rows have no stable key beyond their position in this record.
          <tr key={str(row.id) || index} className="border-b last:border-0">
            {columns.map(([key]) => (
              <td key={key} className="py-1 pr-2">
                {Array.isArray(row[key])
                  ? (row[key] as unknown[]).join(", ")
                  : str(row[key]) || "—"}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
