import type { ReactNode } from "react";

import { can, type Capability, STAFF_ROLE_LABELS } from "@truckbuck/types/ops";

import { PageHeader } from "@/components/page-header";
import { useActiveMembership } from "@/tenant/tenant-context";

/**
 * Hides a screen from roles without the capability. A convenience only: the
 * database refuses the same data to the same roles.
 */
export function RequireCapability({
  capability,
  children,
}: {
  capability: Capability;
  children: ReactNode;
}) {
  const { role } = useActiveMembership();
  if (can(role, capability)) return children;
  return (
    <>
      <PageHeader title="Not available for your role" />
      <p className="text-sm text-muted-foreground">
        {STAFF_ROLE_LABELS[role]} can&apos;t open this screen. Ask your ops manager if you need it.
      </p>
    </>
  );
}
