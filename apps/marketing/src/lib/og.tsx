import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { ImageResponse } from "next/og";

import { logoLayouts, logoSvg } from "@truckbuck/ui/brand/logo-geometry";

import { env } from "@/env";
import { brandColors, brandTheme } from "@/lib/brand";
import type { TruckKind } from "@/lib/truck-kinds";

export const ogSize = { width: 1200, height: 630 };

/** PNG, because the share-image renderer can't read WebP. Cached, as Next requires for file reads. */
async function truckPng(kind: TruckKind): Promise<string> {
  "use cache";
  return readFile(join(process.cwd(), "src/assets/trucks/share", `${kind}.png`), "base64");
}

export interface OgImageOptions {
  /** Main line, ≤ 60 characters (it wraps to two lines at most). */
  title: string;
  /** Small line above the title, e.g. "For transporters". */
  eyebrow?: string;
  /** Domain or short URL shown bottom-left. */
  footer: string;
  /** Truck drawn on the right; omit for a text-only card. */
  truck?: TruckKind;
}

/**
 * The branded share-image template (WhatsApp, LinkedIn, X previews). Every
 * route's `opengraph-image.tsx` calls this with its own title, so previews
 * stay consistent: Jet Black field, reversed logo, white headline, orange lane dashes, and
 * optionally the page's truck picture on a light panel.
 *
 * Latin text only: the bundled OG font has no Indian-script glyphs, so
 * translated pages use the English card until those fonts are added.
 */
export async function ogImage({
  title,
  eyebrow,
  footer,
  truck,
}: OgImageOptions): Promise<ImageResponse> {
  const picture = truck ? await truckPng(truck) : null;
  const logo = `data:image/svg+xml;utf8,${encodeURIComponent(logoSvg("stacked", brandColors.onDark))}`;
  const logoHeight = 120;
  const logoWidth = Math.round(
    (logoHeight * logoLayouts.stacked.width) / logoLayouts.stacked.height,
  );
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        background: brandTheme.surfaceBrand,
        color: brandTheme.onBrand,
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 72,
          flex: 1,
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- Satori renders plain <img>. */}
        <img src={logo} width={logoWidth} height={logoHeight} alt="" />
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          {eyebrow ? (
            <div style={{ fontSize: 34, color: brandTheme.accent, fontWeight: 600 }}>{eyebrow}</div>
          ) : null}
          <div
            style={{
              fontSize: truck ? 64 : 76,
              fontWeight: 700,
              lineHeight: 1.08,
              letterSpacing: -2,
            }}
          >
            {title}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ fontSize: 30, opacity: 0.9 }}>{footer}</div>
          <div style={{ display: "flex", gap: 18 }}>
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                style={{ width: 72, height: 12, borderRadius: 2, background: brandTheme.accent }}
              />
            ))}
          </div>
        </div>
      </div>
      {picture ? (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            width: 460,
            margin: "72px 72px 72px 0",
            borderRadius: 32,
            background: brandTheme.muted,
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- Satori renders plain <img>. */}
          <img src={`data:image/png;base64,${picture}`} width={440} height={330} alt="" />
        </div>
      ) : null}
    </div>,
    ogSize,
  );
}

/** A page's share image: its title, an eyebrow and an optional truck, with the site host as footer. */
export function pageOgImage(options: Omit<OgImageOptions, "footer">): Promise<ImageResponse> {
  return ogImage({ ...options, footer: new URL(env.NEXT_PUBLIC_SITE_URL).host });
}
