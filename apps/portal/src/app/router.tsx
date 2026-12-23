import { Navigate, type RouteObject } from "react-router";

import { canBook, seesMoney } from "@/lib/api";
import { AppAlertsPage } from "@/routes/app-alerts";
import { BookPage } from "@/routes/book";
import { BookingPage, BookingsPage } from "@/routes/bookings";
import { HelpPage } from "@/routes/help";
import { CompanyPage, WelcomePage } from "@/routes/onboarding";
import { FleetPage } from "@/routes/owner-fleet";
import { OwnerJoinPage } from "@/routes/owner-join";
import { LoadsPage } from "@/routes/owner-loads";
import { EarningsPage } from "@/routes/owner-money";
import { OwnerPapersPage } from "@/routes/owner-papers";
import { OwnerTripPage, OwnerTripsPage } from "@/routes/owner-trips";
import { PaymentsPage } from "@/routes/payments";
import { SignInPage } from "@/routes/sign-in";
import { InvitePage, TeamPage } from "@/routes/team";

import { RequireCustomer, RequireRole } from "./gates";
import { Layout } from "./layout";

export const routes: RouteObject[] = [
  {
    element: <Layout />,
    children: [
      { index: true, element: <Navigate to="/book" replace /> },
      { path: "sign-in", element: <SignInPage /> },
      { path: "help", element: <HelpPage /> },
      { path: "app", element: <AppAlertsPage /> },
      {
        element: <RequireCustomer step="sign_up" />,
        children: [{ path: "welcome", element: <WelcomePage /> }],
      },
      {
        element: <RequireCustomer step="invite" />,
        children: [{ path: "invite", element: <InvitePage /> }],
      },
      {
        element: <RequireCustomer step="company" />,
        children: [{ path: "company", element: <CompanyPage /> }],
      },
      {
        element: <RequireCustomer step="owner_signup" />,
        children: [{ path: "owner/join", element: <OwnerJoinPage /> }],
      },
      {
        element: <RequireCustomer step="owner" />,
        children: [
          { path: "loads", element: <LoadsPage /> },
          { path: "trips", element: <OwnerTripsPage /> },
          { path: "trips/:ref", element: <OwnerTripPage /> },
          { path: "fleet", element: <FleetPage /> },
          { path: "papers", element: <OwnerPapersPage /> },
          { path: "earnings", element: <EarningsPage /> },
        ],
      },
      {
        element: <RequireCustomer step="ready" />,
        children: [
          {
            element: <RequireRole allow={canBook} />,
            children: [{ path: "book", element: <BookPage /> }],
          },
          { path: "bookings", element: <BookingsPage /> },
          { path: "bookings/:ref", element: <BookingPage /> },
          {
            element: <RequireRole allow={seesMoney} />,
            children: [{ path: "payments", element: <PaymentsPage /> }],
          },
          {
            element: <RequireRole allow={(role) => role === "owner"} />,
            children: [{ path: "team", element: <TeamPage /> }],
          },
        ],
      },
      { path: "*", element: <Navigate to="/book" replace /> },
    ],
  },
];
