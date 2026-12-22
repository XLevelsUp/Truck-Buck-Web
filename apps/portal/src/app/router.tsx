import { Navigate, type RouteObject } from "react-router";

import { BookPage } from "@/routes/book";
import { BookingPage, BookingsPage } from "@/routes/bookings";
import { CompanyPage, TruckOwnerPage, WelcomePage } from "@/routes/onboarding";
import { SignInPage } from "@/routes/sign-in";

import { RequireCustomer } from "./gates";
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
          { path: "book", element: <BookPage /> },
          { path: "bookings", element: <BookingsPage /> },
          { path: "bookings/:ref", element: <BookingPage /> },
        ],
      },
      { path: "*", element: <Navigate to="/book" replace /> },
    ],
  },
];
