import { type ReactNode, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";

import { Button } from "@truckbuck/ui/button";
import { Card } from "@truckbuck/ui/card";
import { Logo } from "@truckbuck/ui/logo";

import { env } from "@/env";
import { canBook, seesMoney } from "@/lib/api";
import { dropOthersAlerts, turnAlertsOff } from "@/lib/push";
import { queryKeys } from "@/lib/query-keys";

import { usePortalApi } from "./api-context";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-3 py-2 text-sm font-semibold ${
    isActive
      ? "bg-primary-soft text-primary-soft-foreground"
      : "text-foreground hover:bg-surface-muted"
  }`;

export function Layout() {
  const api = usePortalApi();
  const client = useQueryClient();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const session = useQuery({ queryKey: queryKeys.session, queryFn: () => api.isSignedIn() });
  const me = useQuery({
    queryKey: queryKeys.me,
    queryFn: () => api.me(),
    enabled: session.data === true,
  });
  const ready = me.data?.next === "ready";
  const owner = me.data?.next === "owner";
  const role = me.data?.company?.role;

  const registered = ready || owner;
  useEffect(() => {
    // Best effort: a phone that changed hands must not keep the last person's alerts.
    if (registered) dropOthersAlerts(api).catch(() => undefined);
  }, [api, registered]);

  async function signOut() {
    await turnAlertsOff(api).catch(() => undefined);
    await api.signOut();
    client.clear();
    await navigate("/sign-in", { replace: true });
  }

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:p-2">
        Skip to content
      </a>
      <header className="border-b border-border bg-surface">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-3 px-4 py-3">
          <a href={env.VITE_SITE_URL} aria-label="TruckBuck home" className="mr-auto">
            <Logo className="h-10 w-auto" />
          </a>
          {ready ? (
            <nav aria-label="Portal" className="flex flex-wrap gap-1">
              {canBook(role) ? (
                <NavLink to="/book" className={navClass}>
                  Book a truck
                </NavLink>
              ) : null}
              <NavLink to="/bookings" className={navClass}>
                My bookings
              </NavLink>
              {seesMoney(role) ? (
                <NavLink to="/payments" className={navClass}>
                  Payments
                </NavLink>
              ) : null}
              {role === "owner" ? (
                <NavLink to="/team" className={navClass}>
                  Team
                </NavLink>
              ) : null}
            </nav>
          ) : null}
          {owner ? (
            <nav aria-label="Truck owner" className="flex flex-wrap gap-1">
              <NavLink to="/loads" className={navClass}>
                Find loads
              </NavLink>
              <NavLink to="/trips" className={navClass}>
                My trips
              </NavLink>
              <NavLink to="/fleet" className={navClass}>
                Trucks and drivers
              </NavLink>
              <NavLink to="/papers" className={navClass}>
                Papers and bank
              </NavLink>
              <NavLink to="/earnings" className={navClass}>
                Payments
              </NavLink>
            </nav>
          ) : null}
          {session.data ? (
            <Button variant="ghost" size="sm" onClick={() => void signOut()}>
              Sign out
            </Button>
          ) : null}
        </div>
      </header>
      <main id="main" className="mx-auto max-w-3xl px-4 py-6 md:py-10">
        <Outlet />
      </main>
      <footer className="mx-auto max-w-3xl px-4 pb-10 text-sm text-muted-foreground">
        {me.data?.company ? <p>Booking for {me.data.company.name}</p> : null}
        {me.data?.owner ? <p>Signed in for {me.data.owner.name}</p> : null}
        <p>
          <Link
            className="inline-block py-1.5 text-link underline"
            to="/help"
            state={{ from: pathname }}
          >
            {ready || owner ? "Help, or report a problem" : "Step-by-step help"}
          </Link>
        </p>
        <p>
          <Link className="inline-block py-1.5 text-link underline" to="/app">
            Install the app and turn on alerts
          </Link>
        </p>
        {env.VITE_SUPPORT_PHONE ? (
          <p>
            Need help? Call{" "}
            <a className="text-link underline" href={`tel:${env.VITE_SUPPORT_PHONE}`}>
              {env.VITE_SUPPORT_PHONE}
            </a>
          </p>
        ) : null}
      </footer>
    </div>
  );
}

export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  useEffect(() => {
    document.title = `${title} · TruckBuck`;
  }, [title]);
  return (
    <div className="mb-6 grid gap-1">
      <h1 className="text-2xl font-bold md:text-3xl">{title}</h1>
      {children ? <p className="text-muted-foreground">{children}</p> : null}
    </div>
  );
}

export function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card variant="outline" className="p-6" role="alert">
      <h1 className="text-xl font-bold">{title}</h1>
      <p className="text-muted-foreground">{children}</p>
    </Card>
  );
}
