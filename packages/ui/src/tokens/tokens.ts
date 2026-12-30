/**
 * Truck Buck design tokens — the single source of truth.
 *
 * This is the ONLY file in the repo allowed to contain raw colour values
 * (enforced by `pnpm lint:colors` and the `no-restricted-syntax` ESLint rule).
 * Everything else uses semantic roles: Tailwind classes (`bg-primary`), CSS
 * variables (`var(--tb-primary)`), or `colors.primary` in code that
 * cannot read CSS (OG images, favicons).
 *
 * After editing, run `pnpm --filter @truckbuck/ui tokens` to regenerate
 * `src/styles/tokens.css`. A unit test fails if the CSS is stale, and another
 * fails if any text pair in `contrastPairs` drops below WCAG 2.2 AA.
 *
 * No imports and no TypeScript-only runtime syntax: Node runs this file
 * directly (type stripping) from the generator script.
 */

/* -------------------------------------------------------------------------- */
/* Palette — raw values. Never used directly by components.                    */
/* -------------------------------------------------------------------------- */

/**
 * Brand guidelines v1.1 (December 2026). `brand` and `status` hold the exact
 * approved values. `shade` holds the darker or lighter steps we added because the
 * exact values are too faint for text on white; the guide asks for these to be
 * documented as tokens (docs/design-system.md, section 2).
 */
export const palette = {
  neutral: {
    white: "#FFFFFF",
    black: "#000000",
  },
  brand: {
    /** Primary: main actions, highlights, the logo's buck. Never text on white (2.46:1). */
    princetonOrange: "#FC8603",
    /** Secondary: text, structure, dark bands. */
    jetBlack: "#292F36",
    /** Accent: light supporting surface. */
    platinum: "#F5F6F7",
    /** Neutral: decorative borders and dividers. Never text (2.07:1 on white). */
    paleSlate: "#AEB5BC",
  },
  status: {
    success: "#16A36A",
    warning: "#F2B544",
    error: "#DC4545",
    information: "#3485D8",
  },
  shade: {
    orangeTint: "#FFF3E5",
    orangeLight: "#FF9A2B",
    orangeMid: "#DB7300",
    orangeDark: "#C76A02",
    jetLight: "#3D454E",
    slateLight: "#D9DDE1",
    slateMid: "#7D868F",
    slateDark: "#5B646D",
    successTint: "#EAF7F1",
    successDark: "#0F7A4F",
    warningTint: "#FEF7E8",
    warningDark: "#8A5A00",
    errorTint: "#FDEEEE",
    errorDark: "#C53434",
    informationTint: "#EBF3FC",
    informationDark: "#2268B0",
  },
} as const;

/* -------------------------------------------------------------------------- */
/* Semantic colour roles. Day mode only: there is one theme, always light.     */
/* -------------------------------------------------------------------------- */

export const colorRoles = [
  "background",
  "foreground",
  "surface",
  "surface-foreground",
  "surface-muted",
  "muted-foreground",
  "surface-brand",
  "surface-brand-foreground",
  "border",
  "border-strong",
  "primary",
  "primary-foreground",
  "primary-hover",
  "primary-soft",
  "primary-soft-foreground",
  "accent",
  "accent-foreground",
  "accent-hover",
  "accent-border",
  "link",
  "ring",
  "success",
  "success-foreground",
  "success-soft",
  "success-soft-foreground",
  "success-mark",
  "warning",
  "warning-foreground",
  "warning-soft",
  "warning-soft-foreground",
  "warning-mark",
  "danger",
  "danger-foreground",
  "danger-soft",
  "danger-soft-foreground",
  "danger-mark",
  "info",
  "info-foreground",
  "info-soft",
  "info-soft-foreground",
  "info-mark",
  "overlay",
  // The logo: the ink (swoosh, "TRUCK") is black, or white on dark bands and
  // photos (`logo-ink-reversed`). The tile is the app-icon background.
  "logo-accent",
  "logo-ink",
  "logo-ink-reversed",
  "logo-tile",
] as const;

export type ColorRole = (typeof colorRoles)[number];

const { neutral, brand, status, shade } = palette;

