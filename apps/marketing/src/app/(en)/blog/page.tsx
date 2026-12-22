import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { formatDateIST } from "@truckbuck/utils";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { getContent } from "@/content";
import { publishedPosts } from "@/content/blog";
import { fill } from "@/lib/format";
import { blogPath } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";

const content = getContent();
const b = content.blog;

export const metadata: Metadata = pageMetadata({
  title: b.meta.title,
  description: b.meta.description,
  path: blogPath,
});

/** /blog: approved articles, newest first. Not served until the first one is published. */
export default function BlogIndexPage() {
  const posts = publishedPosts();
  if (posts.length === 0) notFound();
  return (
    <div className="mx-auto grid max-w-(--container-content) gap-8 page-gutter py-10 md:py-16">
      <div className="grid gap-3">
        <Breadcrumbs trail={[{ name: b.breadcrumb, path: blogPath }]} />
        <h1 id="page-title" className="text-5xl font-extrabold">
          {b.title}
        </h1>
        <p className="max-w-prose text-lg text-muted-foreground">{b.lead}</p>
      </div>
      <ul className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {posts.map((post) => (
          <li key={post.slug} className="grid content-start gap-2 rounded-xl border bg-surface p-5">
            <p className="text-sm text-muted-foreground">
              {fill(b.published, { date: formatDateIST(post.publishedOn) })}
            </p>
            <h2 className="text-xl font-bold">
              <Link
                href={`${blogPath}/${post.slug}`}
                className="rounded-sm focus-ring hover:underline"
              >
                {post.title}
              </Link>
            </h2>
            <p className="text-muted-foreground">{post.description}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
