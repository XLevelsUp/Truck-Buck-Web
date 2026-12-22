// Validate env before anything else renders: a bad config fails loudly.
import "./styles.css";
import "./env";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";

import { AppProviders } from "./app/providers";
import { routes } from "./app/router";
import type { PortalApi } from "./lib/api";

const container = document.getElementById("root");
if (!container) throw new Error("Missing #root element in index.html");

// The fake backend is a separate chunk, loaded only in local development.
const api: PortalApi =
  import.meta.env.VITE_PORTAL_FAKE === "true" && import.meta.env.DEV
    ? (await import("./lib/fake-api")).createFakeApi().api
    : (await import("./lib/supabase-api")).createSupabaseApi();

createRoot(container).render(
  <StrictMode>
    <AppProviders api={api}>
      <RouterProvider router={createBrowserRouter(routes)} />
    </AppProviders>
  </StrictMode>,
);
