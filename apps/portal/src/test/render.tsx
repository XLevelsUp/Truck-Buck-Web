import { render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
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

/** Picks a city in a field that opens the city list. A city we don't serve is used as typed. */
export async function pickCity(user: UserEvent, field: string | RegExp, name: string) {
  await user.click(screen.getByLabelText(field));
  const list = await screen.findByRole("dialog");
  await user.type(within(list).getByRole("searchbox"), name);
  await user.click(within(list).getAllByRole("button", { name: new RegExp(name) })[0]!);
}