export const colors: Record<ColorRole, string> = {
  background: neutral.white,
  foreground: brand.jetBlack,
  surface: neutral.white,
  "surface-foreground": brand.jetBlack,
  "surface-muted": brand.platinum,
  "muted-foreground": shade.slateDark,
  "surface-brand": brand.jetBlack,
  "surface-brand-foreground": neutral.white,
  border: brand.paleSlate,
  "border-strong": shade.slateMid,
  primary: brand.jetBlack,
  "primary-foreground": neutral.white,
  "primary-hover": shade.jetLight,
  "primary-soft": shade.orangeTint,
  "primary-soft-foreground": brand.jetBlack,
  accent: brand.princetonOrange,
  "accent-foreground": brand.jetBlack,
  "accent-hover": shade.orangeLight,
  "accent-border": shade.orangeDark,
  link: brand.jetBlack,
  ring: brand.jetBlack,
  success: shade.successDark,
  "success-foreground": neutral.white,
  "success-soft": shade.successTint,
  "success-soft-foreground": shade.successDark,
  "success-mark": status.success,
  warning: shade.warningDark,
  "warning-foreground": neutral.white,
  "warning-soft": shade.warningTint,
  "warning-soft-foreground": shade.warningDark,
  "warning-mark": status.warning,
  danger: shade.errorDark,
  "danger-foreground": neutral.white,
  "danger-soft": shade.errorTint,
  "danger-soft-foreground": shade.errorDark,
  "danger-mark": status.error,
  info: shade.informationDark,
  "info-foreground": neutral.white,
  "info-soft": shade.informationTint,
  "info-soft-foreground": shade.informationDark,
  "info-mark": status.information,
  overlay: "#292F3699",
  "logo-accent": brand.princetonOrange,
  "logo-ink": neutral.black,
  "logo-ink-reversed": neutral.white,
  "logo-tile": neutral.white,
};

/**
 * Pairs that must meet WCAG 2.2 AA. `min` is 4.5 for text
 * (1.4.3) and 3 for non-text UI such as input borders and focus rings (1.4.11).
 * Checked by `tokens.test.ts`; shown with live ratios on /styleguide.
 */
export const contrastPairs: readonly { fg: ColorRole; bg: ColorRole; min: 3 | 4.5 }[] = [
  // Body and secondary text on every surface.
  { fg: "foreground", bg: "background", min: 4.5 },
  { fg: "surface-foreground", bg: "surface", min: 4.5 },
  { fg: "foreground", bg: "surface-muted", min: 4.5 },
  { fg: "muted-foreground", bg: "background", min: 4.5 },
  { fg: "muted-foreground", bg: "surface", min: 4.5 },
  { fg: "muted-foreground", bg: "surface-muted", min: 4.5 },
  { fg: "link", bg: "background", min: 4.5 },
  { fg: "link", bg: "surface", min: 4.5 },
  { fg: "link", bg: "surface-muted", min: 4.5 },
  { fg: "surface-brand-foreground", bg: "surface-brand", min: 4.5 },
  // Filled components.
  { fg: "primary-foreground", bg: "primary", min: 4.5 },
  { fg: "primary-foreground", bg: "primary-hover", min: 4.5 },
  { fg: "primary-soft-foreground", bg: "primary-soft", min: 4.5 },
  { fg: "accent-foreground", bg: "accent", min: 4.5 },
  { fg: "accent-foreground", bg: "accent-hover", min: 4.5 },
  { fg: "success-foreground", bg: "success", min: 4.5 },
  { fg: "success-soft-foreground", bg: "success-soft", min: 4.5 },
  { fg: "warning-foreground", bg: "warning", min: 4.5 },
  { fg: "warning-soft-foreground", bg: "warning-soft", min: 4.5 },
  { fg: "danger-foreground", bg: "danger", min: 4.5 },
  { fg: "danger-soft-foreground", bg: "danger-soft", min: 4.5 },
  { fg: "info-foreground", bg: "info", min: 4.5 },
  { fg: "info-soft-foreground", bg: "info-soft", min: 4.5 },
  // Status colours used as text (error messages, inline status).
  { fg: "success", bg: "surface", min: 4.5 },
  { fg: "warning", bg: "surface", min: 4.5 },
  { fg: "danger", bg: "surface", min: 4.5 },
  { fg: "danger", bg: "background", min: 4.5 },
  { fg: "info", bg: "surface", min: 4.5 },
  // Non-text UI (WCAG 1.4.11).
  { fg: "border-strong", bg: "background", min: 3 },
  { fg: "border-strong", bg: "surface", min: 3 },
  { fg: "ring", bg: "background", min: 3 },
  { fg: "ring", bg: "surface", min: 3 },
  { fg: "accent-border", bg: "background", min: 3 },
  { fg: "accent-border", bg: "surface", min: 3 },
  { fg: "accent", bg: "surface-brand", min: 4.5 },
  { fg: "foreground", bg: "primary-soft", min: 4.5 },
  { fg: "muted-foreground", bg: "primary-soft", min: 4.5 },
  { fg: "foreground", bg: "warning-mark", min: 4.5 },
  { fg: "primary", bg: "background", min: 3 },
  // Logo legibility: the "TRUCK" half of the wordmark.
  { fg: "logo-ink", bg: "background", min: 4.5 },
  { fg: "logo-ink", bg: "surface", min: 4.5 },
  { fg: "logo-ink-reversed", bg: "surface-brand", min: 4.5 },
];

/* -------------------------------------------------------------------------- */
/* Typography                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * One variable sans (Geist) for everything, with Noto fallbacks so Hindi and
 * Tamil render in a matching humanist sans. Apps load the faces (next/font in
 * marketing) and set `--tb-font-sans-face` / `--tb-font-devanagari` /
 * `--tb-font-tamil`; the stack below falls back to system fonts otherwise.
 * No separate display face: Geist's 700–800 weights carry headlines, and a
 * second family would cost ~30 KB on the LCP path.
 */
