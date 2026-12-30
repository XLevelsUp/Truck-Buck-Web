# FR8 parity: analysis and web plan

Client requirement: TruckBuck should do everything FR8 does, starting with the web.
Written 21 December 2026. Status: **Phase 1 built with sample data; database change and `fare-quote` function live on staging since 21 December 2026. The website and console builds still have to be deployed there. Phase 2 built on 22 December 2026 (not yet committed or deployed); what it waits on is in its build plan below**.

**How this was researched**

- **Seen first-hand on 21 December 2026:** the public site fr8.in (home, rate search, past rates,
  city, lane, calculator, truck owner, terms and company pages, sitemap) and the login page of
  `book.fr8.in`.
- **Not seen:** anything behind FR8's login (`book.fr8.in`, `loads.fr8.in`), which needs a real mobile
  number and OTP. For those screens this plan relies on the text of the client's PDF, _Competitive
  Product & UX Documentation_ (figures 1.1 to 1.14). Its images could not be opened here.
- **Not available:** TruckBuck's BRD v2.0, which the PDF cites. Where the two may conflict, it is
  listed in section 5.

---

## 1. The short version

1. **FR8's web is three products**: a public rates site (`fr8.in`), a shipper booking portal
   (`book.fr8.in`) and a truck owner portal (`loads.fr8.in`). TruckBuck has the first in part, and
   neither of the others.
2. **The back office is largely built.** The Ops Console already has booking, dispatch, trips, POD,
   invoices, payouts and tickets. FR8's portals are mostly customer-facing windows onto records
   we already keep.
3. **FR8's core feature is its rate data**: a price per truck on every lane, backed by past trips.
   We can build the screens, but not the history. That has to come from the client's own past trips.
4. **FR8's model fits ours.** It shows the price up front, truck owners accept without bidding, and
   an agent stands behind each booking. No change to the closed, vetted network is needed.

## 2. What "copy everything" can and cannot cover

| Copy freely                                              | Do not copy                                                                                   |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Features, user flows, page types, information layout     | FR8's logo, name, colours as a set, truck photos, icons and app screenshots                   |
| The kinds of data shown (rate, range, trend, past trips) | FR8's actual rates and trip history. Its `robots.txt` also blocks `/rates/` and `/rate-data/` |
| Types of policy (halting slabs, cancellation per km)     | The wording of its terms, FAQs, blog and testimonials                                         |
| Truck sizes and other industry facts                     | Its numbers: 20 lakh loads, 1 lakh trucks, 40+ branches, 4.5 rating                           |

Copied text and images are a copyright risk. Copied numbers and testimonials would be false claims about
TruckBuck. The existing claims ledger ([content-claims.md](content-claims.md)) stays in force:
each section is built, and appears once its real data exists.

**FR8 claims we should not imitate even in our own words**, because FR8's own pages contradict them:

- "100% delivery guarantee", while its terms say it does not guarantee that any truck owner will accept
  an order, and cap liability at 10% of the trip value or ₹15,000, whichever is lower.
- "No advance required", while its FAQ asks for 90% on loading or 100% to-pay on delivery.
- Chennai to Coimbatore 32 ft MXL is ₹34,000 / 496 km on the home page and ₹32,900 / 524 km
  on the lane page. **Our home page and lane pages must read one source.**

## 3. FR8 against TruckBuck today

"Console only" means staff can do it, but customers cannot see it.

### 3.1 Public site

| FR8 feature                        | What FR8 does                                                                                    | TruckBuck today                                                    | Gap                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ | -------------------------- |
| Audience switch                    | Two header tabs: Book Truck (business), Find Load (truck owner)                                  | Five nav links                                                     | Small                      |
| Route search                       | From / To only, city picker grouped by region, swap button, then results                         | From, To, truck **and** date before any price                      | Medium                     |
| Results list                       | Every truck type on one page: rate, range, up/down trend, Book Truck                             | One truck at a time, range only                                    | **Large**                  |
| Past Rates                         | Six-month chart plus recent trips (area, tonnes, date, km, price), "View 141 more trips"         | None                                                               | **Large**                  |
| Rate source                        | Its own completed trips, updated daily                                                           | Formula from a rate card; all rates are samples                    | **Large (data)**           |
| Lane and city pages                | 610 lanes, 87 cities                                                                             | Built and data-driven; 8 confirmed cities, no confirmed lanes      | Data                       |
| Home rate cards                    | 8 popular lanes with prices for 6 to 7 trucks each                                               | Lanes without prices                                               | Medium                     |
| Freight calculator page            | Search plus an explanation of rate and range                                                     | `/pricing` covers part of it                                       | Small                      |
| Truck catalogue                    | 20/22/24 ft, 32 ft SXL and MXL, 19 ft open, 10/12/14/16 tyre, 40 ft trailer; size, payload, ₹/km | 8 sample trucks, including reefer and mini that FR8 does not offer | Data                       |
| LR, POD, e-way bill explainers     | Pop-ups on the home page                                                                         | None                                                               | Small                      |
| Stats, testimonials, video reviews | Shown                                                                                            | Built, hidden until real                                           | Data                       |
| Truck owner page                   | Load board pitch, sample lane prices, KYC steps, app links, web app link                         | `/transporters` with an application form                           | Medium                     |
| WhatsApp button                    | Asks "book truck" or "find load", then opens a chat with a ready message                         | Built, one general message; needs the number                       | Small                      |
| Blog                               | 24 articles                                                                                      | Briefs only                                                        | Content                    |
| POD points, 39 branches            | Lists offices and POD drop-off points                                                            | None                                                               | Only if TruckBuck has them |
| Languages                          | Public site is English                                                                           | English live; Hindi and Tamil drafted                              | We are ahead               |

### 3.2 Shipper portal (`book.fr8.in`)

| FR8 feature                                                            | TruckBuck today                                                     | Gap       |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------- | --------- |
| Mobile + OTP login                                                     | Staff login only; no customer accounts                              | **Large** |
| Book from a rate card (the link carries route and truck into the form) | Console only                                                        | **Large** |
| Status with named agent and a 30-minute confirmation window            | Agent and states exist in the console; no shipper confirmation step | Medium    |
| Track truck, shareable link                                            | Public tracking link works, from agent check-calls                  | Small     |
| FASTag tracking                                                        | None                                                                | Provider  |
| Call driver                                                            | Agent calling only, mock provider                                   | Provider  |
| Lorry receipt (LR)                                                     | None                                                                | **Large** |
| POD download                                                           | Uploaded and verified in the console                                | Small     |
| E-way bill                                                             | None                                                                | Medium    |
| Invoices and payment ledger                                            | Built on staging, console only                                      | Medium    |
| Wallet topped up by bank transfer                                      | None                                                                | **Large** |
| Help by trip: payment, delivery or POD                                 | Tickets built on staging, console only                              | Small     |
| Cancel with reasons and the charge shown                               | Console records a reason and a hand-entered charge                  | Medium    |
| Team users                                                             | None                                                                | Medium    |
| Coins, video guides                                                    | None                                                                | Small     |

### 3.3 Truck owner portal (`loads.fr8.in`)

| FR8 feature                                        | TruckBuck today                              | Gap       |
| -------------------------------------------------- | -------------------------------------------- | --------- |
| Register: name, PAN, city, truck type              | Application form creates a lead              | Medium    |
| KYC and bank upload                                | Console only; provider is a mock             | Medium    |
| Load board matched to truck and lane, return loads | Matching exists; loads are offered by agents | **Large** |
| Accept first-come or by invitation                 | "First accept wins" logic exists in dispatch | Medium    |
| Assign truck and driver                            | Console only                                 | Small     |
| Upload signed LR, then POD                         | POD in console                               | Medium    |
| Advance, balance and deductions                    | Payables, payouts and TDS on staging         | Medium    |
| Support chat                                       | WhatsApp inbox built (mock provider)         | Provider  |

