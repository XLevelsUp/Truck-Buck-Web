import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useToast } from "@truckbuck/ui/toaster";
import { rupeesToPaise } from "@truckbuck/utils";

import { useConsoleApi } from "@/data/console-api-context";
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
