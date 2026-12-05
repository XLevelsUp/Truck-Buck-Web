import { type LogoColors } from "@truckbuck/ui/brand/logo-geometry";
import { themes } from "@truckbuck/ui/tokens";

/**
 * Colours for brand assets rendered outside CSS (SVG files, PNG icons, OG
 * images), read from the design tokens so nothing here is a raw value.
 */
export const brandColors = {
  onLight: {
    accent: themes.light["logo-accent"],
    ink: themes.light["logo-ink"],
    tile: themes.light["logo-tile"],
  },
  /** Reversed lockup for dark or photographic backgrounds. */
  onDark: {
    accent: themes.dark["logo-accent"],
    ink: themes.dark["logo-ink"],
    tile: themes.dark["logo-tile"],
  },
} satisfies Record<string, LogoColors>;

export const brandTheme = {
  /** Browser UI tint (address bar on Android). */
  themeColor: themes.light["surface-brand"],
  background: themes.light.background,
  surfaceBrand: themes.light["surface-brand"],
  onBrand: themes.light["surface-brand-foreground"],
  accent: themes.light.accent,
  onAccent: themes.light["accent-foreground"],
  muted: themes.light["primary-soft"],
} as const;
