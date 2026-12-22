import { getContent } from "@/content";
import { ogSize, pageOgImage } from "@/lib/og";

const c = getContent();

export const alt = `${c.blog.meta.title} | ${c.site.name}`;
export const size = ogSize;
export const contentType = "image/png";

/** Share image for /blog. */
export default function OpenGraphImage() {
  return pageOgImage({ title: c.blog.meta.title, eyebrow: c.site.name });
}
