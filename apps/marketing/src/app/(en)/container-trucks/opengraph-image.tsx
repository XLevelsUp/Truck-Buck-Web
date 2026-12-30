import { getContent } from "@/content";
import { ogSize, pageOgImage } from "@/lib/og";

const c = getContent();

export const alt = `${c.containerTrucks.meta.title} | ${c.site.name}`;
export const size = ogSize;
export const contentType = "image/png";

/** Share image for /container-trucks: the brand template with this page's title. */
export default function OpenGraphImage() {
  return pageOgImage({
    title: c.containerTrucks.meta.title,
    eyebrow: c.containerTrucks.hero.eyebrow,
    truck: "container-32ft",
  });
}
