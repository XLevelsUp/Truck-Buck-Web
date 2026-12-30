import { env } from "@/env";

import type { PortalApi } from "./api";
import { PortalError } from "./api";

/** Alerts work here: the keys are set and the browser has what it takes. */
export const pushSupported = () =>
  env.VITE_PUSH_PUBLIC_KEY !== "" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window;

async function subscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** On only when this browser is subscribed AND it belongs to the signed-in person. */
export async function alertsOn(api: PortalApi): Promise<boolean> {
  const current = await subscription();
  return current ? api.hasDevice(current.endpoint) : false;
}

export async function turnAlertsOn(api: PortalApi): Promise<void> {
  if ((await Notification.requestPermission()) !== "granted") {
    throw new PortalError(
      "Alerts are blocked for Truck Buck. Allow notifications in your browser settings, then try again.",
      "blocked",
    );
  }
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) throw new PortalError("Reload this page and try again.");
  const current = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: env.VITE_PUSH_PUBLIC_KEY,
  });
  const { endpoint, keys } = current.toJSON();
  await api.saveDevice({
    endpoint: endpoint ?? "",
    p256dh: keys?.p256dh ?? "",
    auth: keys?.auth ?? "",
  });
}

/** Also run at sign-out, so the next person on this phone gets nothing. */
export async function turnAlertsOff(api: PortalApi): Promise<void> {
  const current = await subscription();
  if (!current) return;
  // The browser first: even if we cannot be reached, this phone goes quiet.
  await current.unsubscribe();
  await api.removeDevice(current.endpoint);
}

/** Someone else's alerts left on this browser, after a session that ran out. */
export async function dropOthersAlerts(api: PortalApi): Promise<void> {
  const current = await subscription();
  if (current && !(await api.hasDevice(current.endpoint))) await current.unsubscribe();
}
