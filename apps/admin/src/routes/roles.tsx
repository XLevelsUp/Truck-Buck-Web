import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";

import { PERMISSION_MODULES, REASON_MIN_LENGTH } from "@truckbuck/types/ops";
import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@truckbuck/ui/dialog";
import { useToast } from "@truckbuck/ui/toaster";

import { PageHeader } from "@/components/page-header";
import type { Role } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { useRoles } from "@/data/use-staff";
import { usePermission } from "@/hooks/use-permission";
import { humanize } from "@/lib/format";
import { RequirePermission } from "@/routes/records";
import { useActiveMembership } from "@/tenant/tenant-context";

const ACTIONS = [
  "view",
  "create",
  "edit",
  "approve",
  "export",
  "see_phone",
  "manage",
  "listen",
] as const;
const ACTION_LABELS: Record<(typeof ACTIONS)[number], string> = {
  view: "View",
  create: "Create",
  edit: "Edit",
  approve: "Approve",
  export: "Export",
  see_phone: "Phone",
  listen: "Listen",
  manage: "Manage",
};

/** Roles and their permissions. System roles are fixed; super admins build custom ones. */
export function RolesPage() {
  const roles = useRoles();
  const canManage = usePermission("roles.manage");
  const [editing, setEditing] = useState<Role | "new" | null>(null);

  return (
    <>
      <PageHeader
        title="Roles"
        description="What each role can see and do. The database enforces every permission."
        actions={
          canManage ? (
            <Button size="sm" className="min-h-8" onClick={() => setEditing("new")}>
              New custom role
            </Button>
          ) : null
        }
      />
      <div className="overflow-x-auto rounded-lg border bg-surface">
        <table className="w-full text-sm">
          <caption className="sr-only">Roles</caption>
          <thead className="bg-surface-muted">
            <tr className="border-b text-left text-xs text-muted-foreground">
              <th scope="col" className="h-8 px-2">
                Role
              </th>
              <th scope="col" className="px-2">
                Type
              </th>
              <th scope="col" className="px-2">
                Permissions
              </th>
              <th scope="col" className="px-2">
                Phone access
              </th>
              <th scope="col" className="px-2" />
            </tr>
          </thead>
          <tbody>
            {(roles.data ?? []).map((role) => (
              <tr key={role.id} className="h-8 border-b last:border-0">
                <td className="px-2 font-medium">{role.name}</td>
                <td className="px-2">
                  {role.isSystem ? (
                    <Badge variant="neutral">System</Badge>
                  ) : (
                    <Badge variant="info">Custom</Badge>
                  )}
                </td>
                <td className="px-2 tabular-nums">{role.permissions.length}</td>
                <td className="px-2 text-xs text-muted-foreground">
                  {role.permissions
                    .filter((p) => p.endsWith(".see_phone"))
                    .map((p) => humanize(p.split(".")[0] ?? p))
                    .join(", ") || "None"}
                </td>
                <td className="px-2 text-right">
                  <Button
                    size="sm"
                    variant="ghost"
                    className="min-h-7"
                    onClick={() => setEditing(role)}
                  >
                    {canManage && !role.isSystem ? "Edit" : "View"}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing ? (
        <RoleDialog
          role={editing === "new" ? null : editing}
          readOnly={!canManage || (editing !== "new" && editing.isSystem)}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}

function RoleDialog({
  role,
  readOnly,
  onClose,
}: {
  role: Role | null;
  readOnly: boolean;
  onClose: () => void;
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState(role?.name ?? "");
  const [key, setKey] = useState(role?.key ?? "");
  const [selected, setSelected] = useState<Set<string>>(new Set(role?.permissions ?? []));
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () =>
      api.saveRole({
        accountId: membership.clientAccountId,
        id: role?.id ?? null,
        key: key.trim(),
        name: name.trim(),
        description: null,
        permissions: [...selected],
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.roles(membership.clientAccountId),
      });
      toast({ title: role ? "Role updated" : "Role created", variant: "success" });
      onClose();
    },
    onError: (e) => setError(e.message),
  });

  function toggle(permission: string) {
    if (readOnly) return;
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(permission)) next.delete(permission);
      else next.add(permission);
      return next;
    });
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-w-3xl gap-3 p-5">
        <DialogHeader>
          <DialogTitle className="text-lg">{role ? role.name : "New custom role"}</DialogTitle>
          <DialogDescription className="text-sm">
            {readOnly
              ? "System roles are fixed. Create a custom role to change what someone can do."
              : "Tick what this role may do. Staff managers can only assign roles weaker than their own."}
          </DialogDescription>
        </DialogHeader>
        {error ? (
          <p
            role="alert"
            className="rounded bg-danger-soft px-2 py-1 text-sm text-danger-soft-foreground"
          >
            {error}
          </p>
        ) : null}
        {!role && !readOnly ? (
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1 text-sm">
              Name
              <input className={INPUT} value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="grid gap-1 text-sm">
              Key (lowercase, e.g. night_desk)
              <input className={INPUT} value={key} onChange={(e) => setKey(e.target.value)} />
            </label>
          </div>
        ) : null}
        <div className="max-h-[50dvh] overflow-auto">
          <table className="w-full text-xs">
            <caption className="sr-only">Permissions by module and action</caption>
            <thead className="sticky top-0 bg-surface">
              <tr className="border-b text-left text-muted-foreground">
                <th scope="col" className="py-1 pr-2">
                  Module
                </th>
                {ACTIONS.map((action) => (
                  <th key={action} scope="col" className="px-1 text-center">
                    {ACTION_LABELS[action]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Object.entries(PERMISSION_MODULES).map(([module, actions]) => (
                <tr key={module} className="border-b last:border-0">
                  <th scope="row" className="py-1 pr-2 text-left font-medium">
                    {humanize(module)}
                  </th>
                  {ACTIONS.map((action) => {
                    const permission = `${module}.${action}`;
                    const exists = (actions as readonly string[]).includes(action);
                    return (
                      <td key={action} className="px-1 text-center">
                        {exists ? (
                          <input
                            type="checkbox"
                            aria-label={`${humanize(module)}: ${ACTION_LABELS[action]}`}
                            className="size-4 accent-primary"
                            checked={selected.has(permission)}
                            disabled={readOnly}
                            onChange={() => toggle(permission)}
                          />
                        ) : null}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {role && !readOnly ? (
          <label className="grid gap-1 text-sm">
            Reason (saved in the audit log)
            <input className={INPUT} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        ) : null}
        <DialogFooter>
          <Button type="button" size="sm" variant="secondary" onClick={onClose}>
            {readOnly ? "Close" : "Cancel"}
          </Button>
          {readOnly ? null : (
            <Button
              size="sm"
              loading={save.isPending}
              disabled={
                (!role && (!name.trim() || !key.trim())) ||
                (role !== null && reason.trim().length < REASON_MIN_LENGTH)
              }
              onClick={() => save.mutate()}
            >
              Save role
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const INPUT =
  "h-9 w-full rounded-md border border-border-strong bg-surface px-2 text-sm focus-ring";

export function RolesRoute() {
  return (
    <RequirePermission anyOf={["roles.view"]}>
      <RolesPage />
    </RequirePermission>
  );
}
