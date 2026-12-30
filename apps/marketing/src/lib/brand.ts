import { type LogoColors } from "@truckbuck/ui/brand/logo-geometry";
import { colors } from "@truckbuck/ui/tokens";

/**
 * Colours for brand assets rendered outside CSS (SVG files, PNG icons, OG
 * images), read from the design tokens so nothing here is a raw value.
 */
export const brandColors = {
  onLight: {
    accent: colors["logo-accent"],
    ink: colors["logo-ink"],
    tile: colors["logo-tile"],
  },
  /** Reversed lockup for dark or photographic backgrounds. */
  onDark: {
    accent: colors["logo-accent"],
    ink: colors["logo-ink-reversed"],
    tile: colors["logo-tile"],
  },
} satisfies Record<string, LogoColors>;

export const brandTheme = {
  /** Browser UI tint (address bar on Android). */
  themeColor: colors["surface-brand"],
  background: colors.background,
  surfaceBrand: colors["surface-brand"],
  onBrand: colors["surface-brand-foreground"],
  accent: colors.accent,
  onAccent: colors["accent-foreground"],
  muted: colors["primary-soft"],
} as const;