### 3.4 FR8 business rules worth offering the client as a starting point

These are FR8's published terms, not TruckBuck's. The client must set their own.

- **Payment:** 90% after loading and 10% after POD, or 100% to-pay. Spot only, no credit. The final balance
  is due within 7 days of the invoice.
- **Halting:** a rising charge by day and truck class (for example ₹1,500 / ₹1,200 / ₹900 on day 1). Ours is a
  single hourly rate, so this needs a new slab table.
- **Cancellation:** kilometres travelled, both ways, × ₹30 / ₹25 / ₹20 per km by truck class, plus halting. The app
  showed up to ₹35 for trailers. Free before a truck is accepted.
- **Refund** if no truck is found: automatic, 7 to 14 business days.
- **FR8's income:** a hiring charge taken from the truck owner's freight.
- **GST:** three treatments by customer type (transport agent, registered business, unregistered business).
  Our CA must confirm ours.

---

## 4. The plan

Each phase ends with something usable on staging. Every phase keeps the console's rules: audited writes,
access enforced in the database, new migrations on staging first, unit, RLS and E2E tests.

```
Phase 0  Decisions and data ─┐
Phase 1  Rates and past rates ──> Phase 2  FR8-style public site ──> public launch
                     └──> Phase 3  Shipper login and booking ──> Phase 4  Trip and documents
                                                          └──> Phase 5  Money and team
                          Phase 6  Truck owner portal (needs Phase 3's login)
                          Phase 7  FASTag, e-way bill, launch hardening
```

### Phase 0: Decisions, data and a clean base

- Client answers the questions in section 5.
- **Import the client's past trips** from their Excel records: date, from, to, truck, tonnes, freight charged. This
  is the most valuable input in the whole plan.
- Confirm the truck catalogue, the lane list and the real rate card.
- Start the slow approvals now: SMS/DLT registration, WhatsApp Business, payment provider, ULIP access.
- Bring production up to date: Phase 8 and 9 migrations are on staging only, and the live console is still an old build.

**Done when:** real trucks, lanes and rates are loaded on staging, and `ALLOW_SAMPLE_DATA` is off there.

### Phase 1: Rate engine, results list and past rates

The heart of FR8, and everything after it depends on it.

- **Data:** a `lane_trips` history (imported trips plus completed console bookings) and a daily `lane_rates`
  summary per lane and truck: typical rate, low, high, trend, trip count, last trip date.
- **Rate rule, in one server function:** enough recent trips → show the market rate; too few → show the rate card range,
  labelled "Estimate"; neither → "Get a quote". Suggested threshold: 5 trips in 90 days, kept as a setting.
- **Search:** From and To only, with the region-grouped city picker and swap. Truck and date move to the booking step.
- **Results:** all trucks for the lane, each with photo, body, tonnes, rate, range, trend, Past Rates and Book Truck.
- **Past Rates sheet:** six-month chart and recent trips. It never shows shipper or transporter names or exact addresses.
  A lane served by only one or two shippers shows no individual trips, because the price would identify them.
- The console's fare panel uses the same function, so agents and the website quote the same number.
- Until Phase 3, Book Truck opens the existing lead form with route, truck and rate filled in.

**Done when:** a visitor sees all truck prices for a confirmed lane in two taps; home, lane page and
console show the same figure; no page shows a sample rate as real.

### Phase 2: Public site in FR8's structure

- **Header:** Book Truck / Find Load tabs, Login, language switch.
- **Home, in FR8's order:** search, stats, live lane rates, app download, truck sizes, benefits, LR/POD/e-way
  explainers, testimonials, FAQs grouped by topic, popular cities and routes.
- **Lane and city pages:** add the rate table, "Book", related lanes and rate FAQs. Keep our `/truck-booking/...`
  URLs; matching FR8's paths brings no benefit.
- **New pages:** freight calculator, online truck booking, container trucks, account deletion (the Play Store
  needs it), and blog from the existing briefs.
- **Find Load page** for truck owners, replacing `/transporters` (with a redirect).
- **WhatsApp chooser:** book a truck, or find a load.
- Stats, testimonials, branches and POD points stay hidden until the client supplies real ones.
- TruckBuck's own brand and design system throughout.

#### Phase 2 build plan (22 December 2026)

| Item                    | What gets built                                                                                                                                                                                                                                                                          | Waits on the client for                       |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Header                  | Book Truck / Find Load tabs (the active tab follows the page), language switch. Login appears only once `NEXT_PUBLIC_PORTAL_URL` is set (Phase 3). Shippers, Drivers, Pricing and Help move to the menu and footer.                                                                      | Nothing                                       |
| Home                    | FR8's order: search, stats (hidden), lane rate cards (popular lanes × every truck, from `getLaneRates`), app download, truck sizes, benefits, LR / POD / e-way bill explainers in dialogs, testimonials (hidden), FAQs grouped by topic from the help centre, popular cities and routes. | Real stats, testimonials, lanes               |
| Lane pages              | Rate FAQs written from the lane's own numbers (rate, cheapest truck, GST, basis, last trip). Rates, Book and related lanes are already there from Phase 1.                                                                                                                               | Nothing                                       |
| City pages              | Each route from the city shows its lowest rate, from the same function.                                                                                                                                                                                                                  | Nothing                                       |
| `/freight-calculator`   | Rate search, how the rate and range are worked out, what is included, popular lanes.                                                                                                                                                                                                     | Nothing                                       |
| `/online-truck-booking` | The booking steps as they work today (rate, Book, agent confirms, truck, tracking, POD), search, FAQs. The tracking and POD steps stay hidden until `company.claims.tripStatusUpdates` and `podEveryTrip` are confirmed.                                                                 | Confirming trip updates and POD on every trip |
| `/container-trucks`     | Container trucks from the catalogue, sizes, rates on popular lanes, when to choose one, FAQs.                                                                                                                                                                                            | Final truck list                              |
| `/account-deletion`     | Play Store deletion page: what is deleted and what is kept, and the existing request form (filed as `account_deletion`).                                                                                                                                                                 | Nothing                                       |
| `/blog`                 | Index and article pages with Article and FAQ structured data. Shows nothing in production until an approved article exists.                                                                                                                                                              | Approved articles                             |
| `/find-load`            | Replaces `/transporters` (permanent 308 redirect, also for `/hi` and `/ta`): load board pitch, freight on popular lanes, KYC steps, app links, application form.                                                                                                                         | Fee, app link                                 |
| WhatsApp                | One button that asks "Book a truck" or "Find a load", then opens the chat with that message. Used in the bottom bar and the menu.                                                                                                                                                        | WhatsApp number                               |

No database change. New Hindi and Tamil text is added as unreviewed drafts, like the rest. Tests: E2E for every new page and the
redirect, the accessibility suite extended to the new pages, SEO and bundle checks.

