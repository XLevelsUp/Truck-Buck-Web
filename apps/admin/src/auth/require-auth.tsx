import { Navigate, Outlet, useLocation } from "react-router";

import { Spinner } from "@truckbuck/ui/spinner";

import { NoAccessPage } from "@/routes/no-access";

import { useAuth } from "./auth-context";

/**
 * Layout route guard: child routes render only for signed-in, active staff.
 * Signed-in users without a staff membership see the no-access page (RLS
 * would show them nothing anyway).
 */
export function RequireAuth() {
  const { state } = useAuth();
  const location = useLocation();

  if (state.status === "loading") {
    return (
      <div className="grid min-h-dvh place-items-center" role="status" aria-live="polite">
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner className="size-4" /> Loading the console…
        </span>
      </div>
    );
  }
  if (state.status === "signed_out") {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }
  if (state.memberships.length === 0) return <NoAccessPage email={state.user.email} />;
  return <Outlet />;
}
