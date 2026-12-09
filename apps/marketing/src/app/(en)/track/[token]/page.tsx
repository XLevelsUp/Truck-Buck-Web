import { Suspense } from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";

import { IST_TIME_ZONE } from "@truckbuck/utils";

import { getContent } from "@/content";
import { htmlLang, type Locale, locales } from "@/i18n/locales";
import { isLocalePublished } from "@/i18n/publishing";
import { whatsappUrl } from "@/lib/whatsapp";
import { allowRequest, clientIp } from "@/server/abuse";
import { currentStep, getTracking, TRACKING_STEPS, type TrackingView } from "@/server/tracking";

const { tracking: en } = getContent();

/**
 * Every token is a private, per-request page: nothing to prerender. Without
 * this, the build tries a static shell for `/track/[token]` and the shared
 * header's `usePathname()` blocks it (the other `[slug]` routes avoid that
 * with `generateStaticParams`, which can't list tokens).
 */
export const instant = false;

/** Private to whoever holds the link: never indexed, never cached, no referrer leaks the token. */
export const metadata: Metadata = {
  title: en.metaTitle,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * Shipper tracking page (`/track/<token>`), opened from the link the ops
 * console sends. The token is checked by a secret-gated database function
 * that returns only the ref, route cities, state, last known place, ETA,
 * vehicle and the driver's first name. The page language follows `?lang=`,
 * then the shipper's language, falling back to English while a translation
 * is unreviewed.
 */
export default function TrackPage({ params, searchParams }: PageProps<"/track/[token]">) {
  return (
    <div className="mx-auto grid w-full max-w-2xl gap-6 page-gutter py-10 md:py-16">
      <Suspense fallback={<p className="text-muted-foreground">{en.loading}</p>}>
        <Tracking params={params} searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

function pickLocale(...candidates: (string | null | undefined)[]): Locale {
  for (const c of candidates) {
    if (c && (locales as readonly string[]).includes(c) && isLocalePublished(c as Locale)) {
      return c as Locale;
    }
  }
  return "en";
}

async function Tracking({
  params,
  searchParams,
}: Pick<PageProps<"/track/[token]">, "params" | "searchParams">) {
  const [{ token }, query, requestHeaders] = await Promise.all([params, searchParams, headers()]);
  const lang = typeof query.lang === "string" ? query.lang : null;

  if (!(await allowRequest("track", clientIp(requestHeaders)))) {
    const t = getContent(pickLocale(lang)).tracking;
    return <Message title={t.busyTitle} body={t.busyBody} contact={t.contact} />;
  }
  const result = await getTracking(token);
  const locale = pickLocale(lang, result.kind === "ok" ? result.view.lang : null);
  const t = getContent(locale).tracking;
  if (result.kind === "expired") {
    return <Message title={t.expiredTitle} body={t.expiredBody} contact={t.contact} />;
  }
  if (result.kind === "not_found") {
    return <Message title={t.notFoundTitle} body={t.notFoundBody} contact={t.contact} />;
  }
  if (result.kind === "unavailable") {
    return <Message title={t.unavailableTitle} body={t.unavailableBody} contact={t.contact} />;
  }
  return <TripView view={result.view} locale={locale} />;
}

function Message({ title, body, contact }: { title: string; body: string; contact: string }) {
  const help = whatsappUrl("Tracking link");
  return (
    <section className="grid gap-3">
      <h1 className="text-3xl font-bold">{title}</h1>
      <p className="text-muted-foreground">{body}</p>
      {help ? (
        <a href={help} className="text-link underline">
          {contact}
        </a>
      ) : null}
    </section>
  );
}

function TripView({ view, locale }: { view: TrackingView; locale: Locale }) {
  const t = getContent(locale).tracking;
  const when = new Intl.DateTimeFormat(htmlLang[locale], {
    timeZone: IST_TIME_ZONE,
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
  const fmt = (iso: string | null) => (iso ? `${when.format(new Date(iso))} IST` : t.notYet);
  const step = currentStep(view.status);
  const stepTimes: Partial<Record<(typeof TRACKING_STEPS)[number], string | null>> = {
    reached_pickup: view.reached_pickup_at,
    loaded: view.loaded_at,
    reached_drop: view.reached_drop_at,
    unloaded: view.unloaded_at,
  };
  const help = whatsappUrl(`${t.booking} ${view.ref}`);
  return (
    <article lang={htmlLang[locale]} className="grid gap-6">
      <header className="grid gap-1">
        <p className="text-sm text-muted-foreground">
          {t.booking} <span className="font-mono">{view.ref}</span>
        </p>
        <h1 className="text-3xl font-bold">{t.title}</h1>
        <p className="text-lg">
          {view.from_city ?? "?"} → {view.to_city ?? "?"}
        </p>
      </header>

      {view.delayed ? (
        <p role="status" className="rounded-lg border border-warning bg-warning-soft p-3">
          {t.delayed}
        </p>
      ) : null}

      <ol aria-label={t.route} className="grid gap-2">
        {TRACKING_STEPS.map((key, i) => {
          const done = i < step;
          const current = i === step;
          const at = stepTimes[key];
          return (
            <li
              key={key}
              aria-current={current ? "step" : undefined}
              className="grid grid-cols-[1.75rem_1fr] items-start gap-3"
            >
              <span
                aria-hidden="true"
                className={
                  done || current
                    ? "mt-0.5 grid size-6 place-items-center rounded-full bg-primary text-xs text-primary-foreground"
                    : "mt-0.5 grid size-6 place-items-center rounded-full border text-xs text-muted-foreground"
                }
              >
                {i + 1}
              </span>
              <span className={current ? "font-semibold" : done ? "" : "text-muted-foreground"}>
                {t.steps[key]}
                {at && (done || current) ? (
                  <span className="block text-sm text-muted-foreground">{fmt(at)}</span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>

      <dl className="sm:grid-cols-[auto_1fr] grid gap-x-6 gap-y-2 rounded-xl border bg-surface p-4">
        <dt className="font-semibold">{t.lastSeen}</dt>
        <dd>{view.last_location_text ?? t.notYet}</dd>
        <dt className="font-semibold">{t.lastUpdate}</dt>
        <dd>{fmt(view.last_update_at)}</dd>
        <dt className="font-semibold">{t.eta}</dt>
        <dd>{fmt(view.eta)}</dd>
        <dt className="font-semibold">{t.pickup}</dt>
        <dd>{fmt(view.pickup_window_start)}</dd>
        <dt className="font-semibold">{t.vehicle}</dt>
        <dd className="font-mono">{view.vehicle_number ?? "—"}</dd>
        <dt className="font-semibold">{t.driver}</dt>
        <dd>{view.driver_first_name ?? "—"}</dd>
      </dl>

      <footer className="grid gap-2 text-sm text-muted-foreground">
        <p>
          {t.linkExpires} {fmt(view.expires_at)}
        </p>
        {help ? (
          <a href={help} className="text-link underline">
            {t.contact}
          </a>
        ) : null}
      </footer>
    </article>
  );
}