export const fontFamilies = {
  sans: [
    "var(--tb-font-sans-face, ui-sans-serif)",
    "var(--tb-font-devanagari, 'Noto Sans Devanagari')",
    "var(--tb-font-tamil, 'Noto Sans Tamil')",
    "system-ui",
    "-apple-system",
    "'Segoe UI'",
    "Roboto",
    "sans-serif",
  ],
  mono: ["ui-monospace", "'SFMono-Regular'", "Menlo", "Consolas", "monospace"],
} as const;

/**
 * Fluid type scale. Sizes interpolate between a 360px and a 1280px viewport
 * with clamp(); body sizes stay fixed so form text never drops below 16px
 * (which also stops iOS zooming into focused inputs).
 */
export const typeScale = {
  xs: { size: "0.75rem", lineHeight: "1rem", tracking: "0.01em" },
  sm: { size: "0.875rem", lineHeight: "1.25rem", tracking: "0" },
  base: { size: "1rem", lineHeight: "1.5rem", tracking: "0" },
  lg: {
    size: "clamp(1.0625rem, 1.0136rem + 0.2174vw, 1.125rem)",
    lineHeight: "1.6",
    tracking: "0",
  },
  xl: {
    size: "clamp(1.125rem, 1.0272rem + 0.4348vw, 1.25rem)",
    lineHeight: "1.5",
    tracking: "-0.005em",
  },
  "2xl": {
    size: "clamp(1.25rem, 1.0543rem + 0.8696vw, 1.5rem)",
    lineHeight: "1.35",
    tracking: "-0.01em",
  },
  "3xl": {
    size: "clamp(1.5rem, 1.2065rem + 1.3043vw, 1.875rem)",
    lineHeight: "1.25",
    tracking: "-0.015em",
  },
  "4xl": {
    size: "clamp(1.75rem, 1.3587rem + 1.7391vw, 2.25rem)",
    lineHeight: "1.2",
    tracking: "-0.02em",
  },
  "5xl": {
    size: "clamp(2rem, 1.2174rem + 3.4783vw, 3rem)",
    lineHeight: "1.1",
    tracking: "-0.025em",
  },
  display: {
    size: "clamp(2.5rem, 1.1rem + 6vw, 6rem)",
    lineHeight: "0.98",
    tracking: "-0.025em",
  },
} as const;

export const fontWeights = {
  regular: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  extrabold: 800,
} as const;

/* -------------------------------------------------------------------------- */
/* Space, shape, depth, motion, layering, layout                              */
/* -------------------------------------------------------------------------- */

/** 4px grid: Tailwind's `p-1` = 4px, `p-4` = 16px, and so on. */
export const spacingBase = "0.25rem";

export const radii = {
  xs: "0.125rem",
  sm: "0.25rem",
  md: "0.375rem",
  lg: "0.5rem",
  xl: "0.75rem",
  "2xl": "1rem",
  "3xl": "1.5rem",
} as const;

/** Elevation: shadows are tinted with Jet Black, never pure black. */
export const shadows = {
  xs: "0 1px 2px 0 rgb(41 47 54 / 0.06)",
  sm: "0 1px 3px 0 rgb(41 47 54 / 0.08), 0 1px 2px -1px rgb(41 47 54 / 0.08)",
  md: "0 4px 8px -2px rgb(41 47 54 / 0.08), 0 2px 4px -2px rgb(41 47 54 / 0.06)",
  lg: "0 12px 20px -4px rgb(41 47 54 / 0.10), 0 4px 8px -4px rgb(41 47 54 / 0.06)",
  xl: "0 24px 40px -8px rgb(41 47 54 / 0.16), 0 8px 16px -8px rgb(41 47 54 / 0.08)",
} as const;

export const motion = {
  duration: { instant: "0ms", fast: "120ms", base: "200ms", slow: "320ms" },
  easing: {
    /** Most UI transitions. */
    standard: "cubic-bezier(0.2, 0, 0, 1)",
    /** Elements entering the screen. */
    enter: "cubic-bezier(0, 0, 0, 1)",
    /** Elements leaving the screen. */
    exit: "cubic-bezier(0.3, 0, 1, 1)",
  },
} as const;

/** Named layers. Use the `z-<name>` utilities, never raw numbers. */
export const zIndex = {
  base: 0,
  raised: 10,
  sticky: 20,
  "bottom-bar": 30,
  overlay: 40,
  modal: 50,
  popover: 60,
  toast: 70,
  "skip-link": 80,
} as const;

/** Mobile-first breakpoints. 360px is the design baseline (no media query needed). */
export const breakpoints = {
  xs: "22.5rem",
  md: "48rem",
  lg: "64rem",
  xl: "80rem",
  "2xl": "96rem",
} as const;

export const layout = {
  /** Max width of page content. */
  content: "76rem",
  /** Comfortable reading measure. */
  prose: "68ch",
  /** Minimum touch target (exceeds WCAG 2.2's 24px). */
  touchTarget: "2.75rem",
} as const;