Built 22 December 2026, every row above. Checks on the production build: type check, ESLint, lint:deps, lint:colors,
lint:i18n, package unit tests, build, check:bundle (largest page 68 KB of our JS, budget 80 KB), check:seo (66 pages) and
the full E2E suite in Chrome, including `e2e/phase2.spec.ts`. lint:content still reports 14 hits, all in older committed
`supabase/` files, none from this phase. The WhatsApp chooser test skips until `NEXT_PUBLIC_WHATSAPP_NUMBER` is set.
Lighthouse (mobile): accessibility, best practices and SEO 97–100; performance 69–90, below the 95 target on all five pages, measured on a busy machine (CPU benchmark 350–1,380 against about 2,400 in Phase 8). Re-run on an idle machine before launch; `/trucks/lcv-14ft` has a 3.5 s LCP in both runs and needs a look either way.

**Done when:** every row in section 3.1 is built or waiting only on client data; Lighthouse, accessibility
and SEO checks still pass. **The public site can launch here**, once the company details that block production deploys are in.

### Phase 3: Shipper login and web booking

- **New app `apps/portal`** at `book.truckbuck.in`, using the console's stack and shared packages. The marketing
  site's reserved `/book` link points to it.
- **Mobile + OTP login** through Supabase Auth, with rate limits and bot protection.
- **Customer identity kept apart from staff.** New `portal_users` and `portal_memberships` tables. Customers read and write only
  through dedicated functions that never return transporter cost or margin (both sit on the booking row today).
  First task: check every permission currently given to signed-in users, since until now they were all staff.
- **Role choice** (business or truck owner) and a short company profile with GSTIN.
- **Booking form**, pre-filled from the rate card: addresses, date, material, weight, contact, payment option.
- Bookings land in the console's queue under a new `requested` state. An agent confirms, then normal dispatch runs.
- **Booking page:** status, named agent, call and WhatsApp, and the 30-minute window to confirm the matched truck.
- **My bookings** and **Book again**.

**Done when:** a new shipper goes from a rate to a booking without help; the agent sees it at once; tests prove
that one shipper cannot see another's bookings, or any cost or margin.

#### Phase 3 build (22 December 2026)

