import { createBrowserRouter, type RouteObject } from "react-router";

import { RequireAuth } from "@/auth/require-auth";
import { AppShell } from "@/layouts/app-shell";
import { NotFoundPage } from "@/routes/not-found";
import { RouteErrorBoundary } from "@/routes/route-error-boundary";

/**
 * Route table. Pages are lazy-loaded into their own chunks; the shell, guard
 * and error/404 views are eager so they render instantly.
 *
 * A factory, not a constant: a data router resolves `lazy` routes in place, so
 * each router (and each test) gets its own route objects.
 */
export function createRoutes(): RouteObject[] {
  return [
    {
      path: "/",
      ErrorBoundary: RouteErrorBoundary,
      children: [
        {
          path: "login",
          lazy: { Component: async () => (await import("@/routes/login")).LoginPage },
        },
        {
          Component: RequireAuth,
          children: [
            {
              Component: AppShell,
              children: [
                {
                  index: true,
                  lazy: {
                    Component: async () => (await import("@/routes/dashboard")).DashboardPage,
                  },
                },
                {
                  path: "leads",
                  lazy: { Component: async () => (await import("@/routes/leads")).LeadsRoute },
                },
                {
                  path: "leads/:id",
                  lazy: {
                    Component: async () => (await import("@/routes/lead-detail")).LeadDetailRoute,
                  },
                },
                {
                  path: "staff",
                  lazy: { Component: async () => (await import("@/routes/staff")).StaffPage },
                },
                {
                  path: "audit",
                  lazy: { Component: async () => (await import("@/routes/audit")).AuditRoute },
                },
                { path: "*", Component: NotFoundPage },
              ],
            },
          ],
        },
      ],
    },
  ];
}

export function createAppRouter() {
  return createBrowserRouter(createRoutes());
}
