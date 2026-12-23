import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate, Outlet, useLocation } from "react-router";

import { Spinner } from "@truckbuck/ui/spinner";

import { PortalError } from "@/lib/api";
import { homeFor, safeNext } from "@/lib/format";
import { queryKeys } from "@/lib/query-keys";

import { usePortalApi } from "./api-context";
import { Notice } from "./layout";

export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 py-16 text-muted-foreground"
    >
      <Spinner className="size-5" />
      <span>{label}…</span>
    </div>
  );
}

const STEP_PATHS = {
  sign_up: "/welcome",
  invite: "/invite",
  company: "/company",
  owner_signup: "/owner/join",
  owner: "/loads",
} as const;

/** Every page but sign-in: a session first, then the sign-up step the customer is on. */
export function RequireCustomer({
  step,
}: {
  step: "sign_up" | "invite" | "company" | "owner_signup" | "owner" | "ready";
}) {
  const api = usePortalApi();
  const client = useQueryClient();
  const location = useLocation();
  const session = useQuery({ queryKey: queryKeys.session, queryFn: () => api.isSignedIn() });
  const me = useQuery({
    queryKey: queryKeys.me,
    queryFn: () => api.me(),
    enabled: session.data === true,
    // A refusal (staff login, no account) will not change on a retry.
    retry: (count, error) => !(error instanceof PortalError) && count < 2,
  });

  useEffect(() => api.onSignOut(() => client.clear()), [api, client]);

  const here = `${location.pathname}${location.search}`;
  if (session.isPending) return <Loading />;
  if (!session.data) return <Navigate to={`/sign-in?next=${encodeURIComponent(here)}`} replace />;
  if (me.isPending) return <Loading />;
  if (me.isError) {
    const code = me.error instanceof PortalError ? me.error.code : null;
    return (
      <Notice
        title={
          code === "staff_account" ? "This is a staff login" : "We could not load your account"
        }
      >
        {code === "staff_account"
          ? "TruckBuck staff use the ops console, not the customer portal. Sign out and sign in with a customer mobile number."
          : me.error.message}
      </Notice>
    );
  }
  const next = me.data.next;
  if (next === "blocked") {
    return (
      <Notice title="Your account is paused">
        Call us and we will sort it out. Bookings are on hold until then.
      </Notice>
    );
  }
  if (next !== step) {
    // Keep where they were going (e.g. a rate from the website) through sign-up.
    const asked = new URLSearchParams(location.search).get("next");
    // Shippers and truck owners never share pages: each goes to their own home.
    // Owners still sending papers start on the papers page; verified ones on the load board.
    if (next === "owner")
      return (
        <Navigate
          to={me.data.owner && me.data.owner.status !== "active" ? "/papers" : STEP_PATHS.owner}
          replace
        />
      );
    if (next === "ready" && step === "owner")
      return <Navigate to={homeFor(me.data.company?.role)} replace />;
    const onward = step === "ready" ? here : safeNext(asked);
    const to = next === "ready" ? onward : `${STEP_PATHS[next]}?next=${encodeURIComponent(onward)}`;
    return <Navigate to={to} replace />;
  }
  return <Outlet />;
}

/**
 * Pages for some company roles only. The database refuses the others anyway;
 * this just sends them somewhere useful instead of an error.
 */
export function RequireRole({ allow }: { allow: (role: string | undefined) => boolean }) {
  const api = usePortalApi();
  const me = useQuery({ queryKey: queryKeys.me, queryFn: () => api.me() });
  if (me.isPending) return <Loading />;
  const role = me.data?.company?.role;
  if (!allow(role)) return <Navigate to={homeFor(role)} replace />;
  return <Outlet />;
}
