import { getContent } from "@/content";
import { ogSize, pageOgImage } from "@/lib/og";

const c = getContent();

export const alt = `${c.freightCalculator.meta.title} | ${c.site.name}`;
export const size = ogSize;
export const contentType = "image/png";

/** Share image for /freight-calculator: the brand template with this page's title. */
export default function OpenGraphImage() {
  return pageOgImage({
    title: c.freightCalculator.meta.title,
    eyebrow: c.freightCalculator.hero.eyebrow,
    truck: "lcv",
  });
}
