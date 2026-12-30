import Link from "next/link";

import { Button } from "@truckbuck/ui/button";
import { Logo } from "@truckbuck/ui/logo";

import { getContent } from "@/content";
import { env } from "@/env";
import { type Locale, localizedHref, localizedOrEnglish } from "@/i18n/locales";
import { audienceTabs, getPriceHrefFor, menuNav, primaryNav, routes } from "@/lib/routes";
import { whatsappChoice } from "@/lib/whatsapp";

import { AudienceTabs } from "./audience-tabs";
import { LanguageSwitcher } from "./language-switcher";
import { MobileNav } from "./mobile-nav";

/**
 * Header in FR8's shape: logo, Book Truck / Find Load tabs (md+), a few page
 * links (xl+), language on every screen size, Log in (once the portal exists),
 * Get a price (md+; phones have it in the bottom bar), and a drawer below xl.
 */
export function SiteHeader({
  locale = "en",
  availableLocales = ["en"],
}: {
  locale?: Locale;
  availableLocales?: Locale[];
}) {
  const content = getContent(locale);
  const href = (path: `/${string}`) => localizedOrEnglish(locale, path);
  const tabs = audienceTabs.map((tab) => ({
    key: tab.key,
    href: href(tab.href),
    label: content.nav[tab.key],
  }));
  const links = primaryNav.map((item) => ({ href: href(item.href), label: content.nav[item.key] }));
  const menu = menuNav.map((item) => ({ href: href(item.href), label: content.nav[item.key] }));
  return (
    <header className="sticky top-0 z-sticky border-b bg-surface">
      <div className="mx-auto flex h-14 max-w-(--container-content) items-center justify-between gap-4 page-gutter md:h-16 xl:gap-2">
        <div className="flex items-center gap-4">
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
          <ul className="flex items-center">
            {links.map((link) => (
              <li key={link.href + link.label}>
                <Link
                  href={link.href}
                  className="rounded-md px-2 py-2 font-medium whitespace-nowrap text-foreground focus-ring hover:bg-surface-muted"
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
          />
          {env.NEXT_PUBLIC_PORTAL_URL ? (
            <Button asChild variant="ghost" size="sm" className="hidden xl:inline-flex">
              <a href={env.NEXT_PUBLIC_PORTAL_URL}>{content.nav.login}</a>
            </Button>
          ) : null}
          <Button asChild variant="primary" size="sm" className="hidden md:inline-flex">
            <Link href={getPriceHrefFor(locale)}>{content.cta.getPrice}</Link>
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
