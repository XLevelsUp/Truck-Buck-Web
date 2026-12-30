# Day mode and brand guidelines v1.1: plan

Status: **approved 29 Dec 2026; step 1 built, waiting for the client to approve the screenshots** · Written: 2026-12-29 ·
Source: client's "Truck Buck Brand Identity Guidelines", v1.1, December 2026

## What the client asked for

"The web in day mode", following the attached guidelines.

## What we found

1. **The light theme already exists.** The site turns dark only when the visitor's phone or computer
   is set to dark. The fix for day mode alone is small: stop following the device.
2. **The current colours are not the brand's.** The apps use blue (`#1F3A8A`) and amber (`#F59E0B`).
   The guidelines have no blue in the brand palette. Day mode without a recolour would still be off brand.
3. **All colours come from one file** (`packages/ui/src/tokens/tokens.ts`), shared by the website,
   customer portal and staff console. Most of the recolour is done there, for all three at once.
4. **The logo already uses the brand orange** (`#FC8603`), so it stays as it is.

## Scope

| App                             | Day mode                                  | Brand colours and fonts |
| ------------------------------- | ----------------------------------------- | ----------------------- |
| Website (`apps/marketing`)      | Always light                              | Yes                     |
| Customer portal (`apps/portal`) | Always light                              | Yes                     |
| Staff console (`apps/admin`)    | Always light; the theme switch is removed | Yes                     |

Not included: page layouts, page wording, new photos, PDFs (already neutral black and grey), the
database, and the mobile app (the app team gets the final colour list).

## Decided on 29 December

- **Day mode only.** No dark theme anywhere, including the staff console.
- **The name is "Truck Buck"**, two words, on every screen. Web addresses, email addresses and code
  names keep `truckbuck`.
- Not changed yet: customer messages and PDFs. Their wording is in the database and Edge Functions, so
  it needs a migration and a deploy to staging.

## Approaches considered

| Approach                          | Result                                                                         |
| --------------------------------- | ------------------------------------------------------------------------------ |
| A. Only stop following the device | Smallest change, but the site stays blue and amber                             |
| **B. Day mode plus brand tokens** | **Recommended.** On brand everywhere, few screen edits, layouts stay as tested |
| C. Full visual redesign           | Most freedom, but the guidelines say final mockups are not yet approved        |

## Colours

### The four brand colours

| Brand colour               | Where it goes                                                                      |
| -------------------------- | ---------------------------------------------------------------------------------- |
| Princeton Orange `#FC8603` | The one main action on a screen (Get price, Apply), current step, small highlights |
| Jet Black `#292F36`        | Text, headings, links, other filled buttons, selected states, dark bands           |
| Platinum `#F5F6F7`         | Alternate sections, quiet cards, table headings                                    |
| Pale Slate `#AEB5BC`       | Decorative borders, dividers, disabled states                                      |

The page and main cards are white, with a white header. Jet Black bands are used only for the closing
call to action and help panels, where the blue bands are today. The guide's suggested 45% Jet Black
balance does not fit a day mode site; the guide calls it flexible, "not a fixed rule for every screen".

### Where the exact colours can't be used for text

The guide requires WCAG 2.2 AA: 4.5:1 for text, 3:1 for control edges and icons. Measured on white:

| Pair                                | Ratio | Result                                             |
| ----------------------------------- | ----- | -------------------------------------------------- |
| Jet Black on white                  | 13.51 | Pass                                               |
| Jet Black on orange                 | 5.50  | Pass: used for all orange buttons                  |
| White on orange, or orange on white | 2.46  | Fail: never used for text                          |
| Pale Slate on white                 | 2.07  | Fail: decoration only                              |
| Success green on white              | 3.24  | Icons only, not text                               |
| Information blue on white           | 3.82  | Icons only, not text                               |
| Error red on white                  | 4.22  | Icons only, not text                               |
| Warning amber on white              | 1.83  | Fail: background only, with Jet Black on it (7.38) |

