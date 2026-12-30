# TRB-19: website layout, Kannada and Telugu

Jira: TRB-19. Branch: `TRB-19-website-responsive-kannada-telugu`, from `staging`. Last updated 29 December 2026.

## What this branch does

- **Kannada (`/kn`) and Telugu (`/te`)** next to English, Hindi and Tamil.
- **Five pages in all five languages:** home, shippers, transporters (`/find-load`), drivers and contact. Shippers and contact were English only before, so they gained Hindi and Tamil too.
- Menus, buttons, form labels, form errors, truck names, city names, the cookie notice and the tracking page are translated as well.
- **Language menu in the header on every screen size.** The choice is kept in a cookie and used on every translated page.
- **Shorter phone menu** with a Contact link. Online booking and container trucks moved out of it; they are still in the footer.
- **Contact and WhatsApp buttons** on the shipper, transporter and driver pages. WhatsApp shows once `NEXT_PUBLIC_WHATSAPP_NUMBER` is set.
- Kannada and Telugu fonts download only on pages in that language.
- A visitor who had picked Hindi or Tamil and opened `/shippers` used to get a missing page. Fixed.
- No database change. `leads.locale` accepts any language.

## Against the ticket's acceptance list

| Item                                       | State                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------ |
| No sideways scroll, 320 to 1440 px         | Tested on the five pages in five languages (`e2e/languages.spec.ts`)           |
| Language switcher on every page            | Done                                                                           |
| All visible text in the chosen language    | Done on the five pages. **The other pages are still English only** (see below) |
| Chrome and Edge                            | Tested                                                                         |
| Firefox, Safari, real Android and iPhone   | **Not tested**                                                                 |
| Translations approved by the business team | **Open.** Kannada and Telugu are drafts, hidden in production until signed off |
| QA sign-off and product owner approval     | **Open**                                                                       |

## Still English only

Pricing, freight calculator, trucks, container trucks, online booking, city and route pages, how it works, safety, about, help, blog, privacy, terms, refund policy, grievance and account deletion. Links to them from a translated page open the English page.

The legal pages need a translation approved by the lawyer, not a draft. The home page's "trip papers" section and live counters show in English only.

## How to approve a language

1. Open the staging site, choose the language and read the five pages. Submit each form once.
2. Send corrections, or edit `apps/marketing/src/content/kn.ts`, `te.ts` and `catalog-names.ts`.
3. Set `reviewed: true` and the reviewer's name in `translationReview` (`apps/marketing/src/i18n/locales.ts`). The language then appears in production, the sitemap and search results.

WhatsApp messages sent after a form use approved templates in English, Hindi and Tamil. Kannada and Telugu visitors get the English one until templates are approved by Meta.
