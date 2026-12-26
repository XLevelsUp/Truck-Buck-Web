import { getContent } from "@/content";
import { ogSize, pageOgImage } from "@/lib/og";

const c = getContent();

export const alt = `${c.accountDeletion.title} | ${c.site.name}`;
export const size = ogSize;
export const contentType = "image/png";

/** Share image for /account-deletion. */
export default function OpenGraphImage() {
  return pageOgImage({ title: c.accountDeletion.title, eyebrow: c.site.name });
}
