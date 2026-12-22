/**
 * Permanent (301) redirects from the old truckbuck.in URLs to their new
 * homes, so links and rankings carry over. Empty until the client sends the
 * current URL list or Search Console access (NFC-20). Each entry:
 *   { source: "/old-path", destination: "/new-path" }
 * Sources use Next.js path syntax (":slug", ":path*" wildcards).
 */
export const legacyRedirects: readonly { source: string; destination: string }[] = [];

/** Pages this site has moved (301). /transporters became /find-load in FR8 parity phase 2. */
export const movedPages: readonly { source: string; destination: string }[] = [
  { source: "/transporters", destination: "/find-load" },
  { source: "/:locale(hi|ta)/transporters", destination: "/:locale/find-load" },
];
