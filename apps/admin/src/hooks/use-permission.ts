import { useActiveMembership } from "@/tenant/tenant-context";

/** True when the active role grants the permission (or any of a list). UI only: the database decides. */
export function usePermission(key: string | readonly string[]): boolean {
  const { permissions } = useActiveMembership();
  const keys = typeof key === "string" ? [key] : key;
  return keys.some((k) => permissions.includes(k));
}