So a few darker shades are needed. The guide allows these if they are "documented as design tokens
before implementation". Proposed:

| Token                              | Value               | On white | On Platinum |
| ---------------------------------- | ------------------- | -------- | ----------- |
| Secondary text                     | `#5B646D`           | 6.02     | 5.56        |
| Input borders                      | `#7D868F`           | 3.70     | 3.42        |
| Edge of orange buttons             | `#C76A02`           | 3.82     | 3.53        |
| Success text and fills             | `#0F7A4F`           | 5.36     | 4.95        |
| Warning text                       | `#8A5A00`           | 5.93     | 5.48        |
| Error text and delete buttons      | `#C53434`           | 5.36     | 4.96        |
| Information text and fills         | `#2268B0`           | 5.71     | 5.28        |
| Orange tint (selected, icon tiles) | `#FFF3E5`, Jet text | n/a      | n/a         |

- Jet Black text on the orange tint is 12.36:1.
- The keyboard focus ring becomes Jet Black, because orange is too faint on white.
- The pale status backgrounds, hover and pressed shades are set in phase 1 and checked the same way.
- The existing contrast test stays the gate: the build fails if a text pair drops below the limit.

## Fonts

- **Barlow** (free) replaces Geist for body text, labels, forms and figures, in all three apps.
- **Helvetica Neue** is for headings. It is a paid font and we have no web licence or files. Until the
  client supplies them, headings use the visitor's own Helvetica Neue if present (mostly Apple
  devices), then Helvetica, Arial, and the device default. We won't copy or download the font.
- Headings use Bold or Medium. The extra-bold weight (25 places) goes.
- Hindi, Tamil, Kannada and Telugu keep their Noto fonts; neither brand font covers those scripts.
- Barlow needs up to four weights. We measure the download, and the ₹ sign, before settling the list.

## Phases

### 1. Tokens and day mode

- `tokens.ts`: brand palette and one set of values. Regenerate `tokens.css`; extend `contrastPairs`.
- `css.ts`: remove the "follow the device" rule, and declare the page light so browsers don't darken it.
- Console: remove the theme switch and `theme.ts`.
- Tests: replace the website's dark checks with "stays light when the device is dark".
- **Checkpoint:** before and after screenshots of the home page, one form, one portal screen and one
  console screen for the client to approve, before the remaining phases.

### 2. Fonts

- Load Barlow in all three apps, add the heading font stack, and check headings in all five languages
  from 320 to 1440 px, as the text width will change.

### 3. Screens that need a look by hand

- Links: Jet Black links must be underlined. 10 link styles on the website have no underline today.
- Text and icons on dark bands, the phone mockup, coverage map, rate chart and truck pictures
  (currently blue trucks).
- Fixed colours outside the tokens: browser bar colour in the console and portal, portal app manifest
  and offline page. Share-preview images and the static map follow the tokens; check them by eye.

### 4. Checks and documents

- Full website, portal and unit tests, accessibility checks, page-size budget, format and lint.
- Update `design-system.md` (colours, dark mode, fonts, logo note), `illustration-brief.md` and the
  styleguide page. Give the app team the colour list so the mobile app matches.

## Needed from the client

None of these block phase 1.

1. **Helvetica Neue web licence and font files**, or a yes to the fallback fonts above.
2. **Approval of the darker shades** in the table above. The guide asks for a brand owner: who is it?
3. **Tagline:** "Powering the Way Forward" is marked proposed, so we won't publish it yet.
4. ~~Name~~: settled, "Truck Buck".
5. **Wording:** the guide prefers words such as "seamless" and "ecosystem"; our approved
   `voice-and-tone.md` avoids them. Page wording stays as it is until this is settled.

## Branch

TRB-19 changed the same header, menu and button files and is not merged. This work should start from
the TRB-19 branch, on its own branch, and ideally with its own Jira ticket.
