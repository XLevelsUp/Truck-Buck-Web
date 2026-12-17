import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useToast } from "@truckbuck/ui/toaster";
import { rupeesToPaise } from "@truckbuck/utils";

import { useConsoleApi } from "@/data/console-api-context";
import type { MarginRow } from "@/data/finance-api";
import { queryKeys } from "@/data/query-keys";
import { usePermission } from "@/hooks/use-permission";
import { downloadCsv, toCsv } from "@/lib/csv";
import { useActiveMembership } from "@/tenant/tenant-context";

/** "1,250.50" -> 125050; null unless it is an amount above zero with at most 2 decimals. */
export function toPaise(text: string): number | null {
  const clean = text.replace(/[₹,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null;
  const paise = rupeesToPaise(Number(clean));
  return paise > 0 ? paise : null;
}

/** Reads "payout number, UTR" lines pasted from the bank's result. Anything unclear is reported, not guessed. */
export function parseUtrs(text: string, refs: string[]) {
  const found: { ref: string; utr: string }[] = [];
  const bad: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.trim().split(/[\s,;]+/);
    const ref = refs.find((r) => parts.includes(r));
    const [utr] = parts.filter((p) => p !== ref);
    if (ref && utr && parts.length === 2 && !found.some((f) => f.ref === ref))
      found.push({ ref, utr });
    else bad.push(line.trim());
  }
  return { found, bad };
}

/** "2026-12" -> its first and last day. */
export function monthRange(month: string): { from: string; to: string } {
  const [y = 0, m = 1] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${last}` };
}

/** Margin added up by shipper, transporter or lane, highest first. */
export function groupMargins(rows: MarginRow[], by: "shipper" | "transporter" | "lane") {
  const groups = new Map<
    string,
    { name: string; count: number; incomePaise: number; costPaise: number; marginPaise: number }
  >();
  for (const r of rows) {
    const name = r[by] ?? "Not assigned";
    const g = groups.get(name) ?? { name, count: 0, incomePaise: 0, costPaise: 0, marginPaise: 0 };
    g.count += 1;
    g.incomePaise += r.incomePaise;
    g.costPaise += r.costPaise;
    g.marginPaise += r.marginPaise;
    groups.set(name, g);
  }
  return [...groups.values()].sort((a, b) => b.marginPaise - a.marginPaise);
}

/** Downloads rows as CSV, after writing the export to the audit log. */
export function useFinanceExport() {
  const api = useConsoleApi();
  const { toast } = useToast();
  const account = useActiveMembership().clientAccountId;
  const allowed = usePermission("finance.export");
  const mutation = useMutation({
    mutationFn: async (e: { screen: string; file: string; header: string[]; rows: string[][] }) => {
      await api.logFinanceExport(account, e.screen, e.rows.length);
      downloadCsv(e.file, toCsv(e.header, e.rows));
    },
    onError: (e) => toast({ title: e.message, variant: "danger" }),
  });
  return { ...mutation, allowed };
}

/** A finance write: refreshes every finance list and says what happened. */
export function useFinanceWrite<A, R = void>(run: (args: A) => Promise<R>, done: (r: R) => string) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const account = useActiveMembership().clientAccountId;
  return useMutation({
    mutationFn: run,
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.financeAll(account) });
      toast({ title: done(result), variant: "success" });
    },
  });
}
