/**
 * Staging safety: when COMMS_ALLOWLIST is set (comma-separated E.164), real
 * providers only send to those numbers. Mocks send nothing, so they skip it.
 */
export function blockedByAllowlist(to: string, providerName: string): boolean {
  if (providerName === "mock") return false;
  const list = (Deno.env.get("COMMS_ALLOWLIST") ?? "")
    .split(",")
    .map((n) => n.trim())
    .filter(Boolean);
  return list.length > 0 && !list.includes(to);
}
