/**
 * Which of a transporter's numbers can sign in to the truck owner portal.
 * Access is given to one of the transporter's own contacts and is claimed
 * when that number signs in; revoking needs a reason and is audited.
 */
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { Button } from "@truckbuck/ui/button";
import { useToast } from "@truckbuck/ui/toaster";

import { ReasonDialog } from "@/components/reason-dialog";
import { SelectField } from "@/components/select-field";
import { StatusBadge } from "@/components/status-badge";
import type { OwnerAccess, RecordRow } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { errorMessage } from "@/directory/directory-utils";
import { Panel } from "@/directory/form-bits";
import { usePermission } from "@/hooks/use-permission";
import { formatShortIST } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

interface ContactRow {
  id: string;
  name: string;
  phone_masked: string | null;
}

export function OwnerAccessPanel({ row }: { row: RecordRow }) {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const canEdit = usePermission("transporters.edit");
  const [contact, setContact] = useState("");
  const [revoking, setRevoking] = useState<OwnerAccess | null>(null);
  const key = queryKeys.ownerAccess(clientAccountId, row.id);

  const access = useQuery({ queryKey: key, queryFn: () => api.ownerAccess(row.id) });
  const contacts = (
    Array.isArray(row.transporter_contacts) ? row.transporter_contacts : []
  ) as ContactRow[];
  const set = (rows: OwnerAccess[]) => queryClient.setQueryData(key, rows);

  const grant = useMutation({
    mutationFn: () => api.grantOwnerAccess(row.id, contact),
    onSuccess: (rows) => {
      set(rows);
      setContact("");
      toast({
        title: "Portal access given",
        description: "They join when they sign in to the portal with that number.",
        variant: "success",
      });
    },
    onError: (e) => toast({ title: "Not saved", description: errorMessage(e), variant: "danger" }),
  });

  return (
    <Panel title="Truck owner portal" id="record-owner-access">
      {access.isError ? (
        <p role="alert" className="text-sm text-danger">
          {access.error.message}
        </p>
      ) : (access.data ?? []).length === 0 ? (
        <p className="text-sm text-muted-foreground">No one signs in for this transporter yet.</p>
      ) : (
        <ul className="grid gap-2" aria-label="Portal logins">
          {(access.data ?? []).map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{a.contact ?? "Contact"}</span>
              <span className="text-muted-foreground">{a.phoneMasked}</span>
              <StatusBadge
                status={a.joined ? "active" : "pending"}
                label={a.joined ? "Signed in" : "Waiting to sign in"}
              />
              {a.claimedAt ? (
                <span className="text-xs text-muted-foreground">
                  since {formatShortIST(a.claimedAt)}
                </span>
              ) : null}
              {canEdit ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="ml-auto min-h-7"
                  onClick={() => setRevoking(a)}
                >
                  Remove access
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canEdit ? (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (contact) grant.mutate();
          }}
        >
          <label className="grid gap-1 text-sm font-medium">
            Give access to
            <SelectField value={contact} onChange={(e) => setContact(e.target.value)}>
              <option value="">Pick a contact</option>
              {contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.phone_masked ? ` (${c.phone_masked})` : ""}
                </option>
              ))}
            </SelectField>
          </label>
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            className="min-h-8"
            disabled={!contact}
            loading={grant.isPending}
          >
            Give portal access
          </Button>
        </form>
      ) : null}
      <p className="mt-2 text-xs text-muted-foreground">
        Owners can also sign up on the portal themselves; their papers then reach the verification
        desk. They accept loads only once the transporter is active.
      </p>
      <ReasonDialog
        open={revoking !== null}
        onOpenChange={(open) => {
          if (!open) setRevoking(null);
        }}
        title="Remove portal access"
        description={`${revoking?.contact ?? "This number"} will no longer sign in for ${typeof row.name === "string" ? row.name : "this transporter"}.`}
        confirmLabel="Remove access"
        onConfirm={async (reason) => {
          if (!revoking) return;
          set(await api.revokeOwnerAccess(revoking.id, reason));
          setRevoking(null);
          toast({ title: "Portal access removed", variant: "success" });
        }}
      />
    </Panel>
  );
}
