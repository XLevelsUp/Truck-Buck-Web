"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@truckbuck/ui/lib/utils";

export interface AudienceTab {
  key: "bookTruck" | "findLoad";
  href: string;
  label: string;
}

/** Pages for truck owners and drivers: everything else is the business side. */
const OWNER_PATHS = /^\/(find-load|drivers)(\/|$)/;
const stripLocale = (path: string) => path.replace(/^\/(hi|ta)(?=\/|$)/, "") || "/";

/**
 * FR8's header switch: Book Truck (businesses) or Find Load (truck owners).
 * Links, not a tab widget: each one goes to that audience's page. The current
 * side is marked with aria-current.
 */
export function AudienceTabs({
  tabs,
  label,
  className,
}: {
  tabs: AudienceTab[];
  label: string;
  className?: string;
}) {
  const path = stripLocale(usePathname());
  const active: AudienceTab["key"] = OWNER_PATHS.test(path) ? "findLoad" : "bookTruck";
  return (
    <nav aria-label={label} className={className}>
      <ul className="flex items-center gap-1 rounded-full border bg-surface-muted p-1">
        {tabs.map((tab) => {
          const current = tab.key === active;
          return (
            <li key={tab.key}>
              <Link
                href={tab.href}
                aria-current={current ? "true" : undefined}
                className={cn(
                  "block rounded-full px-4 py-1.5 text-sm font-semibold whitespace-nowrap focus-ring",
                  current
                    ? "bg-surface text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
