/**
 * Sidebar navigation by module. Keep in sync with app/router.tsx and the
 * shortcut table in hotkeys/hotkeys.ts. An item shows when the role holds any
 * of `anyOf`; the database refuses the same data to everyone else.
 */
export interface NavItem {
  to: string;
  label: string;
  /** Two-letter mark shown when the sidebar is collapsed. */
  short: string;
  /** Two-key shortcut ("g b"). */
  shortcut: string;
  /** Any of these permissions shows the item. Empty: everyone. */
  anyOf: readonly string[];
  end?: boolean;
  /** Phase that delivers the working screen, when not built yet. */
  comingIn?: number;
}

export const navItems: readonly NavItem[] = [
  { to: "/", label: "Home", short: "Ho", shortcut: "g d", anyOf: [], end: true },
  {
    to: "/leads",
    label: "Leads",
    short: "Le",
    shortcut: "g l",
    anyOf: ["leads.view", "transporter_leads.view", "privacy_requests.view"],
  },
  { to: "/enquiries", label: "Enquiries", short: "En", shortcut: "g e", anyOf: ["enquiries.view"] },
  { to: "/bookings", label: "Bookings", short: "Bk", shortcut: "g b", anyOf: ["bookings.view"] },
  {
    to: "/dispatch",
    label: "Dispatch",
    short: "Di",
    shortcut: "g p",
    anyOf: ["dispatch.view"],
  },
  {
    to: "/trips",
    label: "Trips",
    short: "Tr",
    shortcut: "g t",
    anyOf: ["trips.view"],
  },
  { to: "/inbox", label: "Inbox", short: "In", shortcut: "g i", anyOf: ["interactions.view"] },
  { to: "/calls", label: "Calls", short: "Ca", shortcut: "g c", anyOf: ["interactions.view"] },
  { to: "/shippers", label: "Shippers", short: "Sh", shortcut: "g s", anyOf: ["shippers.view"] },
  {
    to: "/transporters",
    label: "Transporters",
    short: "Tp",
    shortcut: "g r",
    anyOf: ["transporters.view"],
  },
  {
    to: "/verification",
    label: "Verification",
    short: "Ve",
    shortcut: "g v",
    anyOf: ["verification.view"],
  },
  { to: "/tickets", label: "Tickets", short: "Tk", shortcut: "g k", anyOf: ["tickets.view"] },
  { to: "/pilot", label: "Pilot", short: "Pi", shortcut: "g w", anyOf: ["tickets.view"] },
  {
    to: "/finance",
    label: "Finance",
    short: "Fi",
    shortcut: "g f",
    anyOf: ["finance.view"],
  },
  {
    to: "/reports",
    label: "Reports",
    short: "Re",
    shortcut: "g o",
    anyOf: ["reports.view"],
    comingIn: 11,
  },
  { to: "/staff", label: "Staff", short: "St", shortcut: "g u", anyOf: ["staff.view"] },
  { to: "/roles", label: "Roles", short: "Ro", shortcut: "g y", anyOf: ["roles.view"] },
  { to: "/audit", label: "Audit log", short: "Au", shortcut: "g a", anyOf: ["audit.view"] },
  { to: "/settings", label: "Settings", short: "Se", shortcut: "g x", anyOf: ["settings.view"] },
];

export function visibleNavItems(permissions: readonly string[]): NavItem[] {
  return navItems.filter(
    (item) => item.anyOf.length === 0 || item.anyOf.some((key) => permissions.includes(key)),
  );
}
