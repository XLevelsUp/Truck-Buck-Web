import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { useForm, useWatch } from "react-hook-form";
import { z } from "zod";

import { can, canAssignRole, REASON_MIN_LENGTH } from "@truckbuck/types/ops";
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
import { ReasonDialog } from "@/components/reason-dialog";
import { SelectField } from "@/components/select-field";
import type { Role, StaffMember } from "@/data/console-api";
import { useConsoleApi } from "@/data/console-api-context";
import { queryKeys } from "@/data/query-keys";
import { useRoles, useStaffDirectory } from "@/data/use-staff";
import { formatAgo, humanize } from "@/lib/format";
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
  const roles = useRoles();
  const manage = can(membership.permissions, "staff.manage");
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
      {
        header: "Role",
        cell: ({ row }) => roles.byId.get(row.original.roleId)?.name ?? "—",
      },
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
    [teamName, roles.byId],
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
          roles={roles.data ?? []}
          onClose={() => setEditing(null)}
        />
      ) : null}
    </>
  );
}

const StaffFormSchema = z.object({
  email: z.email("Enter a work email").transform((value) => value.trim().toLowerCase()),
  fullName: z.string().trim().min(1, "Enter a name").max(120),
  roleId: z.string().min(1, "Choose a role"),
  teamId: z.string(),
  active: z.boolean(),
  reason: z.string().trim(),
  languages: z.string(),
  skills: z.string(),
  shiftStart: z.string(),
  shiftEnd: z.string(),
  invite: z.boolean(),
});

const splitList = (value: string) =>
  value
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);
type StaffFormInput = z.input<typeof StaffFormSchema>;
type StaffFormOutput = z.output<typeof StaffFormSchema>;

