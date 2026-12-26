import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { formatDateIST } from "@truckbuck/utils";

import { Breadcrumbs } from "@/components/breadcrumbs";
import { JsonLd, PageFaq } from "@/components/page/page-blocks";
import { getContent } from "@/content";
import { findPublishedPost, publishedPosts } from "@/content/blog";
import { fill } from "@/lib/format";
import { absoluteUrl } from "@/lib/jsonld";
import { blogPath } from "@/lib/routes";
import { pageMetadata } from "@/lib/seo";

const b = getContent().blog;

/**
 * With Cache Components a dynamic route must prerender at least one param:
 * until an article is published, one reserved slug is built, and it 404s.
 */
const RESERVED_SLUG = "no-articles-yet";

export function generateStaticParams() {
  const posts = publishedPosts();
  return posts.length > 0 ? posts.map((post) => ({ slug: post.slug })) : [{ slug: RESERVED_SLUG }];
}

export async function generateMetadata({ params }: PageProps<"/blog/[slug]">): Promise<Metadata> {
  const post = findPublishedPost((await params).slug);
  if (!post) return {};
  return pageMetadata({
    title: post.title,
    description: post.description,
    path: `${blogPath}/${post.slug}`,
  });
}

/** /blog/<slug>: one approved article with its sources, FAQ and Article structured data. */
export default async function BlogPostPage({ params }: PageProps<"/blog/[slug]">) {
  const post = findPublishedPost((await params).slug);
  if (!post) notFound();
  const path = `${blogPath}/${post.slug}`;
  return (
    <>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "Article",
          headline: post.title,
          description: post.description,
          datePublished: post.publishedOn,
          dateModified: post.updatedOn,
          author: { "@type": "Person", name: post.author.name, jobTitle: post.author.role },
          mainEntityOfPage: absoluteUrl(path),
        }}
      />
      <article className="mx-auto grid max-w-(--container-prose) gap-6 page-gutter py-10 md:py-16">
        <Breadcrumbs
          trail={[
            { name: b.breadcrumb, path: blogPath },
            { name: post.title, path },
          ]}
        />
        <header className="grid gap-3">
          <h1 id="page-title" className="text-4xl font-extrabold text-balance">
            {post.title}
          </h1>
          <p className="text-lg text-muted-foreground">{post.description}</p>
          <p className="text-sm text-muted-foreground">
            {fill(b.by, post.author)} ·{" "}
            <time dateTime={post.publishedOn}>
              {fill(b.published, { date: formatDateIST(post.publishedOn) })}
            </time>
            {post.updatedOn !== post.publishedOn ? (
              <>
                {" "}
                ·{" "}
                <time dateTime={post.updatedOn}>
                  {fill(b.updated, { date: formatDateIST(post.updatedOn) })}
                </time>
              </>
            ) : null}
          </p>
          {post.reviewer ? (
            <p className="text-sm text-muted-foreground">
              {fill(b.reviewedBy, {
                name: post.reviewer.name,
                role: post.reviewer.role,
                date: formatDateIST(post.reviewer.reviewedOn),
              })}
            </p>
          ) : null}
        </header>
        {post.sections.map((section) => (
          <section key={section.heading} className="grid gap-3">
            <h2 className="text-2xl font-bold">{section.heading}</h2>
            {section.paragraphs.map((paragraph) => (
              <p key={paragraph.slice(0, 40)} className="leading-7">
                {paragraph}
              </p>
            ))}
          </section>
        ))}
        <p className="rounded-xl bg-info-soft p-4 text-info-soft-foreground">{b.disclaimer}</p>
        {post.sources.length > 0 ? (
          <section aria-labelledby="sources-title" className="grid gap-2">
            <h2 id="sources-title" className="text-xl font-bold">
              {b.sourcesTitle}
            </h2>
            <ul className="grid list-disc gap-1 pl-6">
              {post.sources.map((source) => (
                <li key={source.url}>
                  <a
                    href={source.url}
                    target="_blank"
                    rel="noopener"
                    className="rounded-sm text-link underline underline-offset-4 focus-ring"
                  >
                    {source.label}
                  </a>{" "}
                  <span className="text-sm text-muted-foreground">
                    ({fill(b.checked, { date: formatDateIST(source.checkedOn) })})
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {post.related.length > 0 ? (
          <section aria-labelledby="related-title" className="grid gap-2">
            <h2 id="related-title" className="text-xl font-bold">
              {b.relatedTitle}
            </h2>
            <ul className="flex flex-wrap gap-2">
              {post.related.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="inline-flex min-h-11 items-center rounded-full border bg-surface px-4 font-semibold focus-ring hover:bg-surface-muted"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </article>
      <PageFaq faqs={post.faqs} title={getContent().common.faqTitle} />
    </>
  );
}
