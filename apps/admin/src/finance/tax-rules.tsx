import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";
import { formatDateIST, toISTDateKey } from "@truckbuck/utils";

import { ReasonDialog } from "@/components/reason-dialog";
import { StatusBadge } from "@/components/status-badge";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { Panel, TextField } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { useActiveMembership } from "@/tenant/tenant-context";

/**
 * Whether the GST and TDS rules may be used. A real account stays locked
 * until one person records the CA's confirmation and another approves it;
 * changing a rule locks it again.
 */
export function TaxRulesPanel() {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const account = membership.clientAccountId;
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const canRecord = usePermission("finance.create");
  const canApprove = usePermission("finance.approve");
  const [caName, setCaName] = useState("");
  const [confirmedOn, setConfirmedOn] = useState(() => toISTDateKey(new Date()));
  const [note, setNote] = useState("");
  const [deciding, setDeciding] = useState<"approve" | "reject" | null>(null);
  const rules = useQuery({
    queryKey: queryKeys.financeRules(account),
    queryFn: () => api.financeRules(account),
  });
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: queryKeys.financeRules(account) });
  const record = useMutation({
    mutationFn: () =>
      api.requestRuleConfirmation(account, { caName: caName.trim(), confirmedOn, note }),
    onSuccess: async () => {
      setCaName("");
      setNote("");
      await refresh();
      toast({ title: "Recorded. Someone else must approve it.", variant: "success" });
    },
  });
  const data = rules.data;
  const c = data?.confirmation;
  const waiting = c?.status === "requested" && c.current ? c : null;

  return (
    <Panel
      title="Tax rules"
      id="tax-rules"
      actions={
        data ? (
          <StatusBadge
            status={data.ready ? "approved" : "pending"}
            label={data.sandbox ? "Sandbox values" : data.ready ? "Confirmed by CA" : "Locked"}
          />
        ) : null
      }
    >
      {rules.isError ? <p className="text-sm text-danger">{rules.error.message}</p> : null}
      {data ? (
        <div className="grid gap-2 text-sm">
          <p className="text-muted-foreground">
            {data.sandbox
              ? "The sandbox uses provisional rates. A real account needs the CA's confirmation first."
              : data.ready
                ? "Invoices can be issued and payouts approved. Changing any rule locks them again."
                : "Invoices cannot be issued and payouts cannot be approved until the CA's confirmation of these exact rules is recorded and approved."}
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
            {(
              [
                ["Seller", data.gstDetails],
                ["GST", data.gstRules],
                ["TDS", data.tdsRules],
              ] as const
            ).map(([label, value]) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-mono text-xs break-words">
                  {Object.entries(value)
                    .map(([k, v]) => `${k}: ${String(v)}`)
                    .join(" · ") || "Not filled in"}
                </dd>
              </div>
            ))}
          </dl>
          {c ? (
            <p>
              Last confirmation: {c.caName}, {formatDateIST(c.confirmedOn)}, recorded by{" "}
              {c.requestedByName}
              {c.decidedByName ? `, ${c.status} by ${c.decidedByName}` : ", waiting for approval"}.
              {c.current ? "" : " The rules have changed since, so it no longer counts."}
            </p>
          ) : null}
          {waiting && canApprove && waiting.requestedBy !== membership.staffId ? (
            <div className="flex gap-2">
              <Button size="sm" className="min-h-8" onClick={() => setDeciding("approve")}>
                Approve
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="min-h-8"
                onClick={() => setDeciding("reject")}
              >
                Reject
              </Button>
            </div>
          ) : null}
          {canRecord && !data.sandbox && !data.ready && !waiting ? (
            <form
              className="grid gap-2 border-t pt-2 md:grid-cols-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (caName.trim()) record.mutate();
              }}
            >
              <TextField
                id="ca-name"
                label="CA's name"
                value={caName}
                onChange={(e) => setCaName(e.target.value)}
              />
              <TextField
                id="ca-date"
                label="Confirmed on"
                type="date"
                value={confirmedOn}
                onChange={(e) => setConfirmedOn(e.target.value)}
              />
              <TextField
                id="ca-note"
                label="Note"
                placeholder="e.g. email of 12 Dec"
                className="md:col-span-2"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
              <div className="flex items-center gap-2 md:col-span-2">
                <Button
                  size="sm"
                  type="submit"
                  className="min-h-8"
                  disabled={!caName.trim()}
                  loading={record.isPending}
                >
                  Record confirmation
                </Button>
                {record.isError ? (
                  <span role="alert" className="text-danger">
                    {record.error.message}
                  </span>
                ) : null}
              </div>
            </form>
          ) : null}
        </div>
      ) : null}
      <ReasonDialog
        open={deciding !== null}
        onOpenChange={(open) => !open && setDeciding(null)}
        title={deciding === "reject" ? "Reject the confirmation" : "Approve the confirmation"}
        description="Check the CA's letter or email against the rules shown before you approve."
        confirmLabel={deciding === "reject" ? "Reject" : "Approve"}
        onConfirm={async (reason) => {
          if (!waiting) return;
          await api.decideRuleConfirmation(waiting.id, deciding === "approve", reason);
          await refresh();
        }}
      />
    </Panel>
  );
}