function StaffDialog({
  member,
  teams,
  roles: allRoles,
  onClose,
}: {
  member: StaffMember | null;
  teams: readonly { id: string; name: string }[];
  roles: readonly Role[];
  onClose: () => void;
}) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  // Mirrors app.can_assign_role: only roles weaker than yours, unless you manage roles.
  const assignable = allRoles.filter((role) =>
    canAssignRole(membership.permissions, role.permissions),
  );
  const lockedRole = member !== null && !assignable.some((role) => role.id === member.roleId);

  const form = useForm<StaffFormInput, unknown, StaffFormOutput>({
    resolver: zodResolver(StaffFormSchema),
    defaultValues: {
      email: member?.email ?? "",
      fullName: member?.fullName ?? "",
      roleId: member?.roleId ?? assignable.find((role) => role.key === "shipper_agent")?.id ?? "",
      teamId: member?.teamId ?? "",
      active: member?.active ?? true,
      reason: "",
      languages: member?.languages.join(", ") ?? "",
      skills: member?.skills.join(", ") ?? "",
      shiftStart: member?.shift.start ?? "",
      shiftEnd: member?.shift.end ?? "",
      invite: member === null,
    },
  });
  const { errors, isSubmitting } = form.formState;
  const roleId = useWatch({ control: form.control, name: "roleId" });
  const active = useWatch({ control: form.control, name: "active" });
  const needsReason = member !== null && (roleId !== member.roleId || active !== member.active);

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
      const staffId = await save.mutateAsync({
        accountId: membership.clientAccountId,
        id: member?.id ?? null,
        email: values.email,
        fullName: values.fullName,
        roleId: values.roleId,
        teamId: values.teamId || null,
        active: values.active,
        ...(values.reason ? { reason: values.reason } : {}),
        languages: splitList(values.languages),
        skills: splitList(values.skills),
        shift: {
          ...(values.shiftStart ? { start: values.shiftStart } : {}),
          ...(values.shiftEnd ? { end: values.shiftEnd } : {}),
        },
      });
      let invited = "";
      if (values.invite && !member) {
        try {
          const status = await api.inviteStaff(membership.clientAccountId, staffId);
          invited = status === "invited" ? " Invite email sent." : " They already have a login.";
        } catch (error) {
          invited = ` Invite not sent: ${(error as Error).message}`;
        }
      }
      toast({
        title: member ? "Staff updated" : "Staff added",
        ...(invited ? { description: invited.trim() } : {}),
        variant: "success",
      });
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
          <FormRow id="staff-role" label="Role" error={errors.roleId?.message}>
            <SelectField
              id="staff-role"
              className="h-9 w-full"
              disabled={lockedRole}
              {...form.register("roleId")}
            >
              {(lockedRole && member
                ? allRoles.filter((role) => role.id === member.roleId)
                : assignable
              ).map((role) => (
                <option key={role.id} value={role.id}>
                  {role.name}
                  {role.isSystem ? "" : " (custom)"}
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
          <div className="grid grid-cols-2 gap-2">
            <FormRow id="staff-languages" label="Languages (en, hi, ta)">
              <input
                id="staff-languages"
                className={INPUT}
                placeholder="ta, en"
                {...form.register("languages")}
              />
            </FormRow>
            <FormRow id="staff-skills" label="Desk skills">
              <input
                id="staff-skills"
                className={INPUT}
                placeholder="shipper_desk, dispatch"
                {...form.register("skills")}
              />
            </FormRow>
            <FormRow id="staff-shift-start" label="Shift starts (IST)">
              <input
                id="staff-shift-start"
                type="time"
                className={INPUT}
                {...form.register("shiftStart")}
              />
            </FormRow>
            <FormRow id="staff-shift-end" label="Shift ends (IST)">
              <input
                id="staff-shift-end"
                type="time"
                className={INPUT}
                {...form.register("shiftEnd")}
              />
            </FormRow>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-primary" {...form.register("active")} />
            Active (can sign in)
          </label>
          {member ? null : (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                {...form.register("invite")}
              />
              Email them an invite to sign in
            </label>
          )}
          {needsReason ? (
            <FormRow
              id="staff-reason"
              label="Reason (saved in the audit log)"
              error={errors.reason?.message}
            >
              <input id="staff-reason" className={INPUT} {...form.register("reason")} />
            </FormRow>
          ) : null}
          {member ? <CallingNumber member={member} /> : null}
          {member ? <StaffAccess member={member} onDone={onClose} /> : null}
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

/** The phone this person's calls ring on. Saved on its own; only ever shown masked. */
function CallingNumber({ member }: { member: StaffMember }) {
  const api = useConsoleApi();
  const { clientAccountId } = useActiveMembership();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [phone, setPhone] = useState("");
  const phones = useQuery({
    queryKey: queryKeys.agentPhones(clientAccountId),
    queryFn: () => api.agentPhones(clientAccountId),
  });
  const current = phones.data?.[member.id];
  const save = useMutation({
    mutationFn: (value: string) => api.setAgentPhone(member.id, value),
    onSuccess: async (_, value) => {
      setPhone("");
      toast({
        title: value ? "Calling number saved" : "Calling number removed",
        variant: "success",
      });
      await queryClient.invalidateQueries({ queryKey: queryKeys.agentPhones(clientAccountId) });
    },
  });
  return (
    <FormRow
      id="staff-phone"
      label={`Calls ring on: ${current ?? "no number yet"}`}
      error={save.error?.message}
    >
      <div className="flex gap-2">
        <input
          id="staff-phone"
          type="tel"
          autoComplete="off"
          placeholder="New 10-digit number"
          className={INPUT}
          value={phone}
          onChange={(event) => setPhone(event.target.value)}
        />
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={!phone.trim()}
          loading={save.isPending}
          onClick={() => save.mutate(phone.trim())}
        >
          Save number
        </Button>
        {current ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={save.isPending}
            onClick={() => save.mutate("")}
          >
            Remove<span className="sr-only"> calling number</span>
          </Button>
        ) : null}
      </div>
    </FormRow>
  );
}

/** Sessions and devices, resend invite, force logout. */
function StaffAccess({ member, onDone }: { member: StaffMember; onDone: () => void }) {
  const api = useConsoleApi();
  const membership = useActiveMembership();
  const { toast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const sessions = useQuery({
    queryKey: queryKeys.sessions(membership.clientAccountId, member.id),
    queryFn: () => api.listSessions(membership.clientAccountId, member.id),
  });
  const isMe = member.id === membership.staffId;

  return (
    <section aria-labelledby="staff-access" className="grid gap-1 rounded-md border p-2">
      <h3 id="staff-access" className="text-sm font-semibold">
        Sign-ins and devices
      </h3>
      <ul className="grid max-h-28 gap-0.5 overflow-y-auto text-xs">
        {(sessions.data ?? []).map((s) => (
          <li key={s.id} className="flex flex-wrap gap-x-2">
            <span className="font-medium">{humanize(s.event)}</span>
            <span className="text-muted-foreground">{formatAgo(s.at)}</span>
            <span className="font-mono text-muted-foreground">{s.ip ?? "—"}</span>
            <span className="max-w-48 truncate text-muted-foreground" title={s.userAgent ?? ""}>
              {s.userAgent ?? ""}
            </span>
            {s.reason ? <span>Reason: {s.reason}</span> : null}
          </li>
        ))}
        {sessions.data?.length === 0 ? (
          <li className="text-muted-foreground">No sign-ins yet.</li>
        ) : null}
      </ul>
      <div className="flex flex-wrap gap-2">
        {member.userId ? null : (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="min-h-8"
            onClick={() =>
              void api
                .inviteStaff(membership.clientAccountId, member.id)
                .then((status) =>
                  toast({
                    title: status === "invited" ? "Invite email sent" : "They already have a login",
                    variant: "success",
                  }),
                )
                .catch((error: unknown) =>
                  toast({
                    title: "Invite not sent",
                    description: (error as Error).message,
                    variant: "danger",
                  }),
                )
            }
          >
            Send invite email
          </Button>
        )}
        {member.userId && !isMe ? (
          <Button
            type="button"
            size="sm"
            variant="danger"
            className="min-h-8"
            onClick={() => setConfirming(true)}
          >
            Sign out everywhere
          </Button>
        ) : null}
      </div>
      <ReasonDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Sign out ${member.fullName}`}
        description="Ends every session on every device now. The reason is stored in the audit log."
        confirmLabel="Sign out everywhere"
        suggestions={["Lost or shared device", "Left the company", "Suspicious activity"]}
        onConfirm={async (reason) => {
          await api.forceLogout(membership.clientAccountId, member.id, reason);
          toast({ title: `${member.fullName} was signed out`, variant: "success" });
          onDone();
        }}
      />
    </section>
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
