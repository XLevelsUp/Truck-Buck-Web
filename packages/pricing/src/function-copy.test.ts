import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const script = fileURLToPath(
  new URL("../../../scripts/sync-function-pricing.mjs", import.meta.url),
);

describe("Edge Function copy of the fare engine", () => {
  it("matches packages/pricing (run scripts/sync-function-pricing.mjs after changing it)", () => {
    expect(() =>
      execFileSync(process.execPath, [script, "--check"], { stdio: "pipe" }),
    ).not.toThrow();
  });
});
