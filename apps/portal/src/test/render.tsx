import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createMemoryRouter, RouterProvider } from "react-router";

import { AppProviders } from "@/app/providers";
import { routes } from "@/app/router";
import { createFakeApi, type FakeState } from "@/lib/fake-api";

/** The whole portal at `path`, on the in-memory backend. */
export function renderPortal(path: string, initial: Partial<FakeState> = {}) {
  const fake = createFakeApi(initial);
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  const user = userEvent.setup();
  render(
    <AppProviders api={fake.api}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { ...fake, router, user };
}

/** A customer who has finished sign-up and can book. */
export const READY: Partial<FakeState> = {
  signedIn: true,
  phone: "+919800000001",
  profile: { full_name: "Asha Kumar", roles: ["shipper"], status: "active" },
  company: {
    name: "Asha Textiles",
    gstin: null,
    city: "Coimbatore",
    ref: "TB-SH-000900",
    role: "owner",
  },
};