| Item              | What was built                                                                                                                                                                                                                                                                                                                                                          | Waits on the client for                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Permission audit  | Every function and table open to signed-in users was checked. All `ops_*` functions check staff rights, storage is staff-only, no views are granted. The one gap: seven reference tables (booking states and transitions, document types, exception playbooks, finance accounts, GST states, permissions) were readable by any signed-in user. They are now staff-only. | Nothing                                                                            |
| Customer identity | Reuses the mobile app's `mobile_profiles` (phone, name, role, consents), so one login works on web and app. A new `portal_memberships` table links a login to a console shipper. Customers read nothing directly: only `portal_*` functions, which refuse staff logins and return no cost, margin or transporter. `portal_users` was not needed.                        | Nothing                                                                            |
| Login             | `apps/portal`: mobile number, SMS code (Supabase phone auth), Cloudflare Turnstile before each code, resend after 30 s. Supabase's own SMS rate limits apply. Production refuses to build without the Turnstile key.                                                                                                                                                    | SMS provider with DLT registration; phone auth and CAPTCHA switched on in Supabase |
| Sign-up           | Name, role (book trucks or find loads), terms and privacy consent, then company name, city and optional GSTIN. A new shipper is tagged `portal`; if the phone already belongs to another shipper's contact, it is tagged `portal_phone_match` for an agent to merge, never linked automatically. Truck owners see a holding page until Phase 6.                         | Terms version (set to 2026-12)                                                     |
| Price             | `portal-booking` Edge Function works out the fare with the website's own `laneRate` code, city centre to city centre, so the customer books at the price the lane page showed. The browser never sends a price. Every sample rate card or sample trip summary marks the price "Sample price" on the form, the booking page and in the console.                          | Real lane rates                                                                    |
| Booking form      | Pre-filled from the website link (`/book?from=&to=&truck=&date=`): cities, truck, date, morning / afternoon / evening slot, addresses, contacts, goods, weight, pay after loading or on delivery, notes. Limits: 10 open requests per company and 20 a day per login (`site_config.portal`).                                                                            | Payment terms to offer                                                             |
| Console           | New state `requested` ("Requested online", 30-minute SLA) before `confirmed`, with confirm and cancel moves. The request goes round-robin to an available shipper agent, who gets a notification. The booking record shows "Booked online by the customer", owner, fare source (with SAMPLE), payment choice and the truck check.                                       | Nothing                                                                            |
| Booking page      | Status in the customer's words, progress line, agent's first name, call and WhatsApp (the support line; agents' own numbers stay private), trip details, free cancellation with a reason while `requested`. When a truck is assigned the customer has 30 minutes (`portal_truck_check_minutes`) to accept it or ask for a change; the answer reaches the agent.         | Support and WhatsApp numbers                                                       |
| My bookings       | List with status and fare, Book again (copies the trip, never the date).                                                                                                                                                                                                                                                                                                | Nothing                                                                            |
| Website           | The lane-rate booking sheet shows "Book online" first when `NEXT_PUBLIC_PORTAL_URL` is set, with the lead form below it.                                                                                                                                                                                                                                                | Portal domain                                                                      |

Database: migration `20261222090000_portal_shipper_booking.sql` with its rollback, applied to staging only.
`site_config.portal.allow_sample_lane_rates` is on in staging only, so bookings can be tried on sample rates there.
Checks: `supabase/tests/rls/portal_booking.sql` passes on staging (staff refused, sign-up steps, no console table readable
by a customer, customers cannot call the service-only function, shipper A's booking invisible to shipper B, no cost,
margin or transporter in any answer, agent confirms, cancellation and truck check rules, request limits, past dates).
Portal: type check, ESLint, 31 unit and flow tests, build. Console: type check, ESLint, 128 tests. Types: 24 tests
(18 states, 45 moves). Website: type check, ESLint, lint:i18n. lint:deps and lint:colors pass. lint:content still reports
the same 14 hits in older `supabase/` files.

Not yet proven: a real SMS login, because staging has no SMS provider. The Edge Function is deployed and refuses calls
without a login; pricing and booking through it run once phone auth works. The portal is English only for now.
The `mobile_*` tables and sign-up functions come from the mobile app project and are not in this repository's migrations;
production needs them before this migration.

### Phase 4: Trip tracking and documents

- Live trip page: milestones, last location, ETA, truck and driver, share link.
- **LR:** numbered PDF created when the truck is loaded; signed copy upload; emailed and downloadable.
- POD view and download, and e-way bill number plus PDF upload.
- **Cancel** with a reason list and the charge calculated and shown first, from the new halting and cancellation slabs.
- **Help** on each trip (payment, delivery, POD) that opens a console ticket with its deadline.
- Call driver through a masked number once telephony is live. FR8 shares the driver's own number; masking is safer.

**Done when:** a shipper follows a trip and collects LR and POD without phoning; the cancellation charge
shown matches the one finance bills.

#### Phase 4 build plan (22 December 2026)

What exists already: trip milestones and last location from agent check-calls, POD upload and verification in the
console, and public tracking links (`/track/<token>` on the website). Phase 4 opens these to the customer and adds
the LR, e-way bill, cancellation charges and help.

| Item        | What gets built                                                                                                                                                                                                                                                                                                                                                           | Waits on the client for              |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| Trip page   | Portal booking page gains a trip section: milestones with times, last location and when it was reported, ETA, a delay notice, truck number and driver's first name, and "Share tracking" (makes the same 7-day link the console makes).                                                                                                                                   | Nothing                              |
| LR          | `lorry_receipts`: an LR number (`TB-LR-000001`) is issued when the booking moves to loaded, with a frozen copy of the consignor, consignee, route, goods and truck. A `trip-documents` Edge Function draws the PDF. Staff upload the signed copy in the console; the customer downloads both. Email waits for an email provider; WhatsApp waits for an approved template. | Email provider; LR wording and terms |
| POD         | The customer sees the POD status and opens its files once submitted.                                                                                                                                                                                                                                                                                                      | Nothing                              |
| E-way bill  | Number (12 digits), valid until, and PDF, entered by the customer on the portal or by staff in the console.                                                                                                                                                                                                                                                               | Nothing                              |
| Cancel      | Reason list, and the charge worked out from cancellation slabs by stage and shown before the customer confirms. The same function fills the console's cancel dialog and sets `cancellation_charge_paise`, which finance already bills. Online cancellation stops once the truck is loaded. Slabs are marked sample until the client sends real ones.                      | Real cancellation slabs              |
| Halting     | Halting slabs per day after the free hours; the trip page shows halting so far, marked sample.                                                                                                                                                                                                                                                                            | Real halting slabs                   |
| Help        | Payment, delivery or POD help on each booking opens a console ticket (source `portal`) owned by the booking's agent, with its reply and solve deadlines; the customer sees its status and deadline.                                                                                                                                                                       | Nothing                              |
| Call driver | Not built: needs masked calling, which waits on the telephony provider. The page offers the support line.                                                                                                                                                                                                                                                                 | Telephony provider                   |

Database: one migration with rollback, staging only, plus an RLS test proving one customer cannot open another's trip,
documents, tickets or files, and that no cost or margin appears.

#### Phase 4 build status (22 December 2026)

Built and on staging, except the items still waiting on the client above.

- **Database** (`20261223090000_portal_trip_documents`, applied to staging only; rollback in
  `supabase/rollbacks/`): cancellation slabs, halting rate and cancel reasons as per-account
  settings marked sample; `lorry_receipts` with the LR issued automatically on loading; e-way bill
  fields; the private `trip-documents` bucket; customer help tickets (source `portal`); the portal
  and console functions. Customers cancel online until the truck is loaded. Once a truck is
  assigned they must send back the exact charge they were shown, and that figure is what
  `cancellation_charge_paise` (and so finance) records. The console cancel uses the same slab
  unless staff change it.
- **Edge Function** `trip-documents` (staging): draws the LR PDF (no prices; marked as a draft
  format until the client approves the wording), signs 10-minute links to the LR, signed LR,
  e-way bill and POD files, and signs the customer's e-way bill upload. Every lookup runs as the
  caller, so the database decides access.
- **Portal**: the booking page shows where the truck is (milestones, last location, ETA, delay,
  waiting charge marked sample), a share-tracking link, papers (LR, signed LR, POD, e-way bill with
  upload), help requests with reply deadlines, and cancelling with the charge shown first.
- **Console**: the trip panel has a Papers section (LR PDF, Issue LR for older trips, signed LR
  upload, e-way bill); the cancel dialog starts from the slab charge the customer sees.

Checks: the RLS tests `portal_trip.sql` (new) and `portal_booking.sql` (updated: confirmed bookings
now cancel free online) pass on staging and roll back. The security advisor shows no new function
open to signed-out callers. Typecheck, ESLint and Prettier are clean for the portal, console and
types; tests pass (portal 38, console 131, types 24); the portal and console build; the dependency
and colour checks are clean; the content check reports the same 14 older hits and none in Phase 4
files.

Not built yet: the LR by email (needs an email provider), the LR on WhatsApp (needs an approved
template) and call driver (needs telephony).

### Phase 5: Payments, wallet and team

- Payment ledger: advances, balances, invoices, credit notes, GST PDFs.
- Online payment for advance and balance, and automatic matching of bank transfers through a virtual account number.
- **Wallet** as a customer advance in the finance ledger, with on-demand refund. "Account balance held" is a named complaint
  about FR8, so the refund path ships with it.
- **Team users:** owner, booker and accounts roles, invited by mobile number.
- Coins last, and only if the client still wants them: they are a running cost with accounting effects.

**Done when:** every wallet and payment movement balances in the ledger, and month end closes with portal payments included.

#### Phase 5 build plan (22 December 2026)

Builds on the finance ledger that already exists (journal, invoices, payments, receivables, month end). The wallet is
not a new balance: it is the shipper's money on account, that is, payments not yet set against invoices. So every
wallet movement is an ordinary journal entry and month end already sees it.

| Item              | What gets built                                                                                                                                                                                                                                                                                                                                                                        | Waits on the client for                             |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Payment ledger    | Portal "Payments" page: invoices and credit notes with GST PDFs, what is outstanding and when it is due, payments received and how they were applied, the wallet balance. On the booking page: advance and balance due, worked out from payment terms marked sample (FR8's published 90% after loading is offered as the starting point).                                              | Payment terms                                       |
| Online payment    | Payment orders for an advance, a balance, chosen invoices or a wallet top-up; the amount is always worked out on the server. A provider-neutral core records the payment, posts it (bank / shipper) and applies it. Until a provider is chosen, only a test mode works, and only where both a staging-only server secret and the account setting allow it; every test payment says so. | Payment provider (gateway account and keys)         |
| Bank transfers    | Each company gets a virtual account number; a credit to it is recorded as that company's payment and applied to the oldest open invoices, the rest staying in the wallet. A credit that matches no company waits for finance. Test numbers are marked sample.                                                                                                                          | Bank or provider for virtual accounts               |
| Advances          | Money paid against a booking before its invoice is held on account for that booking and applied automatically when the invoice is issued.                                                                                                                                                                                                                                              | Nothing                                             |
| Wallet and refund | "Pay from wallet" on open invoices. Refund on request: the owner or accounts user asks for an amount up to the wallet balance into a named bank account; the money is held so it cannot be spent twice; finance approves (a second person) and records the UTR when paid, which posts shipper / bank. Shown with its status and the promised time (sample).                            | Legal advice on holding customer money; refund time |
| Team users        | The owner invites people by mobile number as owner, booker or accounts. Bookers book, track and cancel; accounts users see invoices, pay and ask for refunds; owners do both and manage the team. The last owner cannot be removed. The invitee signs in with that number and accepts.                                                                                                 | Nothing                                             |
| Console           | Refund queue (approve, reject, mark paid with UTR), unmatched bank credits to assign, portal payments visible in receivables. Month end lists refunds waiting and unmatched credits.                                                                                                                                                                                                   | Nothing                                             |
| Coins             | Not built, as planned: only if the client still wants them.                                                                                                                                                                                                                                                                                                                            | Decision                                            |

Database: one migration with rollback, staging only. RLS tests prove that a company sees only its own money, that a
booker cannot see or move money, that the amount paid can never be chosen by the browser, that a repeated provider
event records nothing twice, and that every entry balances.

#### Phase 5 build status (22 December 2026)

Built and on staging, except the items still waiting on the client above. No real money moves anywhere yet: online
payment and bank transfers run only in test mode on staging.

- **Database** (`20261224090000_portal_payments_wallet_team`, applied to staging only; rollback in
  `supabase/rollbacks/`):
  - Payment orders (OP), virtual accounts (VA), bank credits (BC) and wallet refunds (RF).
  - Team invitations. The owner, booker and accounts roles are now enforced on booking, cancelling and money.
  - The wallet is money received but not yet set against invoices. A refund holds its amount until it is paid or
    cancelled, and paying it posts shipper / bank.
  - An unmatched bank credit is posted bank / unapplied receipts until finance gives it to a customer or sends it back.
  - Month end lists refunds waiting and unmatched credits; neither blocks the close.
  - Payment terms (90% advance after loading, refund within 7 days, top-up limits) are one setting per account, marked
    sample.
  - On staging only, that setting's provider is `test`.
- **Edge Function** `payments` (staging): starts an online payment; the server works out the amount. Two test-only
  actions:
  - finish a test payment as a provider would;
  - send a test bank transfer to the company's sample account number.

  Both need the `PAYMENTS_TEST_MODE` secret and the `test` provider setting. A real provider returns "not connected
  yet". Every lookup runs as the caller before the service role records money.

- **Portal**:
  - A Payments page for owners and accounts users:
    - what is due and overdue, the wallet, and advances held;
    - invoices and credit notes with their GST PDF;
    - paying ticked invoices online, and using the wallet for dues;
    - the company's bank-transfer number, a wallet top-up, payments received, and refunds with their status.
  - The booking page shows the advance and the balance, with pay buttons.
  - A Team page for owners: invite by mobile number, change roles, remove people, withdraw invitations.
  - An invited number sees the invitation before company sign-up.
  - Bookers see no money. Accounts users see no booking or cancel buttons.
- **Console**: Finance has a "Refunds and transfers" tab.
  - Refunds: approve or reject. Paid with a UTR can only be recorded by someone other than the approver.
  - Bank transfers in: give an unmatched one to a customer, or send it back.

Checks:

- The RLS test `portal_payments.sql` (new) passes on staging and rolls back. It covers:
  - one company's money stays its own; bookers and other companies are refused;
  - the browser cannot set the amount, and repeated provider events record nothing twice;
  - advances, wallet use, bank transfers matched, duplicate and unmatched;
  - refunds held, paid by a second person, cancelled and rejected;
  - the books balance, and the month checks run.
- `portal_booking.sql` and `portal_trip.sql` still pass on staging. A broken `do $$` line in `portal_trip.sql` was
  fixed.
- The security advisor shows no Phase 5 function open to signed-out callers. The `svc_*` functions and the invoice
  access check are not callable by signed-in users either.
- Typecheck and ESLint are clean across the repo, and Prettier is clean for the changed files.
- Tests pass: portal 53, console 135, types 24. The portal and console build.
- The content check reports the same 14 older hits and none in Phase 5 files.
- In the browser, on local test data:
  - a wallet top-up through the test checkout;
  - the sample account number;
  - inviting a team member.
- Undefined `sm:` grid classes on the booking and trip pages (Phase 3 and 4) were changed to `md:`.

Not built yet:

- A real payment provider and webhook, and real virtual account numbers (both need the provider).
- Coins: the client still has to decide on them.
- Invitations are not sent by SMS yet: the invitee signs in with the invited number. Sending needs the SMS template.

### Phase 6: Truck owner portal

- Same app and login, at `loads.truckbuck.in`.
- Register with PAN, city, truck type and lanes. **Loads are visible before full KYC; accepting one needs KYC.** FR8 blocks
  everything until all uploads are done, which the PDF lists as a weakness.
- Document and bank upload into the console's verification desk.
- **Load board** matched to the owner's trucks and lanes, with filters, return loads and load alerts.
- **Accept** at the shown price, first-come or by invitation, on the existing dispatch rules. Then assign truck and driver.
- Upload signed LR and POD; see advance, balance, TDS, deductions and bank reference (UTR).

**Done when:** a verified owner accepts a load, completes it and sees the payment, and two owners can never win the same load.

#### Phase 6 build plan (22 December 2026)

Builds on what the console already has: transporters, trucks and drivers, the verification desk, bank approvals,
dispatch offers with "first acceptance wins", automatic payables, and payouts with UTR. The truck owner portal is a
second side of the customer portal (`apps/portal`), chosen at sign-up ("I own trucks"), as client question 11 assumes;
serving it at its own address is a deployment step. The mobile app's own truck owner sign-up is a separate project and
is not changed.

| Item                 | What gets built                                                                                                                                                                                                                                                                                                                            | Waits on the client for |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| Register             | Company or trading name, owner name, PAN, home city, truck types and lanes. Creates the console transporter (documents pending) and links the login. A number the team already has on a transporter is not linked by itself: staff give it portal access from the transporter's page, and the owner joins on sign-in.                      | Nothing                 |
| Trucks, drivers, KYC | Add trucks and drivers; upload PAN, Aadhaar (masked), bank proof, and each truck's RC, insurance, permit, fitness and PUC, and each driver's licence. Every file goes to the verification desk as it does today. Bank details go to finance approval. "Send for review" once the minimum is in. The checklist shows what is still missing. | Nothing                 |
| Load board           | Open loads matched to the owner's truck types and lanes (declared lane, home city, or near the pickup), with route, truck type and date filters, return loads from where the owner's trucks are heading, and invitations at the top. Visible before KYC. Each shows the rate on offer (marked sample when the booking's price is sample).  | Nothing                 |
| Accept               | Accept at the shown rate, first come or by invitation; decline an invitation with a reason. Needs an active (verified) owner, not blocked for that shipper, with a truck of the right type whose papers are valid on the pickup date. The booking is locked, so two owners can never both win; the loser is told it is taken.              | Nothing                 |
| Assign, LR, POD      | Pick the truck and driver (same checks as the console), see the trip and the LR, upload the signed LR and the POD photos. The POD goes to the console's POD check.                                                                                                                                                                         | Nothing                 |
| Payments             | Per trip: agreed rate, advance, balance, waiting charge, deductions with reasons, TDS, and paid amounts with UTR and date, from the payables and payouts finance already keeps.                                                                                                                                                            | Nothing                 |
| Console              | Load board column on the dispatch desk: on or off per booking and the board rate. "Portal access" on a transporter. Offers accepted on the portal show as such; owner uploads show in the verification desk and POD check as they do now.                                                                                                  | Nothing                 |
| Load alerts          | Not built: needs the WhatsApp template (as the LR on WhatsApp).                                                                                                                                                                                                                                                                            | WhatsApp template       |
| Hiring charge (FR8)  | Not built: TruckBuck keeps the margin model until client question 12 is answered.                                                                                                                                                                                                                                                          | Decision                |

Database: one migration with rollback, staging only. RLS tests prove that an owner sees only their own trucks, drivers,
papers, trips and money; that shippers and staff cannot act as owners; that an unverified owner sees loads but cannot
accept; that the second acceptance of a load is refused; and that a completed trip's payment shows with its UTR.

#### Phase 6 build status (22 December 2026)

Built and on staging, except load alerts and the hiring charge, which wait on the client as planned. Every rate an
owner sees is marked sample.

- **Database** (`20261225090000_portal_truck_owners`, applied to staging only; rollback in `supabase/rollbacks/`):
  - Owner registration and joining. A number the team already has on a transporter cannot register by itself; staff
    give it portal access (`transporter_portal_access`) and the owner joins on sign-in.
  - Trucks, drivers, papers (to the verification desk), bank details (to finance approval) and "send for review".
  - The load board: open loads matched by truck type, declared lane, home city and return loads, with invitations
    first. Two new booking columns, `board_open` and `board_rate_paise`. A `load_board` setting per account (on by
    default, provisional).
  - Accepting locks the booking. The rate the owner saw is sent back and checked. Only an active owner with a ready
    truck of the right type can accept, and the first acceptance wins.
  - Assigning the truck and driver, the signed LR, the POD (source `owner`) and the owner's payables and payouts with
    TDS and UTR.
- **Edge Function** `trip-documents` (staging, version 2): the owner's LR PDF, signed files, and signed uploads for the
  signed LR, POD photos and KYC papers. Every lookup runs as the caller first.
- **Portal** (same app, chosen at sign-up with "Find loads for my truck"):
  - Registration with PAN, city, truck types and routes, or one tap to join when our team gave access.
  - Papers and bank: the checklist of what is missing, uploads with valid-until dates, bank details, and send for
    checking. New owners land here; verified owners land on the load board.
  - Trucks and drivers, each with their papers.
  - Find loads: filters, invitations, accept after confirming the rate, decline with a reason. Before verification the
    accept button is off and the page says why.
  - My trips: pick the truck and driver, download the LR, upload the signed LR and the POD, and see this trip's money.
  - Payments: due and paid totals, payments sent with TDS and UTR, and each trip's advance and balance.
  - Owners and shippers never see each other's pages.
- **Console**:
  - A "Truck owner load board" panel on the dispatch desk: on or off per booking, and the board rate (refused if it
    breaks the margin rule).
  - A "Truck owner portal" panel on a transporter: give a contact access, see who has signed in, remove access with a
    reason.
  - PODs show who sent them, including the truck owner portal.

Checks:

- The RLS test `portal_owner.sql` (new) passes on staging and rolls back, and nothing it made remains. It covers:
  - an owner sees only their own trucks, drivers, papers, trips and money;
  - shippers, staff and known numbers cannot act as owners;
  - an unverified owner sees loads but cannot accept;
  - the second acceptance of a load is refused;
  - a completed trip's payment shows with its UTR.
- A focused check of `portal_me` on staging gives the right next step for each kind of user.
- The Phase 3 to 5 RLS tests (`portal_booking`, `portal_trip`, `portal_payments`) were re-run in full on staging on
  23 December, after Phase 6. All pass, and no test users, accounts, areas or transporters remain.
- Owner files, signed out only (23 December): the live `trip-documents` function answers 401 without a valid login,
  and its three buckets are private, limited to 10 MB and to PDF or photos.
- Owner files with a real login (23 December, staging, calling the same endpoints as the portal): KYC papers, the LR
  PDF, the signed LR and the POD upload and download, and each uploaded trip file comes back identical. Refused: another
  owner's truck, trip and files, a web page as a file, reusing an upload link, and uploads at the wrong trip stage.
- The security advisor shows no Phase 6 function callable without signing in, and the new table is not flagged.
- Typecheck is clean across the repo; ESLint is clean for the portal and the console.
- Tests pass: portal 62, console 138. The portal and console build.
- In the browser, on local test data: an owner's sign-up, registration and the papers page. Landing new owners on
  Find loads instead of their papers was found and fixed there.

Not built yet:

- Load alerts (needs the WhatsApp template) and the hiring charge (needs the client's decision).
- Serving the owner side at its own address (`loads.truckbuck.in`): a deployment step.

Not proven yet:

- The rollback's dry run on staging did not run: its confirmation could not be shown (twice). A read-only check on
  23 December found all 44 functions it drops, no other function left using them (`portal_me` is restored by the
  rollback), no foreign keys to the dropped table, and, at that time, no owner PODs that would make it refuse.

Still to clean up on staging: the owner file test data in `truckbuck-sandbox` (login `owner-files@truckbuck.test`,
blocked; bookings TB-BK-000077 and TB-BK-000078; ids starting `0000f11e`; six files in the three buckets). Deleting it
needs a confirmation that could not be completed. The rollback refuses to run while its owner POD exists.

### Phase 7: FASTag, e-way bill and hardening

- **FASTag tracking** as another source in the trip timeline, through ULIP or a paid provider.
- Real KYC, RC lookup and bank name check in place of the mocks; e-way bill creation through a GST provider.
- Expand lanes as real trips accumulate. Lanes without real data stay out of Google.
- Security review, load test, video guides, and a pilot with real shippers and owners.

**Done when:** the pilot finishes with no critical bugs open.

#### Phase 7 build plan (23 December 2026)

Part A is built on staging, apart from item 1 (see "Phase 7 build status" below). Part B is built against mock providers in
part A, then switched on when the client picks a provider. Part C is the pilot, and needs people and real data.

**Part A: build now, on staging**

| Order | Item                    | What gets built                                                                                                                                                                                                                                                                                                                                                                                                           | Waits on the client for |
| ----- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| 1     | Open checks             | The Phase 6 rollback dry run, after removing the owner file test data.                                                                                                                                                                                                                                                                                                                                                    | Nothing                 |
| 2     | Tests in CI             | Playwright tests for the portal, which has none: a shipper books, pays and tracks; an owner joins, accepts and uploads. CI runs the RLS tests against a throwaway local database, as today they run only by hand.                                                                                                                                                                                                         | Nothing                 |
| 3     | FASTag tracking         | A new `fastag` source on trip events. A scheduled job asks the provider for toll crossings of trucks on active trips, stores each crossing once, and shows plaza and time in the console, portal and tracking link. Starts with a mock provider, off by default. Late crossings must not move the truck backwards: `app.ingest_trip_ping` overwrites the last position even when a ping is older, so this is fixed first. | Nothing                 |
| 4     | KYC and bank checks     | `kyc-check` already has one interface for GSTIN, PAN, RC, licence and bank name. Add timeouts, retries, a cost limit per day and a clear "provider down" state that leaves the manual review working. Mock results are labelled as mock on the desk, so nobody approves an owner on one.                                                                                                                                  | Nothing                 |
| 5     | E-way bill creation     | Today the number and PDF are typed in or uploaded. Add "create e-way bill" in the console: a check that every required field is present, a request to a mock GST provider, then number, validity and PDF saved on the trip. Covers a vehicle change, a cancellation and an expiry warning. Manual entry stays.                                                                                                            | Nothing                 |
| 6     | Security review         | Every function a signed-in or signed-out user can call, checked for one company or owner reaching another's data; file links; login and upload limits; the webhooks. Staging's advisor also shows `rls_auto_enable` callable signed out and leaked-password protection off.                                                                                                                                               | Nothing                 |
| 7     | Load test               | Search, quote, booking, load board and two owners racing for one load, on staging with made-up data. Targets agreed first; slow queries fixed.                                                                                                                                                                                                                                                                            | Expected daily volumes  |
| 8     | Guides and launch sheet | Step-by-step help pages for shippers and owners, scripts for the videos, and a launch and rollback checklist for production.                                                                                                                                                                                                                                                                                              | Nothing                 |

**Part B: switch on when the client decides**

| Item                | What is needed                                                                                                    |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| FASTag              | ULIP registration and agreement, or a paid provider (client question 13), and the truck owner's consent wording.  |
| KYC, RC, bank check | A provider, its contract and keys.                                                                                |
| E-way bill          | A GST provider and API access on the GSTIN that will create the bills. Depends on who issues the LR (question 9). |
| Videos              | Someone to record them, and approval of the scripts.                                                              |
| New lanes           | Real trips and rates. Until then prices stay marked sample and lanes without real data stay out of Google.        |

**Part C: pilot**

A small group of real shippers and owners on a few lanes, with daily bug review. It needs the pilot names, real lane
rates, SMS login (question 7), payment and cancellation terms (question 8), LR wording approval (question 9), and a
separate go-ahead for production, since everything so far is on staging only.

Database: separate migrations for FASTag and e-way bills, each with a rollback that is dry-run before the next starts.
RLS tests prove that a customer sees crossings only for their own trips, that no provider reply or key reaches the
portal, and that a repeated crossing is stored once.

#### Phase 7 build status (23 December 2026)

Part A is built on staging and not on production. No real provider is connected. FASTag tracking is off, and the KYC and
e-way bill functions answer "not switched on" until `KYC_PROVIDER` and `EWAY_PROVIDER` are set (`mock` on staging only).

What was built:

- **FASTag tracking:** toll crossings on the console, the portal and the tracking link, each stored once. A location that
  arrives late no longer moves a truck backwards.
- **KYC checks:** timeouts, a second try for lookups, a daily limit, a clear "provider down" answer, and practice results
  labelled as practice. Staff can no longer write a check result themselves.
- **E-way bill:** create, change the truck and cancel from the console, with an expiry warning. Manual entry stays.
  Sample bills are marked as not valid on the road.
- **Tests:** browser tests for the portal on phone and desktop, and a `Database` workflow that builds a throwaway
  database, runs every rules test and the six newest rollbacks.
- **Security review:** see SECURITY.md. No access to another company's data was found. Rights on 15 internal functions
  were tightened.
- **Help:** a Help page in the portal, [video scripts](video-scripts.md) and a [launch checklist](launch-checklist.md).
- The new browser tests found the booking page scrolling sideways on small phones. Fixed.

Load test (staging, 1,000 truck owners, 1,000 shippers, 20,000 bookings, all rolled back; one request at a time, timed
inside the database). The targets were not agreed with the client, and the volumes are our guess:

| Screen                                  | Time                           |
| --------------------------------------- | ------------------------------ |
| Truck matching on the dispatch desk     | 0.4 s, was 1.8 s before a fix  |
| Owner's Find loads, 500 open loads      | 0.4 s                          |
| Dispatch queue, trip board, search      | under 0.1 s                    |
| Customer's bookings and trip page       | under 0.1 s                    |
| City list over the internet, 10 at once | middle 64 ms, slowest 5% 0.8 s |

Checks: `trip_fastag`, `eway_bill`, `ops_directory`, `portal_trip` and `ops_dispatch` rules tests pass on staging. The
dispatch and trip control tests expected messages to be queued; they are now held until a template is approved, so the
tests accept both.

Not proven yet:

- The `Database` workflow has never run: it needs a push to GitHub. No Phase 7 rollback has been run anywhere.
- `portal_booking`, `portal_payments`, `portal_owner` and the other console rules tests were not re-run after the last
  Phase 7 migrations. The corrected line in `ops_trip_control` has not been run either.
- Two owners accepting the same load at the same moment. The booking is locked and the second acceptance is refused when
  they come one after the other, but a true race was not run.
- Quotes and booking were not part of the load test.
- A signed-in call to the live KYC and e-way bill functions, which needs the staging provider secrets.
- Item 1, the Phase 6 rollback dry run: still waiting for the owner file test data to be removed.

#### Part C1: pilot tools (23 December 2026)

Part B and the pilot itself wait on the client, but the software the pilot needs does not. This part builds it.

| Need                        | What was built                                                                                                                                                     |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Only the pilot group joins  | A switch on the console's new Pilot page, off by default. When on, only invited numbers can register a company or trucks. People who already have access keep it.  |
| Only the pilot lanes booked | Lanes listed on the same page, one way each. Other lanes give no price and cannot be booked online. With no lanes listed, every lane works.                        |
| Users can say what is wrong | "Report a problem" on the portal's Help page, for signed-in customers and truck owners. It stores the page they came from and their browser. Ten a day per person. |
| Daily bug review            | The Pilot page lists reports, critical first, with a count of open critical ones. Only a team lead can close or downgrade a critical one, and must say why.        |

Only Super Admins and others with the right to edit settings can change the limits, always with a reason. Inviting a
number sends no message. Team invitations and access given by staff work whether or not the number is on the list.

Checks: the `pilot_tools` rules test passes on staging. The rollback has not been run; only its rewrite of the three
changed functions was checked.

### Phase 8: The portal as a phone app

**Goal:** customers and truck owners keep TruckBuck on their home screen, hear about changes without opening it, and send
papers with the phone's camera.

#### Phase 8 build plan (23 December 2026)

FR8 has two store apps. TruckBuck's native app is a separate project, so this phase makes the portal itself installable
from the browser. It uses the same login and pages. A native app can later use the same message queue with its own sender.

| Need             | What gets built                                                                                                                                                                                                 |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Install          | App name, icons, an offline page and an "App and alerts" page with an install button, or the steps on an iPhone. No booking data is kept on the phone.                                                          |
| Alerts, customer | Booking confirmed, truck assigned, truck at pickup, loaded, truck at drop, unloaded, invoice ready, cancelled. Trip alerts go to owners and bookers, invoice alerts to owners and accounts users.               |
| Alerts, owner    | Load offered, truck confirmed on a trip, trip cancelled, POD accepted, payment sent.                                                                                                                            |
| Privacy          | An alert shows the booking number and what happened, never an amount, address, name or phone number, as it can appear on a locked screen. Signing out stops alerts on that phone.                               |
| Camera           | "Take a photo" next to each owner upload. Large photos are made smaller before sending, for weak signal.                                                                                                        |
| Sending          | A queue in the database and a `push-send` function run by the scheduler. It sends only to the known push services of Chrome, Firefox, Edge and Safari. Off until the keys are set and the `push` setting is on. |

Not in this phase: finding a paper's edges in a photo, alerts for every new load on a lane, and store listings.

#### Phase 8 build status (23 December 2026)

Built on staging, not on production. Alerts are off: they need keys and the setting below.

- **Install:** app name, icons, offline page and the "App and alerts" page, linked at the bottom of every page. The phone
  keeps only the offline page, no bookings.
- **Alerts:** the queue, the triggers and the `push-send` function, which runs every minute when something waits. Three
  tries, and nothing older than six hours is sent.
- **Camera:** "Take a photo" on the owner's papers, signed LR and POD. Photos over 1.5 MB are made smaller first.

To switch alerts on for staging:

1. Make a key pair with `npx web-push generate-vapid-keys`. Keep the private key out of chat and out of the repository.
2. Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` contact) as Edge Function secrets.
3. Build the portal with `VITE_PUSH_PUBLIC_KEY` set to the public key.
4. Store the function's address in the vault as `push_send_url`. It uses the existing `comms_cron_secret`.
5. Set `push` to `{"enabled": true}` in the settings.

Checks: the `portal_push` rules test passes on staging. The built portal was tried in Edge: the app details are valid, the
offline page shows, and a test alert appears with a link only to our own pages.

Not proven yet:

- A real alert from `push-send` to a phone, which needs the keys. Encryption and delivery have not run at all.
- Installing and taking photos on a real Android phone or iPhone. iPhones need the home screen app for alerts.
- The payment sent and POD accepted alerts: they are built, but the rules test does not cover them.
- The rollback has not been run.

### Phase 9: FR8's choices, group 1

**Goal.** The decisions of 23 December 2026 ([app-team-sync.md](app-team-sync.md), section 7) that do not wait for the client.
The hiring charge is not in this group. The client replaced it with an open 5% commission on 26 December (Phase 10).

**Status.** Built. Migration `20270104090000_fr8_alignment.sql` was applied to **staging only** on 23 December 2026. The new rules
test `fr8_alignment.sql` passed there, as did checks of the changed parts of booking, cancellation, invoices, owner access and
top-up, and a trial of the rollback; all were rolled back. The older rules tests that were edited have not been run in full: the
`Database` workflow does that when the branch is pushed.

| Part          | What changes                                                                                                                                                                                                                                                                                       |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Trucks        | FR8's eleven types, nine of them new, each with our own sample rate card. The six types FR8 does not offer are hidden, not deleted: old bookings and trucks keep them. Owners cannot add a truck of a hidden type. Old website truck pages redirect to `/trucks`                                   |
| Cancellation  | Free until a truck is on its way. Then the kilometres travelled since it was assigned, both ways, at a rate by truck class, plus halting; never more than the fare. Not online once loaded. Distance is a straight line between the truck's locations; with no location, a sample 25 km is counted |
| Halting       | By started day after the free hours, rising over the first three days, by truck class                                                                                                                                                                                                              |
| Wallet        | Refunds only. The portal no longer offers "Add money" and the database refuses it. Money already in a wallet can still be used or refunded                                                                                                                                                         |
| No credit     | Staff bookings get no credit days, invoices are due after 7 days (sample), and the panel no longer shows credit terms. A credit hold still blocks a customer                                                                                                                                       |
| Both roles    | One number can book trucks and run its own, with a switch in the header. A person who books for a company never sees or takes that company's loads as a truck owner, because they would see both prices                                                                                            |
| Referral code | Optional when a truck owner signs up, shown on the transporter's record. No reward                                                                                                                                                                                                                 |

The amounts are in two settings per account, `trip_charges` and `customer_credit`, both marked sample.

### Phase 10: Client requirements of 26 December 2026

**Goal.** Build what the client asked for on 26 December: [client-requirements-2026-12-26.md](client-requirements-2026-12-26.md), which also
holds the open questions (numbered there). Target: launch in February 2027.

**Status.** Planned, not started.

| Group           | What gets built                                                                                                                                                                                                                                                                                                                                                                                                                                                | Waits on                                      |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| A. Commission   | An open 5% commission as a setting, worked out in the database in place of 88%. The load board, offers and trucker payments show the fare, the commission and what the trucker receives; the staff panel uses the same numbers. The 1% completion incentive as its own payable once the POD is accepted. The rule that owner functions never return the customer's fare changes on purpose, with its tests and `SECURITY.md`; the customer's name stays hidden | Nothing                                       |
| B. Papers       | Aadhaar required for truckers (the bank passbook upload is already built and required). PAN or GSTIN required for customers at sign-up, and asked of existing customers at their next booking                                                                                                                                                                                                                                                                  | Nothing                                       |
| C. Full payment | One full online payment per booking, the load shown to truckers only once it is paid, and refunds on cancellation or no truck. Built in test mode first, then the HDFC adapter with signed results                                                                                                                                                                                                                                                             | Question 4; HDFC account for the real adapter |
| D. GST switch   | One setting for "not registered": no GST added to quotes or payments and no GST invoice until it is turned on                                                                                                                                                                                                                                                                                                                                                  | Question 7 (CA)                               |
| E. Login codes  | WhatsApp first, then SMS by textbee.in, and new wording on the portal                                                                                                                                                                                                                                                                                                                                                                                          | App team; WhatsApp and textbee.in access      |
| F. Referral     | Driver login, a code for each person, ₹10 once the referred driver is verified, and a trucker wallet with withdrawals through finance                                                                                                                                                                                                                                                                                                                          | Questions 5, 9 and 10; app team               |
| G. Launch data  | Import the rate sheet and remove the sample marks, all-India cities, support contacts, brand files, staff accounts                                                                                                                                                                                                                                                                                                                                             | XLU rate sheet; client                        |

**Order.** A and B can start now. C and D follow together, because both change what the customer
pays. E and G run alongside. F is the largest group and is not needed for the first booking, so it goes last.

**Main risks to February.** The HDFC account, GST registration and WhatsApp template are outside approvals that have not been confirmed as started.

### After the web

The native mobile app is a separate project. It can reuse the same login, functions, rate engine and the alert queue from Phase 8.
What the app team has built, where it clashes with the portal and what is still to be agreed: [app-team-sync.md](app-team-sync.md).

---

## 5. What we need from the client

Questions 2, 6, 11 and 12 were answered on 23 December 2026, and 8 and 10 in part: FR8's truck list only, online booking on top of
agents, one portal with both roles, a hiring charge, FR8's terms and charging method, and a refunds-only wallet. Details and what is
still open: [app-team-sync.md, section 7](app-team-sync.md#7-decisions-taken-on-23-december-2026). What is built so far: Phase 9.

**Updated on 26 December 2026.** The client answered 7, 8, 10 and 12 further and changed the payment terms, TruckBuck's income and the wallet:
[client-requirements-2026-12-26.md](client-requirements-2026-12-26.md). The work is Phase 10. Where the two differ, the newer document wins.

**Blocks Phase 1 or 2**

1. Past trip records, for as many months as exist. Without them, "past rates" has nothing real to show.
2. Final truck list. Do we drop refrigerated and mini trucks, which FR8 does not offer?
3. Lane list and rate card. Are displayed prices with or without GST?
4. Company legal name, address, CIN or GSTIN, support phone and WhatsApp number.
5. Agreement that we copy FR8's features and flow, not its brand, text, prices or numbers (section 2).

**Blocks Phase 3 to 5**

6. Does FR8 parity replace BRD v2.0's agent-assisted model, or sit on top of it? This plan assumes **on top**: customers can book
   themselves, and phone and WhatsApp booking stay.
7. SMS provider with DLT registration, for OTP.
8. Payment terms, halting charges, cancellation charges and refund time.
9. **Who issues the LR.** FR8's site says it is auto-generated, while its terms tell customers to issue it and not name FR8 as
   consignor or consignee. The answer affects GST treatment and liability, so the CA and lawyer must decide.
10. Wallet: is it wanted, which bank or payment provider, and legal advice on holding customer money.

**Blocks Phase 6 and 7**

11. One portal with two roles (this plan, and the PDF says one app is a TruckBuck strength), or two separate ones like FR8?
12. Is TruckBuck's income a margin on the fare, or a hiring charge to the owner like FR8?
13. ULIP registration and agreement, or a paid FASTag data provider.

## 6. Main risks

| Risk                                                                        | What we do about it                                                                      |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Too few past trips, so the rates look empty or wrong                        | Import history first; label estimates clearly; launch only lanes with real data          |
| Portal users reach staff data, as both share one database                   | Separate identity, dedicated functions, permission check before the first customer login |
| Online rates move while agents quote something else                         | One rate function for site, portal and console                                           |
| Copyright or false-claim complaint from FR8, which is also based in Chennai | Section 2, and the claims ledger                                                         |
| Outside approvals hold up finished work (SMS, WhatsApp, payments, ULIP)     | Start all of them in Phase 0; keep mock providers until then                             |

## 7. Recommended first step

Build Phase 1 while the client answers section 5. The import, rate function, search and results screens can be built and tested on
staging with clearly marked sample data, then switched to real trips when they arrive.

## Sources

- FR8: [home](https://www.fr8.in/), [lane page](https://www.fr8.in/transport-service/chennai-transport-service/chennai-to-coimbatore/),
  [freight calculator](https://www.fr8.in/freight-calculator/), [online booking](https://www.fr8.in/online-truck-booking/),
  [truck owner page](https://www.fr8.in/loads-app/), [customer terms](https://www.fr8.in/terms/),
  [truck owner terms](https://www.fr8.in/load-terms/)
- ULIP and FASTag access: [Press Information Bureau](https://pib.gov.in/PressReleasePage.aspx?PRID=1910298),
  [ITLN on Intugine's integration](https://itln.in/supply-chain/logistics-tech-platform-intugine-integrates-with-ulip-1346517)
  (from search summaries; confirm current terms with ULIP)
- Client PDF: _Digital Freight & Trucking Platforms: Competitive Product & UX Documentation_, December 2026
