import {
  Barlow,
  Noto_Sans_Devanagari,
  Noto_Sans_Kannada,
  Noto_Sans_Tamil,
  Noto_Sans_Telugu,
} from "next/font/google";

/*
 * Fonts shared by both root layouts ((en) and [locale]). Barlow, the brand's
 * text font, also sets headings until Helvetica Neue is supplied. It is preloaded
 * on every page. The Noto faces are not preloaded: each @font-face carries a
 * unicode-range, so a browser only downloads the one its page's language uses.
 */
const barlow = Barlow({
  variable: "--font-barlow",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const notoDevanagari = Noto_Sans_Devanagari({
  variable: "--font-noto-devanagari",
  subsets: ["devanagari"],
  display: "swap",
  preload: false,
});

const notoTamil = Noto_Sans_Tamil({
  variable: "--font-noto-tamil",
  subsets: ["tamil"],
  display: "swap",
  preload: false,
});

const notoKannada = Noto_Sans_Kannada({
  variable: "--font-noto-kannada",
  subsets: ["kannada"],
  display: "swap",
  preload: false,
});

const notoTelugu = Noto_Sans_Telugu({
  variable: "--font-noto-telugu",
  subsets: ["telugu"],
  display: "swap",
  preload: false,
});

export const fontVariables = [barlow, notoDevanagari, notoTamil, notoKannada, notoTelugu]
  .map((font) => font.variable)
  .join(" ");
