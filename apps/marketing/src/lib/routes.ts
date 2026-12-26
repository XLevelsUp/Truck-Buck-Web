import type { MetadataRoute } from "next";

import { type Locale, localizedHref } from "@/i18n/locales";

/**
 * Every public route, in one place. Drives the sitemap and navigation, so a
 * new page that is missing here will not be indexed — add it here first.
 * Paths are unprefixed (English); translated variants come from
 * `localizedPaths` in src/i18n/locales.ts.
 */
type RouteEntry = {
  path: `/${string}`;
  changeFrequency: NonNullable<MetadataRoute.Sitemap[number]["changeFrequency"]>;
  priority: number;
  lastModified: string;
};

export const routes = {
  home: { path: "/", changeFrequency: "weekly", priority: 1, lastModified: "2026-11-24" },
  shippers: {
    path: "/shippers",
    changeFrequency: "monthly",
    priority: 0.9,
    lastModified: "2026-11-24",
  },
  // Key kept from when this page was /transporters (moved in FR8 parity phase 2).
  transporters: {
    path: "/find-load",
    changeFrequency: "monthly",
    priority: 0.9,
    lastModified: "2026-12-22",
  },
  drivers: {
    path: "/drivers",
    changeFrequency: "monthly",
    priority: 0.7,
    lastModified: "2026-11-24",
  },
  trucks: { path: "/trucks", changeFrequency: "weekly", priority: 0.8, lastModified: "2026-11-24" },
  pricing: {
    path: "/pricing",
    changeFrequency: "monthly",
    priority: 0.8,
    lastModified: "2026-11-24",
  },
  howItWorks: {
    path: "/how-it-works",
    changeFrequency: "monthly",
    priority: 0.7,
    lastModified: "2026-11-24",
  },
  privacy: {
    path: "/privacy",
    changeFrequency: "yearly",
    priority: 0.3,
    lastModified: "2026-11-24",
  },
  terms: { path: "/terms", changeFrequency: "yearly", priority: 0.3, lastModified: "2026-11-24" },
  refundPolicy: {
    path: "/refund-policy",
    changeFrequency: "yearly",
    priority: 0.3,
    lastModified: "2026-11-24",
  },
  grievance: {
    path: "/grievance",
    changeFrequency: "yearly",
    priority: 0.3,
    lastModified: "2026-11-24",
  },
  safety: {
    path: "/safety",
    changeFrequency: "monthly",
    priority: 0.7,
    lastModified: "2026-11-24",
  },
  about: { path: "/about", changeFrequency: "monthly", priority: 0.5, lastModified: "2026-11-24" },
  contact: {
    path: "/contact",
    changeFrequency: "monthly",
    priority: 0.6,
    lastModified: "2026-11-24",
  },
  help: { path: "/help", changeFrequency: "weekly", priority: 0.6, lastModified: "2026-11-24" },
  freightCalculator: {
    path: "/freight-calculator",
    changeFrequency: "weekly",
    priority: 0.8,
    lastModified: "2026-12-22",
  },
  onlineBooking: {
    path: "/online-truck-booking",
    changeFrequency: "monthly",
    priority: 0.7,
    lastModified: "2026-12-22",
  },
  containerTrucks: {
    path: "/container-trucks",
    changeFrequency: "monthly",
    priority: 0.6,
    lastModified: "2026-12-22",
  },
  accountDeletion: {
    path: "/account-deletion",
    changeFrequency: "yearly",
    priority: 0.2,
    lastModified: "2026-12-22",
  },
} as const satisfies Record<string, RouteEntry>;

export type RouteKey = keyof typeof routes;

/** The fare widget's anchor on the home page. Becomes /book when the web app ships. */
export const getPriceHref = "/#get-price";

/** The blog index. Not in `routes`: it is listed in the sitemap only once an article is published. */
export const blogPath = "/blog";

/** The header's audience tabs, as on FR8: businesses book trucks, truck owners find loads. */
export const audienceTabs = [
  { key: "bookTruck", href: routes.home.path },
  { key: "findLoad", href: routes.transporters.path },
] as const;

/** Header links beside the tabs (xl and up). */
export const primaryNav = [
  { key: "freightCalculator", href: routes.freightCalculator.path },
  { key: "trucks", href: routes.trucks.path },
  { key: "help", href: routes.help.path },
] as const;

/** The menu drawer: every main page. */
export const menuNav = [
  { key: "bookTruck", href: routes.home.path },
  { key: "findLoad", href: routes.transporters.path },
  { key: "freightCalculator", href: routes.freightCalculator.path },
  { key: "onlineBooking", href: routes.onlineBooking.path },
  { key: "trucks", href: routes.trucks.path },
  { key: "containerTrucks", href: routes.containerTrucks.path },
  { key: "shippers", href: routes.shippers.path },
  { key: "drivers", href: routes.drivers.path },
  { key: "pricing", href: routes.pricing.path },
  { key: "help", href: routes.help.path },
] as const;

/** The fare widget's anchor on the home page in a given language. */
export function getPriceHrefFor(locale: Locale): string {
  return `${localizedHref(locale, routes.home.path)}#get-price`;
}
