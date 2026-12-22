import Link from "next/link";

import { Button } from "@truckbuck/ui/button";
import { Logo } from "@truckbuck/ui/logo";

import { getContent } from "@/content";
import { env } from "@/env";
import { isLocalizedPath, type Locale, localizedHref } from "@/i18n/locales";
import { audienceTabs, getPriceHrefFor, menuNav, primaryNav, routes } from "@/lib/routes";
import { whatsappChoice } from "@/lib/whatsapp";

import { AudienceTabs } from "./audience-tabs";
import { LanguageSwitcher } from "./language-switcher";
import { MobileNav } from "./mobile-nav";

/**
 * Header in FR8's shape: logo, Book Truck / Find Load tabs (md+), a few page
 * links (xl+), language, Log in (once the portal exists), Get a price, and a
 * drawer with every page below xl.
 */
export function SiteHeader({
  locale = "en",
  availableLocales = ["en"],
}: {
  locale?: Locale;
  availableLocales?: Locale[];
}) {
  const content = getContent(locale);
  // Translated pages link to their own locale's version where one exists.
  const href = (path: string) => (isLocalizedPath(path) ? localizedHref(locale, path) : path);
  const tabs = audienceTabs.map((tab) => ({
    key: tab.key,
    href: href(tab.href),
    label: content.nav[tab.key],
  }));
  const links = primaryNav.map((item) => ({ href: href(item.href), label: content.nav[item.key] }));
  const menu = menuNav.map((item) => ({ href: href(item.href), label: content.nav[item.key] }));
  return (
    <header className="sticky top-0 z-sticky border-b bg-surface">
      <div className="mx-auto flex h-14 max-w-(--container-content) items-center justify-between gap-4 page-gutter md:h-16">
        <div className="flex items-center gap-4 xl:gap-6">
          <Link
            href={localizedHref(locale, routes.home.path)}
            className="-m-1 rounded-md p-1 focus-ring"
            aria-label={content.site.name}
          >
            <Logo title="" className="h-11 md:h-13" />
          </Link>
          <AudienceTabs tabs={tabs} label={content.nav.audience} className="hidden md:block" />
        </div>

        <nav aria-label={content.nav.primary} className="hidden xl:block">
          <ul className="flex items-center gap-1">
            {links.map((link) => (
              <li key={link.href + link.label}>
                <Link
                  href={link.href}
                  className="rounded-md px-3 py-2 font-medium whitespace-nowrap text-foreground focus-ring hover:bg-surface-muted"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex items-center gap-2">
          <LanguageSwitcher
            current={locale}
            available={availableLocales}
            label={content.common.languageLabel}
            compact
            className="hidden md:block"
          />
          {env.NEXT_PUBLIC_PORTAL_URL ? (
            <Button asChild variant="ghost" size="sm" className="hidden md:inline-flex">
              <a href={env.NEXT_PUBLIC_PORTAL_URL}>{content.nav.login}</a>
            </Button>
          ) : null}
          <Button asChild variant="cta" size="sm" className="hidden xs:inline-flex">
            <Link href={getPriceHrefFor(locale)}>
              <span className="md:hidden">{content.cta.getPriceShort}</span>
              <span className="hidden md:inline">{content.cta.getPrice}</span>
            </Link>
          </Button>
          <MobileNav
            links={menu}
            labels={{
              open: content.nav.openMenu,
              close: content.nav.closeMenu,
              title: content.nav.menuTitle,
              description: content.nav.menuDescription,
              getPrice: content.cta.getPrice,
              login: content.nav.login,
            }}
            getPriceHref={getPriceHrefFor(locale)}
            loginHref={env.NEXT_PUBLIC_PORTAL_URL ?? null}
            whatsapp={whatsappChoice(content, content.cta.chatOnWhatsapp)}
            language={{
              current: locale,
              available: availableLocales,
              label: content.common.languageLabel,
            }}
          />
        </div>
      </div>
    </header>
  );
}
