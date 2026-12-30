"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { cn } from "@truckbuck/ui/lib/utils";

import { stripLocale } from "@/i18n/locales";

export interface AudienceTab {
  key: "bookTruck" | "findLoad";
  href: string;
  label: string;
}

/** Pages for truck owners and drivers: everything else is the business side. */
const OWNER_PATHS = /^\/(find-load|drivers)(\/|$)/;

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
      <ul className="flex items-center gap-1">
        {tabs.map((tab) => {
          const current = tab.key === active;
          return (
            <li key={tab.key}>
              <Link
                href={tab.href}
                aria-current={current ? "true" : undefined}
                className={cn(
                  "relative block rounded-md px-3 py-2 font-semibold whitespace-nowrap focus-ring",
                  current
                    ? "text-foreground after:absolute after:inset-x-3 after:-bottom-1 after:h-1 after:rounded-full after:bg-accent"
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
