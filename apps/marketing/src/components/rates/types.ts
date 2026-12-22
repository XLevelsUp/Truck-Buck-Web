import type { ReactNode } from "react";

import type { Content } from "@/content";

export type RateLabels = Content["truckBooking"]["rates"];

/** One truck on the lane, ready to show. No rate-card internals. */
export interface RateItem {
  slug: string;
  name: string;
  body: string;
  payloadTonnes: number;
  sample: boolean;
  rate: {
    basis: "market" | "estimate";
    ratePaise: number;
    lowPaise: number;
    highPaise: number;
    trend: "up" | "down" | null;
    tripCount: number;
    transitHours: { min: number; max: number };
  } | null;
  media: ReactNode;
}

export interface LaneInfo {
  from: { slug: string; name: string };
  to: { slug: string; name: string };
  km: number;
}
