import type { Capability } from "@truckbuck/types/ops";

/**
 * Sidebar navigation. Keep in sync with the routes in app/router.tsx.
 * Items a role cannot use are hidden; the database refuses them anyway.
 */
export interface NavItem {
  to: string;
  label: string;
  /** Two-key shortcut shown in the sidebar and the help dialog. */
  shortcut: string;
  capability?: Capability;
  end?: boolean;
}

export const navItems: readonly NavItem[] = [
  { to: "/", label: "Dashboard", shortcut: "g d", end: true },
  { to: "/leads", label: "Leads", shortcut: "g l", capability: "leads.view" },
  { to: "/staff", label: "Staff", shortcut: "g s", capability: "staff.view" },
  { to: "/audit", label: "Audit log", shortcut: "g a", capability: "audit.view_all" },
];
