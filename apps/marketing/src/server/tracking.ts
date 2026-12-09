import "server-only";

import { z } from "zod";

import { log } from "@/server/log";

import { siteRpc } from "./supabase";

/** What the shipper may see: no phone numbers, prices or addresses. */
const ViewSchema = z.object({
  ref: z.string(),
  status: z.string(),
  delayed: z.boolean().nullable(),
  from_city: z.string().nullable(),
  to_city: z.string().nullable(),
  pickup_window_start: z.string().nullable(),
  last_location_text: z.string().nullable(),
  last_update_at: z.string().nullable(),
  eta: z.string().nullable(),
  vehicle_number: z.string().nullable(),
  driver_first_name: z.string().nullable(),
  reached_pickup_at: z.string().nullable(),
  loaded_at: z.string().nullable(),
  reached_drop_at: z.string().nullable(),
  unloaded_at: z.string().nullable(),
  lang: z.string().nullable().optional(),
  expires_at: z.string(),
});

export type TrackingView = z.infer<typeof ViewSchema>;

export type TrackingResult =
  | { kind: "ok"; view: TrackingView }
  | { kind: "not_found" }
  | { kind: "expired" }
  | { kind: "unavailable" };

/** Tokens are URL-safe base64, 20 to 64 characters; anything else is not a link we made. */
const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

/** Reads a trip by its tracking token (secret-gated database function; each view is counted). */
export async function getTracking(token: string): Promise<TrackingResult> {
  if (!TOKEN.test(token)) return { kind: "not_found" };
  const result = await siteRpc<unknown>("site_tracking_view", { p_token: token });
  if (!result) return { kind: "unavailable" };
  if (result.error) {
    log.error("site_tracking_view failed", result.error.message);
    return { kind: "unavailable" };
  }
  const data = result.data as { error?: string } | null;
  if (data?.error === "expired") return { kind: "expired" };
  if (!data || data.error) return { kind: "not_found" };
  const parsed = ViewSchema.safeParse(data);
  // A cancelled trip has nothing to track.
  if (parsed.success && parsed.data.status === "cancelled") return { kind: "expired" };
  if (!parsed.success) {
    log.error("site_tracking_view returned an unexpected shape", parsed.error.message);
    return { kind: "unavailable" };
  }
  return { kind: "ok", view: parsed.data };
}

export const TRACKING_STEPS = [
  "assigned",
  "reached_pickup",
  "loaded",
  "in_transit",
  "reached_drop",
  "unloaded",
  "delivered",
] as const;
export type TrackingStep = (typeof TRACKING_STEPS)[number];

const DELIVERED = new Set([
  "pod_collected",
  "pod_verified",
  "invoiced",
  "paid",
  "settled",
  "closed",
]);

/** Index of the current step: POD and later count as delivered, earlier states as step 0. */
export function currentStep(status: string): number {
  if (DELIVERED.has(status)) return TRACKING_STEPS.length - 1;
  const i = (TRACKING_STEPS as readonly string[]).indexOf(status);
  return Math.max(0, i);
}
