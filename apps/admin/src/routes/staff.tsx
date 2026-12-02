import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import {
  assignableRoles,
  can,
  REASON_MIN_LENGTH,
  STAFF_ROLE_LABELS,
  type StaffRole,
  StaffRoleSchema,
} from "@truckbuck/types/ops";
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

import { DataTable } from "@/components/data-table";
import { PageHeader } from "@/components/page-header";
import { SelectField } from "@/components/select-field";
import type { StaffMember } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { useStaffDirectory } from "@/data/use-staff";
import { formatAgo } from "@/lib/format";
import { useActiveMembership } from "@/tenant/tenant-context";

/** Staff directory; super admins and ops managers add people and change roles. */
export function StaffPage() {
  const membership = useActiveMembership();
  const api = useConsoleApi();
  const staff = useStaffDirectory();
  const teams = useQuery({
    queryKey: queryKeys.teams(membership.clientAccountId),
    queryFn: () => api.listTeams(membership.clientAccountId),
    staleTime: 5 * 60_000,
  });
  const manage = can(membership.role, "staff.manage");
  const [editing, setEditing] = useState<StaffMember | "new" | null>(null);
  const teamName = useMemo(
    () => new Map((teams.data ?? []).map((team) => [team.id, team.name])),
    [teams.data],
  );

  const columns = useMemo<ColumnDef<StaffMember, unknown>[]>(
    () => [
      {
        header: "Name",
        cell: ({ row }) => <span className="font-medium">{row.original.fullName}</span>,
      },
      { header: "Email", cell: ({ row }) => row.original.email },
      { header: "Role", cell: ({ row }) => STAFF_ROLE_LABELS[row.original.role] },
      {
        header: "Team",
        cell: ({ row }) => (row.original.teamId ? (teamName.get(row.original.teamId) ?? "—") : "—"),
      },
      {
        header: "Status",
        cell: ({ row }) =>
          !row.original.active ? (
            <Badge variant="neutral">Deactivated</Badge>
          ) : row.original.userId ? (
            <Badge variant="success">Active</Badge>
          ) : (
            <Badge variant="info">Invited</Badge>
          ),
      },
      { header: "Updated", cell: ({ row }) => formatAgo(row.original.updatedAt) },
    ],
    [teamName],
  );

  return (
    <>
      <PageHeader
        title="Staff"
        description="People who can sign in to this account, and their roles."
        actions={
          manage ? (
            <Button size="sm" className="min-h-8" onClick={() => setEditing("new")}>
              Add staff
            </Button>
          ) : null
        }
      />
      {staff.isError ? (
        <p role="alert" className="mb-2 text-sm text-danger">
          {staff.error.message}
        </p>
      ) : null}
      <DataTable
        data={staff.data ?? []}
        columns={columns}
        caption="Staff in this account"
        getRowId={(row) => row.id}
        {...(manage ? { onOpen: (row: StaffMember) => setEditing(row) } : {})}
        loading={staff.isPending}
      />
      {manage && editing ? (
        <StaffDialog
          member={editing === "new" ? null : editing}
          teams={teams.data ?? []}
          myRole={membership.role}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}

const StaffFormSchema = z.object({
  email: z.email("Enter a work email").transform((value) => value.trim().toLowerCase()),
  fullName: z.string().trim().min(1, "Enter a name").max(120),
  role: StaffRoleSchema,
  teamId: z.string(),
  active: z.boolean(),
  reason: z.string().trim(),
});
type StaffFormInput = z.input<typeof StaffFormSchema>;
type StaffFormOutput = z.output<typeof StaffFormSchema>;

function StaffDialog({
  member,
  teams,
  myRole,
  onClose,
}: {
  member: StaffMember | null;
  teams: readonly { id: string; name: string }[];
  myRole: StaffRole;
  onClose: () => void;
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const roles = assignableRoles(myRole);
  const lockedRole = member !== null && !roles.includes(member.role);

  const form = useForm<StaffFormInput, unknown, StaffFormOutput>({
    resolver: zodResolver(StaffFormSchema),
    defaultValues: {
      email: member?.email ?? "",
      fullName: member?.fullName ?? "",
      role: member?.role ?? "shipper_agent",
      teamId: member?.teamId ?? "",
      active: member?.active ?? true,
      reason: "",
    },
  });
  const { errors, isSubmitting } = form.formState;
  const role = useWatch({ control: form.control, name: "role" });
  const active = useWatch({ control: form.control, name: "active" });
  const needsReason = member !== null && (role !== member.role || active !== member.active);

  const save = useMutation({
    mutationFn: api.saveStaff,
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.staff(membership.clientAccountId),
      });
    },
  });

  const submit = form.handleSubmit(async (values) => {
    if (needsReason && values.reason.length < REASON_MIN_LENGTH) {
      form.setError("reason", {
        message: `Give a reason of at least ${REASON_MIN_LENGTH} characters`,
      });
      return;
    }
    try {
      await save.mutateAsync({
        accountId: membership.clientAccountId,
        id: member?.id ?? null,
        email: values.email,
        fullName: values.fullName,
        role: values.role,
        teamId: values.teamId || null,
        active: values.active,
        ...(values.reason ? { reason: values.reason } : {}),
      });
      toast({ title: member ? "Staff updated" : "Staff added", variant: "success" });
      onClose();
    } catch (error) {
      form.setError("root", { message: (error as Error).message });
    }
  });

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="max-w-md gap-3 p-5">
        <DialogHeader>
          <DialogTitle className="text-lg">
            {member ? `Edit ${member.fullName}` : "Add staff"}
          </DialogTitle>
          <DialogDescription className="text-sm">
            {member
              ? "Role changes and deactivation are audited and need a reason."
              : "They sign in with this exact email (Google or email code). Access starts at first sign-in."}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-2" noValidate onSubmit={(event) => void submit(event)}>
          {errors.root ? (
            <p
              role="alert"
              className="rounded bg-danger-soft px-2 py-1 text-sm text-danger-soft-foreground"
            >
              {errors.root.message}
            </p>
          ) : null}
          <FormRow id="staff-name" label="Full name" error={errors.fullName?.message}>
            <input id="staff-name" className={INPUT} {...form.register("fullName")} />
          </FormRow>
          <FormRow id="staff-email" label="Work email" error={errors.email?.message}>
            <input
              id="staff-email"
              type="email"
              className={INPUT}
              disabled={Boolean(member?.userId)}
              {...form.register("email")}
            />
          </FormRow>
          <FormRow id="staff-role" label="Role" error={errors.role?.message}>
            <SelectField
              id="staff-role"
              className="h-9 w-full"
              disabled={lockedRole}
              {...form.register("role")}
            >
              {(lockedRole && member ? [member.role] : roles).map((r) => (
                <option key={r} value={r}>
                  {STAFF_ROLE_LABELS[r]}
                </option>
              ))}
            </SelectField>
          </FormRow>
          <FormRow id="staff-team" label="Team">
            <SelectField id="staff-team" className="h-9 w-full" {...form.register("teamId")}>
              <option value="">No team</option>
              {teams.map((team) => (
                <option key={team.id} value={team.id}>
                  {team.name}
                </option>
              ))}
            </SelectField>
          </FormRow>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-primary" {...form.register("active")} />
            Active (can sign in)
          </label>
          {needsReason ? (
            <FormRow
              id="staff-reason"
              label="Reason (saved in the audit log)"
              error={errors.reason?.message}
            >
              <input id="staff-reason" className={INPUT} {...form.register("reason")} />
            </FormRow>
          ) : null}
          <DialogFooter>
            <Button type="button" size="sm" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={isSubmitting} disabled={lockedRole}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const INPUT =
  "h-9 w-full rounded-md border border-border-strong bg-surface px-2 text-sm focus-ring disabled:opacity-60 aria-invalid:border-danger";

function FormRow({
  id,
  label,
  error,
  children,
}: {
  id: string;
  label: string;
  error?: string | undefined;
  children: React.ReactNode;
}) {
  return (
    <div className="grid gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {error ? (
        <p className="text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
