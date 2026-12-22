import { Navigate, type RouteObject } from "react-router";

import { canBook, seesMoney } from "@/lib/api";
import { BookPage } from "@/routes/book";
import { BookingPage, BookingsPage } from "@/routes/bookings";
import { CompanyPage, TruckOwnerPage, WelcomePage } from "@/routes/onboarding";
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
        element: <RequireCustomer step="truck_owner" />,
        children: [{ path: "truck-owner", element: <TruckOwnerPage /> }],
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
