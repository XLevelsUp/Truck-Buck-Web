# TruckBuck design system

Status: **Phase 2 deliverable** · Package: `@truckbuck/ui` (shared by marketing and admin) ·
Live reference: [`/styleguide`](http://localhost:3000/styleguide) · Last updated: 2026-12-29

**Direction: reliable infrastructure, consumer-simple.** As easy as booking a cab, as
trustworthy as a bank. Calm, confident, built for Indian roads and low-end Android phones.
Not generic SaaS: no purple gradients, no glassmorphism, no stock handshakes.

---

## 1. Where things live

| What                                       | File                                         | Notes                                                                         |
| ------------------------------------------ | -------------------------------------------- | ----------------------------------------------------------------------------- |
| Token source (only place with raw colours) | `packages/ui/src/tokens/tokens.ts`           | Palette, semantic roles, type, space, radius, shadow, motion, z, breakpoints. |
| Generated CSS                              | `packages/ui/src/styles/tokens.css`          | `pnpm --filter @truckbuck/ui tokens`. A test fails if it is stale.            |
| Tailwind preset + base                     | `packages/ui/src/styles/globals.css`         | Apps import it after `tailwindcss`. Keyframes, `focus-ring`, `page-gutter`.   |
| Components                                 | `packages/ui/src/components/*.tsx`           | Import one per path: `@truckbuck/ui/button`.                                  |
| Logo geometry                              | `packages/ui/src/brand/logo-geometry.ts`     | Feeds `<Logo>`, favicons, PWA icons, OG image and `/brand/*.svg`.             |
| Truck-class icons                          | `packages/ui/src/components/truck-icons.tsx` | 8 icons on lucide's grid.                                                     |
| Contrast tests                             | `packages/ui/src/tokens/tokens.test.ts`      | Every pair in `contrastPairs`.                                                |
| Styleguide                                 | `apps/marketing/src/app/styleguide/`         | `noindex`; e2e + axe at 360/1280, with the device set to light and dark.      |

**Rules enforced in CI** (`pnpm lint`):

- No raw colours outside the token folder: ESLint `no-restricted-syntax` for TS/TSX/JS
  (hex, `rgb()`, `hsl()`, `oklch()`…) and `pnpm lint:colors` for CSS.
- Tailwind's default palette, shadows, radii, text sizes and breakpoints are **reset**: `bg-blue-500`,
  `shadow-2xl` or `sm:` simply don't compile. Only TruckBuck tokens exist.

## 2. Colour

Follows the client's **brand guidelines v1.1** (December 2026). Components use **roles**, never
palette values. There is one theme, and it is always light.

### Palette

| Group          | Values                                                                                       |
| -------------- | -------------------------------------------------------------------------------------------- |
| Brand (exact)  | Princeton Orange `#FC8603` · Jet Black `#292F36` · Platinum `#F5F6F7` · Pale Slate `#AEB5BC` |
| Status (exact) | Success `#16A36A` · Warning `#F2B544` · Error `#DC4545` · Information `#3485D8`              |
| Shades (ours)  | Darker or lighter steps for text, input borders, hover and tints. Listed in `tokens.ts`      |

The shades exist because the exact values are too faint on white: orange 2.46:1, Pale Slate 2.07:1,
success 3.24:1, error 4.22:1, information 3.82:1, warning 1.83:1. Text needs 4.5:1. They are waiting
for the client's brand owner to approve them.

### Roles

| Role                                            | Use                                                                     |
| ----------------------------------------------- | ----------------------------------------------------------------------- |
| `background` / `foreground`                     | White page, Jet Black text                                              |
| `surface`, `surface-muted`                      | Cards and inputs; Platinum sections and quiet groupings                 |
| `muted-foreground`                              | Secondary text (≥ 4.5:1 on every surface)                               |
| `surface-brand`                                 | Jet Black bands: closing call to action, help panel                     |
| `border`, `border-strong`                       | Pale Slate hairlines; input borders (≥ 3:1)                             |
| `accent` (+ `-hover`, `-border`)                | Princeton Orange: the **one main action** per view, with Jet Black text |
| `primary` (+ `-hover`)                          | Jet Black: other filled buttons, done and selected states               |
| `primary-soft`                                  | Orange tint: selected rows, icon tiles                                  |
| `link`, `ring`                                  | Jet Black links, **always underlined** in text; focus ring              |
| `success` `warning` `danger` `info` (+ `-soft`) | Status text and fills. Text must carry the meaning, not colour alone.   |
| `*-mark`                                        | The exact status colours, for outlines and marks. Never text.           |
| `logo-*`                                        | Logo colours. Use `<Logo reversed>` on Jet Black.                       |

Never put white text on orange, or orange text on white. The focus ring turns orange on Jet Black bands.

### Contrast

All pairs in `contrastPairs` are checked by a unit test: 4.5:1 for text, 3:1 for borders, focus rings
and other UI. `/styleguide` lists every live ratio.

### Day mode only

There is no dark theme and no theme switch. The page declares `color-scheme: only light`, which also
asks browsers not to darken it. The favicon's lines still turn white on a dark browser tab.

## 3. Typography

- **Website: Barlow** (400, 500, 600, 700) for text and headings, via `next/font` (self-hosted, `swap`).
  Headings move to Helvetica Neue if the client supplies web files and a licence. The portal and
  console still use Geist until step 2 of `brand-day-mode-plan.md`.
- **Script fallbacks:** Noto Sans Devanagari and Noto Sans Tamil are declared with
  `preload: false`. Each has a `unicode-range`, so English pages download zero bytes of them.
- **No separate display face.** Barlow 700 carries the website's headlines. The website sets `3xl` to
  `5xl` larger than the table below (see its `globals.css`), because Barlow is narrow.
- **Fluid scale.** `xs`–`base` are fixed (inputs stay at 16px, so iOS doesn't zoom). From `lg` up,
  sizes interpolate between 360px and 1280px with `clamp()`:

| Token     | 360px | 1280px | Line height |
| --------- | ----- | ------ | ----------- |
| `xs`      | 12    | 12     | 16px        |
| `sm`      | 14    | 14     | 20px        |
| `base`    | 16    | 16     | 24px        |
| `lg`      | 17    | 18     | 1.6         |
| `xl`      | 18    | 20     | 1.5         |
| `2xl`     | 20    | 24     | 1.35        |
| `3xl`     | 24    | 30     | 1.25        |
| `4xl`     | 28    | 36     | 1.2         |
| `5xl`     | 32    | 48     | 1.1         |
| `display` | 40    | 96     | 0.98        |

## 4. Space, shape, depth, motion, layers, layout

- **Spacing:** 4px base (`p-1` = 4px). Page gutters: 16px at 360px, 24px from `md` (`page-gutter`).
- **Radius:** `xs` 2 · `sm` 4 · `md` 6 · `lg` 8 (buttons, inputs) · `xl` 12 (cards) · `2xl` 16 ·
  `3xl` 24 (sheets) · `full`.
- **Elevation:** `shadow-xs` → `shadow-xl`, tinted with Jet Black.
- **Motion:** `duration-fast` 120ms (hover, toggles) · `duration-base` 200ms (fades) · `duration-slow`
  320ms (sheets). Easing `ease-standard` / `ease-enter` / `ease-exit`. Everything is instant under
  `prefers-reduced-motion`. Framer Motion is not a dependency; CSS covers what we need.
- **Layers:** `z-raised` 10 · `z-sticky` 20 (header) · `z-bottom-bar` 30 · `z-overlay` 40 · `z-modal` 50
  · `z-popover` 60 · `z-toast` 70 · `z-skip-link` 80. Never raw numbers.
- **Breakpoints:** design at **360px with no prefix**, then `xs` 360 · `md` 768 · `lg` 1024 · `xl` 1280
  · `2xl` 1536. There is no `sm`.
- **Touch targets:** 44px minimum (`touch-target` utility; buttons and inputs default to 44px).
- **Focus:** `focus-ring` = 2px ring + 2px offset in the page colour, visible on white, Platinum and
  Jet Black surfaces. Elements that don't opt in still get a 2px outline from the base layer.

## 5. Components

Radix primitives where they add real behaviour (focus trap, roving focus, positioning); native
HTML where the browser already does it better. Every user-visible default string (e.g. "Close",
"No matches") is a prop, so translations can override it.

| Component                                   | Built on              | Notes                                                                                                                                                                                                                           |
| ------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Button`                                    | native / Radix Slot   | `primary` (blue) · `cta` (amber) · `secondary` · `ghost` · `link` · `danger`; `sm` 36 · `md` 44 · `lg` 52 · `icon`; `loading` keeps the label in the accessibility tree, sets `aria-busy`, blocks resubmits. Server-renderable. |
| `Input`, `Field`                            | native                | `Field` wires label, hint, error (`aria-describedby`, `aria-invalid`, `aria-required`). Marks _optional_ fields.                                                                                                                |
| `PhoneInput`                                | native `tel`          | Fixed +91, numeric keypad, formats `98765 43210`, strips a pasted +91/0. Works without JS; normalise on the server with `normalizeIndianMobile`.                                                                                |
| `Select`                                    | Radix Select          | Short fixed lists.                                                                                                                                                                                                              |
| `Combobox`                                  | custom, WAI-ARIA 1.2  | Truck and city search; `filter={false}` + `onInputChange` for Places search (Phase 4). Value must come from the list.                                                                                                           |
| `DatePicker`                                | native `date` + chips | "Today / Tomorrow" chips plus the native picker: the most familiar picker on low-end Android, zero JS. IST dates.                                                                                                               |
| `SegmentedControl`                          | Radix RadioGroup      | 2–4 options.                                                                                                                                                                                                                    |
| `Card`                                      | —                     | `outline` · `raised` · `muted` · `brand`; `interactive`.                                                                                                                                                                        |
| `Badge`, `Tag`, `FilterTag`, `RemovableTag` | —                     | Status labels; static, toggle (`aria-pressed`) and removable chips.                                                                                                                                                             |
| `Tabs`                                      | Radix Tabs            | Scrolls horizontally at 360px.                                                                                                                                                                                                  |
| `Accordion`                                 | native `details`      | Zero JS, answers stay in the HTML (FAQ rich results, find-in-page). Same `name` makes it exclusive.                                                                                                                             |
| `Dialog`, `Sheet`                           | Radix Dialog          | Sheet = bottom sheet (mobile pickers) or right drawer (mobile nav).                                                                                                                                                             |
| `Toast` / `Toaster`                         | Radix Toast           | Confirmations only; blocking errors go inline.                                                                                                                                                                                  |
| `Tooltip`                                   | Radix Tooltip         | Supplementary only (touch can't hover).                                                                                                                                                                                         |
| `Stepper`                                   | —                     | `aria-current="step"`; numbers on mobile, labels from `md`.                                                                                                                                                                     |
| `Skeleton`, `EmptyState`                    | —                     | Skeleton matches final size (CLS); empty states always offer a next step.                                                                                                                                                       |
| `Stat`                                      | `dl`                  | **`source` is required.** No number without one.                                                                                                                                                                                |
| `Testimonial`, `LogoCloud`                  | `figure`, `ul`        | Real, consented content only; `LogoCloud` renders nothing when empty.                                                                                                                                                           |
| `TruckCard`                                 | `article`             | Specs come from `truck_types`, never typed into copy.                                                                                                                                                                           |
| `PriceBreakdown(Row)`                       | `dl`                  | Integer paise in; `₹1,23,456` out (`formatINR`). `line` · `discount` · `total`.                                                                                                                                                 |
| `MapContainer`                              | `figure`              | Reserves the ratio, shows a static placeholder, always has a text label. Maps JS loads on interaction (Phase 4).                                                                                                                |
| `StatusTimeline`                            | `ol`                  | Requested → Accepted → Driver assigned → In transit → Delivered.                                                                                                                                                                |
| `Logo`                                      | inline SVG            | `stacked` (default) · `mark`; themed by tokens.                                                                                                                                                                                 |

## 6. Iconography

- **lucide** (`lucide-react`, pinned) for interface icons. 24px grid, 2px stroke.
- **8 custom truck-class icons** on the same grid and stroke: Mini truck, Pickup, LCV 14–17 ft,
  19–22 ft, Container 24 ft+, Open body, Trailer, Refrigerated. They face right (direction of
  travel) and share a wheel baseline, so a row of them lines up.
- Icons are **decorative by default** (`aria-hidden`). Give one a `title` only when it carries
  meaning that no adjacent text does. Icon-only buttons need an `aria-label`.
- Sizes: 16px inline in text, 20px in buttons and inputs, 24px standalone, 48px+ in cards.

## 7. Logo

**Construction.** The client-supplied mark: an orange **buck** (antlers and head, the brand
name) leaping over a black **swoosh** (the road). The wordmark is "TRUCK" in ink and "BUCK" in
logo orange (`#FC8603`, token `logo-accent`). Paths are traced from the approved artwork in
`docs/brand/` into `packages/ui/src/brand/logo-geometry.ts`, so it renders identically everywhere
and needs no font. On Jet Black bands the ink (swoosh, "TRUCK") turns white; orange stays.

| Lockup      | Use                               | File                                                                                                                                |
| ----------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Stacked     | Header, footer, documents, splash | `/brand/truckbuck-stacked.svg` · `-reversed.svg`                                                                                    |
| Mark        | Favicon, app icon, avatars        | `/brand/truckbuck-mark.svg`                                                                                                         |
| Favicon set | Browser tab, iOS, Android         | `favicon.svg`, `icon-32.png`, `apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png`, `icon-maskable-512.png` (80% safe zone) |
| OG template | Share previews                    | `src/lib/og.tsx`: Jet Black field, reversed logo, headline. One call per route.                                                     |

All are generated at build time from `logo-geometry.ts` + tokens. Nothing is hand-exported.

- **Clear space:** at least the height of the "TRUCK" letters on every side.
- **Minimum size:** mark 16px; stacked lockup 40px tall. Below that, use the mark alone.
- **Layout:** always the buck above "TRUCK BUCK", as supplied. There is no side-by-side version.
- **Don't:** recolour the buck or the wordmark, rotate or stretch it, add effects or shadows,
  place the positive lockup on dark backgrounds or photos (use `-reversed`), or rebuild the
  wordmark in a font.

## 8. Imagery

**Show the real thing.** Indian highways, toll plazas, loading bays, warehouses, trucks with
Indian body styles (open body, containers, trailers), and real drivers and staff who have given
consent.

- **Never:** smiling-handshake stock, Western highways or right-hand-traffic scenes, generic
  "logistics" globes, competitor branding, or AI-generated people presented as real.
- **When there are no photos:** use our own 3D truck renders
  (`illustration-brief.md`): orange cab, white or steel body, daylight, three-quarter front view.
  Label them as illustrations; never pass them off as our fleet.
- **Art direction:** daylight or early-morning light, eye level, natural colour (no heavy
  filters, no teal-orange grading). Trucks moving left-to-right (matching the icons) or parked
  at a dock. People doing real work, not posing.
- **Privacy:** blur number plates and faces of people who haven't consented. No customer
  documents or invoices in frame.
- **Aspect ratios:**

| Ratio    | Use                                      |
| -------- | ---------------------------------------- |
| 4:3      | Truck cards, product shots (`TruckCard`) |
| 3:2      | Editorial and section photos             |
| 16:9     | Wide banners, blog covers, map previews  |
| 1:1      | Avatars, logos, social squares           |
| 1200×630 | Open Graph images (template only)        |

- **Performance:** `next/image`, AVIF/WebP, explicit `sizes`. Under 200 KB per photo at
  1280px. Never put an image on the LCP path above the hero text.
- **Alt text:** describe what matters ("Open-body truck loading steel coils at a dock"). Use
  `alt=""` for purely decorative images.

## 9. Adding to the system

- **New colour:** add a role to `colorRoles` and both themes in `tokens.ts`, add a
  `contrastPairs` entry if it carries text or UI, run `pnpm --filter @truckbuck/ui tokens`, then
  use `bg-<role>` / `text-<role>`.
- **New component:** `packages/ui/src/components/<name>.tsx`, tokens only, 44px targets, strings
  as props, a test for its keyboard and ARIA behaviour, and a demo on `/styleguide` (the axe e2e
  test then covers it).
