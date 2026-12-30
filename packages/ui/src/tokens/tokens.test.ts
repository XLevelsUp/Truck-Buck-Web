import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { contrastRatio, formatRatio } from "./contrast";
import { buildTokensCss } from "./css";
import { colorRoles, colors, contrastPairs, palette } from "./tokens";

describe("colour tokens", () => {
  it("defines every role", () => {
    expect(Object.keys(colors).sort()).toEqual([...colorRoles].sort());
  });

  it("uses the exact brand guideline values (v1.1)", () => {
    expect(palette.brand).toEqual({
      princetonOrange: "#FC8603",
      jetBlack: "#292F36",
      platinum: "#F5F6F7",
      paleSlate: "#AEB5BC",
    });
    expect(palette.status).toEqual({
      success: "#16A36A",
      warning: "#F2B544",
      error: "#DC4545",
      information: "#3485D8",
    });
  });

  it.each(contrastPairs.map((p) => [p.fg, p.bg, p.min] as const))(
    "%s on %s meets WCAG 2.2 AA (≥ %s:1)",
    (fg, bg, min) => {
      const ratio = contrastRatio(colors[fg], colors[bg]);
      expect(ratio, `${fg} on ${bg} is ${formatRatio(ratio)}`).toBeGreaterThanOrEqual(min);
    },
  );
});

describe("contrast maths", () => {
  it("matches the WCAG reference values", () => {
    expect(contrastRatio("#000000", "#FFFFFF")).toBeCloseTo(21, 5);
    expect(contrastRatio("#777777", "#FFFFFF")).toBeCloseTo(4.48, 2);
  });

  it("truncates rather than rounds, so a failing ratio never looks like a pass", () => {
    expect(formatRatio(4.499)).toBe("4.49:1");
  });
});

describe("generated tokens.css", () => {
  it("is day mode only, whatever the device is set to", () => {
    const css = buildTokensCss();
    expect(css).toContain("color-scheme: only light;");
    expect(css).not.toMatch(/prefers-color-scheme|data-theme/);
  });

  it("is up to date with tokens.ts (run `pnpm --filter @truckbuck/ui tokens`)", () => {
    const onDisk = readFileSync(join(import.meta.dirname, "../styles/tokens.css"), "utf8");
    expect(onDisk).toBe(buildTokensCss());
  });
});
