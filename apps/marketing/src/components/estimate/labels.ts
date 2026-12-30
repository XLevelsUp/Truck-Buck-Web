import type { CityOption } from "@truckbuck/ui/city-picker";

import type { Content } from "@/content";
import type { Locale } from "@/i18n/locales";

/** The slice of copy the widget needs, passed from the server as props (keeps en.ts out of the client bundle). */
export interface WidgetLabels {
  widget: Content["home"]["widget"];
  result: Content["home"]["result"];
  lead: Content["home"]["lead"];
  errors: Content["home"]["errors"];
  whatsapp: Content["whatsapp"];
  privacyHref: string;
}

export interface WidgetTruck {
  slug: string;
  name: string;
  iconKey: string;
  lengthFt: number;
  payloadTonnes: number;
}

export interface WidgetConfig {
  /** Served cities, offered in the pickup and drop fields before any address. */
  cities: CityOption[];
  trucks: WidgetTruck[];
  whatsappNumber: string | null;
  turnstileSiteKey: string | null;
  mapsEmbedKey: string | null;
  callbackMinutes: number | null;
  /** The customer booking portal (book.truckbuck.in). Null: leave a number instead. */
  portalUrl?: string | null;
  /** Language the lead came from. */
  locale: Locale;
}
