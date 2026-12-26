import { formatINR } from "@truckbuck/utils";

export function Tds({ paise, pct, note }: { paise: number; pct: number; note: string | null }) {
  return (
    <>
      {paise > 0 ? `${formatINR(paise)} (${pct}%)` : "—"}
      <span className="block text-xs whitespace-normal text-muted-foreground">{note}</span>
    </>
  );
}
