import { expect, type Page, test } from "@playwright/test";

import {
  htmlLang,
  LOCALE_COOKIE,
  localeNames,
  locales,
  localizedHref,
  localizedPaths,
  prefixedLocales,
} from "../src/i18n/locales";

/*
 * TRB-19: every translated page, in every language, on phones, tablets and
 * desktops: no sideways scroll, a language menu in the header, tap targets of
 * a usable size, and the visitor's choice kept from page to page.
 */

/** Small Android, common Android/iPhone sizes, tablet portrait/landscape, laptop, desktop. */
const WIDTHS = [320, 360, 390, 430, 768, 1024, 1280, 1440];
const PHONE = { width: 360, height: 740 };

/** Letters of each language's script. */
const SCRIPT = {
  hi: /[\u0900-\u097F]/,
  ta: /[\u0B80-\u0BFF]/,
  kn: /[\u0C80-\u0CFF]/,
  te: /[\u0C00-\u0C7F]/,
} as const;

const languageMenu = (page: Page) => page.locator("header details");

for (const locale of locales) {
  test(`${locale}: no sideways scroll and a visible language menu at every width`, async ({
    page,
  }) => {
    test.slow();
    for (const path of localizedPaths) {
      const url = localizedHref(locale, path);
      await page.goto(url);
      await expect(page.locator("html")).toHaveAttribute("lang", htmlLang[locale]);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect.soft(overflow, `${url} at ${width}px`).toBeLessThanOrEqual(0);
        const menu = languageMenu(page).locator("summary");
        await expect.soft(menu, `${url} at ${width}px`).toBeVisible();
        await expect.soft(menu).toContainText(localeNames[locale]);
        // Header rows must not wrap or clip.
        const clipped = await page.evaluate(() => {
          const row = document.querySelector("header > div")!;
          return row.scrollWidth - row.clientWidth;
        });
        expect.soft(clipped, `header of ${url} at ${width}px`).toBeLessThanOrEqual(0);
      }
    }
  });
}

for (const locale of prefixedLocales) {
  test(`${locale}: headings, buttons and form labels are translated`, async ({ page }) => {
    for (const path of localizedPaths) {
      const url = localizedHref(locale, path);
      await page.goto(url);
      const texts = await page
        .locator("h1, h2, main h3, main button, main label, main legend, nav a, footer a")
        .evaluateAll((nodes) =>
          nodes
            .filter((node) => (node as HTMLElement).checkVisibility())
            // Left out: the switcher (each language in its own script) and the
            // spam trap, which only bots see.
            .filter((node) => !node.closest("[hreflang], [aria-hidden=true]"))
            .map((node) => (node.textContent ?? "").trim())
            .filter((text) => !["WhatsApp", "Truck Buck", "GSTIN"].includes(text))
            .filter((text) => /\p{L}{3,}/u.test(text)),
        );
      const english = [...new Set(texts.filter((text) => !SCRIPT[locale].test(text)))];
      expect.soft(english, url).toEqual([]);
    }
  });
}

test("the header menu on a phone switches language and the choice is kept", async ({
  page,
  context,
}) => {
  await page.setViewportSize(PHONE);
  await page.goto("/shippers");
  await languageMenu(page).locator("summary").click();
  await languageMenu(page).getByRole("link", { name: "ಕನ್ನಡ" }).click();
  await expect(page).toHaveURL(/\/kn\/shippers$/);
  expect((await context.cookies()).find((c) => c.name === LOCALE_COOKIE)?.value).toBe("kn");
  for (const path of ["/contact", "/drivers", "/find-load", "/shippers"]) {
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`/kn${path}$`));
  }
  // A page that isn't translated still opens, in English.
  expect((await page.goto("/pricing"))?.status()).toBe(200);
});

test("contact: the form shows its errors in the page's language", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/te/contact");
  await page.getByRole("button", { name: "సందేశం పంపండి" }).click();
  await expect(page.getByText("మీ పేరు ఇవ్వండి.")).toBeVisible();
  await expect(page.getByText("ఇంకొంచెం చెప్పండి", { exact: false })).toBeVisible();
});

test("the phone menu leads to the contact form", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/kn");
  await page.getByRole("button", { name: "ಮೆನು ತೆರೆಯಿರಿ" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "ಸಂಪರ್ಕಿಸಿ" }).click();
  await expect(page).toHaveURL(/\/kn\/contact$/);
});

test("phone buttons are easy to tap", async ({ page }) => {
  await page.setViewportSize(PHONE);
  for (const path of localizedPaths) {
    await page.goto(localizedHref("kn", path));
    const small = await page
      .locator("header summary, header button, main a.inline-flex, main button")
      .evaluateAll((nodes) =>
        nodes
          .filter((node) => (node as HTMLElement).checkVisibility())
          .map((node) => ({
            text: (node.textContent ?? "").trim().slice(0, 40) || node.getAttribute("aria-label"),
            height: Math.round(node.getBoundingClientRect().height),
          }))
          .filter(({ height }) => height > 0 && height < 40),
      );
    expect.soft(small, path).toEqual([]);
  }
});
