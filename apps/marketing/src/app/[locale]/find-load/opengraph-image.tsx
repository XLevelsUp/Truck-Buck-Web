import { getContent } from "@/content";
import { ogSize, pageOgImage } from "@/lib/og";

const c = getContent();

export const alt = c.site.tagline;
export const size = ogSize;
export const contentType = "image/png";

/** Share image for the translated /find-load pages (English card: see src/lib/og.tsx). */
export default function OpenGraphImage() {
  return pageOgImage({ title: c.site.tagline, eyebrow: c.site.name, truck: "open-10-tyre" });
}
