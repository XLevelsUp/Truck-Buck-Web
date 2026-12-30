import { screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { shrinkPhoto } from "@/lib/photo";
import { READY, renderPortal } from "@/test/render";

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/this-browser";

/** A browser that can take alerts. jsdom has none of this. */
function pushBrowser(permission: NotificationPermission, subscribed = false) {
  let current: object | null = null;
  const unsubscribe = vi.fn(() => {
    current = null;
    return Promise.resolve(true);
  });
  const made = {
    endpoint: ENDPOINT,
    toJSON: () => ({ endpoint: ENDPOINT, keys: { p256dh: "p", auth: "a" } }),
    unsubscribe,
  };
  if (subscribed) current = made;
  const registration = {
    pushManager: {
      getSubscription: () => Promise.resolve(current),
      subscribe: () => {
        current = made;
        return Promise.resolve(made);
      },
    },
  };
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { getRegistration: () => Promise.resolve(registration) },
  });
  vi.stubGlobal("PushManager", class {});
  vi.stubGlobal("Notification", { requestPermission: () => Promise.resolve(permission) });
  return { unsubscribe };
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

describe("app and alerts", () => {
  it("turns alerts on and off, and off at sign-out", async () => {
    const { unsubscribe } = pushBrowser("granted");
    const { user, state } = renderPortal("/app", READY);
    await user.click(await screen.findByRole("button", { name: "Turn on alerts" }));
    expect(await screen.findByText("Alerts are on.")).toBeInTheDocument();
    expect(state.devices).toEqual([ENDPOINT]);

    await user.click(screen.getByRole("button", { name: "Turn off alerts" }));
    expect(await screen.findByText("Alerts are off.")).toBeInTheDocument();
    expect(state.devices).toEqual([]);

    await user.click(await screen.findByRole("button", { name: "Turn on alerts" }));
    await screen.findByText("Alerts are on.");
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(state.signedIn).toBe(false));
    expect(state.devices).toEqual([]);
    expect(unsubscribe).toHaveBeenCalledTimes(2);
  });

  it("says what to do when notifications are blocked", async () => {
    pushBrowser("denied");
    const { user, state } = renderPortal("/app", READY);
    await user.click(await screen.findByRole("button", { name: "Turn on alerts" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Allow notifications/);
    expect(state.devices).toEqual([]);
  });

  it("drops alerts that belong to the last person on this phone", async () => {
    const { unsubscribe } = pushBrowser("granted", true);
    renderPortal("/bookings", READY);
    await waitFor(() => expect(unsubscribe).toHaveBeenCalledOnce());
  });

  it("offers no alerts where the browser cannot take them, or signed out", async () => {
    renderPortal("/app", READY);
    expect(
      await screen.findByText("Alerts are not available in this browser."),
    ).toBeInTheDocument();
  });

  it("opens signed out, with the install steps", async () => {
    renderPortal("/app");
    expect(await screen.findByText("Sign in to turn on alerts.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Truck Buck on your home screen" })).toBeVisible();
  });
});

describe("shrinkPhoto", () => {
  it("leaves PDFs, small photos and unreadable photos as they are", async () => {
    const pdf = new File([new Uint8Array(3_000_000)], "a.pdf", { type: "application/pdf" });
    const small = new File(["x"], "a.jpg", { type: "image/jpeg" });
    const broken = new File([new Uint8Array(3_000_000)], "b.jpg", { type: "image/jpeg" });
    expect(await shrinkPhoto(pdf)).toBe(pdf);
    expect(await shrinkPhoto(small)).toBe(small);
    expect(await shrinkPhoto(broken)).toBe(broken);
  });
});
