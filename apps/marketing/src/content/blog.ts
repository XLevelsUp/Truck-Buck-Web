/**
 * Blog articles, written from the approved briefs in docs/blog-briefs.md.
 *
 * Nothing is published yet: the client approves each brief, then the article,
 * before its status becomes "published" (see the rules in the briefs doc:
 * every fact cites a primary source checked on the day of writing). Until an
 * article is published, /blog is not linked, listed in the sitemap or served.
 */

export interface BlogSource {
  label: string;
  url: string;
  /** YYYY-MM-DD the writer last checked it. */
  checkedOn: string;
}

export interface BlogPost {
  slug: string;
  title: string;
  /** Meta description and card summary, under 160 characters. */
  description: string;
  status: "draft" | "published";
  /** YYYY-MM-DD. */
  publishedOn: string;
  updatedOn: string;
  author: { name: string; role: string };
  reviewer: { name: string; role: string; reviewedOn: string } | null;
  sections: readonly { heading: string; paragraphs: readonly string[] }[];
  faqs: readonly { question: string; answer: string }[];
  sources: readonly BlogSource[];
  /** Internal links shown under the article. */
  related: readonly { label: string; href: `/${string}` }[];
}

export const blogPosts: readonly BlogPost[] = [];

/** Articles visitors may see, newest first. */
export function publishedPosts(): readonly BlogPost[] {
  return blogPosts
    .filter((post) => post.status === "published")
    .sort((a, b) => b.publishedOn.localeCompare(a.publishedOn));
}

export function hasPublishedPosts(): boolean {
  return publishedPosts().length > 0;
}

export function findPublishedPost(slug: string): BlogPost | undefined {
  return publishedPosts().find((post) => post.slug === slug);
}
