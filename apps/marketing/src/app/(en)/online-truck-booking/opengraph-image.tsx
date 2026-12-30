import { getContent } from "@/content";
import { ogSize, pageOgImage } from "@/lib/og";

const c = getContent();

export const alt = `${c.onlineBooking.meta.title} | ${c.site.name}`;
export const size = ogSize;
export const contentType = "image/png";

/** Share image for /online-truck-booking: the brand template with this page's title. */
export default function OpenGraphImage() {
  return pageOgImage({
    title: c.onlineBooking.meta.title,
    eyebrow: c.onlineBooking.hero.eyebrow,
    truck: "mcv-20ft",
  });
}
