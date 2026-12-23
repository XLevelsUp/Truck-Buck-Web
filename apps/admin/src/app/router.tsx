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
                {
                  path: "enquiries",
                  lazy: {
                    Component: async () =>
                      (await import("@/routes/enquiry-inbox")).EnquiryInboxRoute,
                  },
                },
                {
                  path: "enquiries/all",
                  lazy: {
                    Component: async () => (await import("@/routes/records")).EnquiriesRoute,
                  },
                },
                {
                  path: "enquiries/:id",
                  lazy: { Component: async () => (await import("@/routes/records")).EnquiryRoute },
                },
                {
                  path: "bookings/new",
                  lazy: {
                    Component: async () => (await import("@/routes/booking-desk")).NewBookingRoute,
                  },
                },
                {
                  path: "bookings/board",
                  lazy: {
                    Component: async () =>
                      (await import("@/routes/booking-board")).BookingBoardRoute,
                  },
                },
                {
                  path: "bookings/approvals",
                  lazy: {
                    Component: async () =>
                      (await import("@/routes/fare-approvals")).FareApprovalsRoute,
                  },
                },
                {
                  path: "bookings",
                  lazy: { Component: async () => (await import("@/routes/records")).BookingsRoute },
                },
                {
                  path: "bookings/:id",
                  lazy: { Component: async () => (await import("@/routes/records")).BookingRoute },
                },
                {
                  path: "shippers",
                  lazy: { Component: async () => (await import("@/routes/records")).ShippersRoute },
                },
                {
                  path: "shippers/:id",
                  lazy: { Component: async () => (await import("@/routes/records")).ShipperRoute },
                },
                {
                  path: "transporters",
                  lazy: {
                    Component: async () => (await import("@/routes/records")).TransportersRoute,
                  },
                },
                {
                  path: "transporters/:id",
                  lazy: {
                    Component: async () => (await import("@/routes/records")).TransporterRoute,
                  },
                },
                {
                  path: "pilot",
                  lazy: { Component: async () => (await import("@/routes/pilot")).PilotRoute },
                },
                {
                  path: "tickets",
                  lazy: {
                    Component: async () => (await import("@/routes/tickets")).TicketDeskRoute,
                  },
                },
                {
                  path: "tickets/list",
                  lazy: { Component: async () => (await import("@/routes/records")).TicketsRoute },
                },
                {
                  path: "tickets/:id",
                  lazy: { Component: async () => (await import("@/routes/tickets")).TicketRoute },
                },
                {
                  path: "dispatch",
                  lazy: {
                    Component: async () =>
                      (await import("@/routes/dispatch-desk")).DispatchDeskRoute,
                  },
                },
                {
                  path: "trips",
                  lazy: {
                    Component: async () => (await import("@/routes/trip-tower")).TripTowerRoute,
                  },
                },
                {
                  path: "inbox",
                  lazy: { Component: async () => (await import("@/routes/inbox")).InboxRoute },
                },
                {
                  path: "calls",
                  lazy: { Component: async () => (await import("@/routes/calls")).CallsRoute },
                },
                {
                  path: "verification",
                  lazy: {
                    Component: async () =>
                      (await import("@/routes/verification")).VerificationRoute,
                  },
                },
                {
                  path: "duplicates",
                  lazy: {
                    Component: async () => (await import("@/routes/duplicates")).DuplicatesRoute,
                  },
                },
                {
                  path: "finance",
                  lazy: { Component: async () => (await import("@/routes/finance")).FinanceRoute },
                },
                {
                  path: "reports",
                  lazy: { Component: async () => (await import("@/routes/records")).ReportsRoute },
                },
                {
                  path: "roles",
                  lazy: { Component: async () => (await import("@/routes/roles")).RolesRoute },
                },
                {
                  path: "settings",
                  lazy: {
                    Component: async () => (await import("@/routes/settings")).SettingsRoute,
                  },
                },
                {
                  path: "settings/notifications",
                  lazy: {
                    Component: async () =>
                      (await import("@/routes/notification-rules")).NotificationRulesRoute,
                  },
                },
                {
                  path: "settings/templates",
                  lazy: {
                    Component: async () => (await import("@/routes/templates")).TemplatesRoute,
                  },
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
