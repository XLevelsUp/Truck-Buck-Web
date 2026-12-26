import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";

import { PageHeader } from "@/components/page-header";
import { ReasonDialog } from "@/components/reason-dialog";
import { SelectField } from "@/components/select-field";
import type { DuplicatePair } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { Panel } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { RequirePermission } from "@/routes/records";
import { useActiveMembership } from "@/tenant/tenant-context";

type Kind = "shipper" | "transporter";

export function DuplicatesRoute() {
  return (
    <RequirePermission anyOf={["shippers.edit", "transporters.edit"]}>
      <DuplicatesPage />
    </RequirePermission>
  );
}

/**
 * Possible duplicates (same PAN, same GSTIN PAN part, or similar names) and
 * a merge that moves every booking, document, ticket and call to the record
 * kept. The merged record stays, marked, for the audit trail.
 */
function DuplicatesPage() {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [params, setParams] = useSearchParams();
  const kind: Kind = params.get("kind") === "transporter" ? "transporter" : "shipper";
  const canMerge = usePermission(
    kind === "transporter" ? ["transporters.approve"] : ["shippers.edit"],
  );
  const [merging, setMerging] = useState<{ pair: DuplicatePair; keep: "a" | "b" } | null>(null);

  const pairs = useQuery({
    queryKey: queryKeys.duplicates(clientAccountId, kind),
    queryFn: () => api.findDuplicates(clientAccountId, kind),
  });

  const merge = useMutation({
    mutationFn: ({
      keepId,
      mergeId,
      reason,
    }: {
      keepId: string;
      mergeId: string;
      reason: string;
    }) => api.mergeRecords(kind, keepId, mergeId, reason),
    onSuccess: async (moved) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.duplicates(clientAccountId, kind) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.recordsAll(clientAccountId, `${kind}s`),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.auditAll(clientAccountId) }),
      ]);
      const total = Object.values(moved).reduce((sum, n) => sum + n, 0);
      toast({ title: `Merged: ${total} linked rows moved`, variant: "success" });
    },
  });

  const base = kind === "transporter" ? "/transporters" : "/shippers";
  const keepRecord = merging
    ? merging.keep === "a"
      ? {
          id: merging.pair.keepId,
          name: merging.pair.keepName,
          other: merging.pair.otherId,
          otherName: merging.pair.otherName,
        }
      : {
          id: merging.pair.otherId,
          name: merging.pair.otherName,
          other: merging.pair.keepId,
          otherName: merging.pair.keepName,
        }
    : null;

  return (
    <>
      <PageHeader
        title="Possible duplicates"
        description="Same PAN, the same PAN inside a GSTIN, or very similar names. Check before merging: a merge can't be undone from the console."
        actions={
          <label htmlFor="duplicates-kind" className="flex items-center gap-1 text-sm">
            Show
            <SelectField
              id="duplicates-kind"
              value={kind}
              onChange={(e) => setParams({ kind: e.target.value }, { replace: true })}
            >
              <option value="shipper">Shippers</option>
              <option value="transporter">Transporters</option>
            </SelectField>
          </label>
        }
      />
      <Panel title={`Pairs (${pairs.data?.length ?? 0})`} id="duplicate-pairs">
        {pairs.isError ? (
          <p role="alert" className="text-sm text-danger">
            {pairs.error.message}
          </p>
        ) : pairs.isPending ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : pairs.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">No likely duplicates.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th scope="col" className="py-1 pr-2 font-semibold">
                  Record A
                </th>
                <th scope="col" className="py-1 pr-2 font-semibold">
                  Record B
                </th>
                <th scope="col" className="py-1 pr-2 font-semibold">
                  Why
                </th>
                <th scope="col" className="py-1 font-semibold">
                  <span className="sr-only">Merge</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {pairs.data.map((pair) => (
                <tr key={`${pair.keepId}-${pair.otherId}`} className="border-b last:border-0">
                  <td className="py-1 pr-2">
                    <Link to={`${base}/${pair.keepId}`} className="text-link underline">
                      {pair.keepName}
                    </Link>{" "}
                    <span className="font-mono text-xs text-muted-foreground">{pair.keepRef}</span>
                  </td>
                  <td className="py-1 pr-2">
                    <Link to={`${base}/${pair.otherId}`} className="text-link underline">
                      {pair.otherName}
                    </Link>{" "}
                    <span className="font-mono text-xs text-muted-foreground">{pair.otherRef}</span>
                  </td>
                  <td className="py-1 pr-2">
                    {pair.reason}
                    {pair.score < 1 ? ` (${Math.round(pair.score * 100)}%)` : ""}
                  </td>
                  <td className="py-1 text-right whitespace-nowrap">
                    {canMerge ? (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="min-h-7"
                          onClick={() => setMerging({ pair, keep: "a" })}
                        >
                          Keep A
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="min-h-7"
                          onClick={() => setMerging({ pair, keep: "b" })}
                        >
                          Keep B
                        </Button>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      <ReasonDialog
        open={merging !== null}
        onOpenChange={(open) => {
          if (!open) setMerging(null);
        }}
        title={keepRecord ? `Keep ${keepRecord.name}` : "Merge"}
        description={
          keepRecord
            ? `${keepRecord.otherName}'s bookings, documents, tickets and calls move to ${keepRecord.name}. ${keepRecord.otherName} is marked merged and hidden from lists.`
            : ""
        }
        confirmLabel="Merge"
        suggestions={["Same company, entered twice", "Same owner, duplicate from a call"]}
        onConfirm={async (reason) => {
          if (keepRecord)
            await merge.mutateAsync({ keepId: keepRecord.id, mergeId: keepRecord.other, reason });
        }}
      />
    </>
  );
}
