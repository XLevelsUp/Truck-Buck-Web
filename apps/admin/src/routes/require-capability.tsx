import type { ReactNode } from "react";

import { can, type Capability, roleLabel } from "@truckbuck/types/ops";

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
  const { permissions, roleKey, roleName } = useActiveMembership();
  if (can(permissions, capability)) return children;
  return (
    <>
      <PageHeader title="Not available for your role" />
      <p className="text-sm text-muted-foreground">
        {roleLabel(roleKey, roleName)} can&apos;t open this screen. Ask your ops manager if you need
        it.
      </p>
    </>
  );
}
