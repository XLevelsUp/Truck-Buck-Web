/**
 * The company's team (owner only) and answering an invitation. People are
 * invited by mobile number: when that number signs in, it sees the
 * invitation first. Roles: owners run everything, bookers book and track,
 * accounts users see invoices and pay.
 */
import { type FormEvent, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router";

import { Badge } from "@truckbuck/ui/badge";
import { Button } from "@truckbuck/ui/button";
import { Card } from "@truckbuck/ui/card";
import { Field } from "@truckbuck/ui/field";
import { fieldControlVariants, Input } from "@truckbuck/ui/input";
import { formatDateIST } from "@truckbuck/utils";

import { usePortalApi } from "@/app/api-context";
import { Loading } from "@/app/gates";
import { PageTitle } from "@/app/layout";
import { TEAM_ROLES, type TeamRole } from "@/lib/api";
import { homeFor, ownerHome, ROLE_TEXT, safeNext } from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";

export function TeamPage() {
  const api = usePortalApi();
  const client = useQueryClient();
  const team = useQuery({ queryKey: queryKeys.team, queryFn: () => api.team() });
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<TeamRole>("booker");
  const [error, setError] = useState<string | null>(null);
  const refresh = () => void client.invalidateQueries({ queryKey: queryKeys.team });
  const invite = useMutation({
    mutationFn: () => api.inviteMember(phone, role),
    onSuccess: () => {
      setPhone("");
      refresh();
    },
    onError: (err) => setError(err.message),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api.revokeInvite(id),
    onSuccess: refresh,
  });
  const change = useMutation({
    mutationFn: ({ id, to }: { id: string; to: TeamRole | null }) => api.setMemberRole(id, to),
    onSuccess: refresh,
  });

  if (team.isPending) return <Loading label="Loading your team" />;
  if (team.isError) return <p role="alert">{team.error.message}</p>;
  const t = team.data;
  const full = t.members.length + t.invites.length >= t.max_members;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const digits = phone.replace(/\D/g, "").replace(/^(91|0)(?=[6-9]\d{9}$)/, "");
    if (!/^[6-9]\d{9}$/.test(digits)) {
      setError("Enter a 10-digit Indian mobile number");
      return;
    }
    invite.mutate();
  };

  return (
    <>
      <PageTitle title="Team">
        Who in your company can use this account, and what they can do.
      </PageTitle>
      <div className="grid gap-6">
        <Card padding="lg" className="grid gap-3">
          <h2 className="text-lg font-bold">People</h2>
          <ul className="grid gap-2" aria-label="Team members">
            {t.members.map((m) => (
              <li
                key={m.id}
                className="flex flex-wrap items-center gap-2 border-b border-border pb-2"
              >
                <div className="grid">
                  <span className="font-semibold">
                    {m.name}
                    {m.is_me ? " (you)" : ""}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    {m.phone_masked ?? ""} · since {formatDateIST(m.since)}
                  </span>
                </div>
                <label className="ml-auto flex items-center gap-2 text-sm">
                  <span className="sr-only">Role for {m.name}</span>
                  <select
                    className={fieldControlVariants({ className: "h-9 w-auto" })}
                    value={m.role}
                    disabled={change.isPending}
                    onChange={(ev) => change.mutate({ id: m.id, to: ev.target.value as TeamRole })}
                  >
                    {TEAM_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_TEXT[r].label}
                      </option>
                    ))}
                  </select>
                </label>
                {!m.is_me ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={change.isPending}
                    onClick={() => change.mutate({ id: m.id, to: null })}
                  >
                    Remove
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {change.isError ? (
            <p role="alert" className="text-sm text-danger">
              {change.error.message}
            </p>
          ) : null}
          <dl className="grid gap-1 text-sm text-muted-foreground">
            {TEAM_ROLES.map((r) => (
              <div key={r}>
                <dt className="inline font-semibold text-foreground">{ROLE_TEXT[r].label}: </dt>
                <dd className="inline">{ROLE_TEXT[r].detail}</dd>
              </div>
            ))}
          </dl>
        </Card>

        <Card padding="lg" className="grid gap-3">
          <h2 className="text-lg font-bold">Invite someone</h2>
          <p className="text-muted-foreground">
            They sign in with this mobile number and accept. The invitation lasts 14 days.
          </p>
          {full ? (
            <p>Your team has reached {t.max_members} people. Remove someone to invite another.</p>
          ) : (
            <form noValidate className="grid gap-3" onSubmit={submit}>
              <Field label="Mobile number" error={error}>
                {(control) => (
                  <Input
                    {...control}
                    type="tel"
                    inputMode="tel"
                    autoComplete="off"
                    value={phone}
                    onChange={(ev) => setPhone(ev.target.value)}
                  />
                )}
              </Field>
              <Field label="Role">
                {(control) => (
                  <select
                    {...control}
                    className={fieldControlVariants()}
                    value={role}
                    onChange={(ev) => setRole(ev.target.value as TeamRole)}
                  >
                    {TEAM_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ROLE_TEXT[r].label}: {ROLE_TEXT[r].detail}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <div>
                <Button type="submit" disabled={invite.isPending}>
                  Send invitation
                </Button>
              </div>
            </form>
          )}
          {t.invites.length > 0 ? (
            <ul className="grid gap-2" aria-label="Waiting invitations">
              {t.invites.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{i.phone_masked}</span>
                  <Badge variant="info">{ROLE_TEXT[i.role].label}</Badge>
                  <span className="text-sm text-muted-foreground">
                    until {formatDateIST(i.expires_at)}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="ml-auto"
                    disabled={revoke.isPending}
                    onClick={() => revoke.mutate(i.id)}
                  >
                    Withdraw
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      </div>
    </>
  );
}

/** Shown when a signed-in number has been invited to a company. */
export function InvitePage() {
  const api = usePortalApi();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const invites = useQuery({ queryKey: queryKeys.invites, queryFn: () => api.myInvites() });
  const answer = useMutation({
    mutationFn: ({ id, accept }: { id: string; accept: boolean }) => api.answerInvite(id, accept),
    onSuccess: async (_, { accept }) => {
      await client.invalidateQueries({ queryKey: queryKeys.invites });
      const me = await client.fetchQuery({
        queryKey: queryKeys.me,
        queryFn: () => api.me(),
        staleTime: 0,
      });
      if (!accept && me.owner && !me.has_invite) {
        await navigate(ownerHome(me.owner.status), { replace: true });
      } else if (accept || me.next === "ready") {
        const asked = params.get("next");
        await navigate(
          asked ? safeNext(asked, homeFor(me.company?.role)) : homeFor(me.company?.role),
          {
            replace: true,
          },
        );
      }
    },
  });

  if (invites.isPending) return <Loading />;
  if (invites.isError) return <p role="alert">{invites.error.message}</p>;

  return (
    <>
      <PageTitle title="You have been invited">
        Join your company's Truck Buck account, or carry on to set up your own.
      </PageTitle>
      <div className="grid gap-4">
        {invites.data.map((i) => (
          <Card key={i.id} padding="lg" className="grid gap-3">
            <h2 className="text-lg font-bold">
              {i.company}
              {i.city ? `, ${i.city}` : ""}
            </h2>
            <p>
              {i.invited_by} invited you as <strong>{ROLE_TEXT[i.role].label}</strong> (
              {ROLE_TEXT[i.role].detail.toLowerCase()}). Open until {formatDateIST(i.expires_at)}.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="cta"
                disabled={answer.isPending}
                onClick={() => answer.mutate({ id: i.id, accept: true })}
              >
                Join {i.company}
              </Button>
              <Button
                variant="ghost"
                disabled={answer.isPending}
                onClick={() => answer.mutate({ id: i.id, accept: false })}
              >
                Decline
              </Button>
            </div>
          </Card>
        ))}
        {answer.isError ? (
          <p role="alert" className="text-danger">
            {answer.error.message}
          </p>
        ) : null}
      </div>
    </>
  );
}
