# Ops Console: Phase 4 report (booking desk)

Client phase document: **Phase 4 — Booking desk**. Builds on [phase-3.md](phase-3.md). Access
rules: [SECURITY.md §1b](../../SECURITY.md#1b-ops-console-appsadmin). Everything that needs a
person (keys, providers, decisions) is in
[manual-inputs-and-follow-ups.md](manual-inputs-and-follow-ups.md).

## Decisions taken at the start

| Question                   | Decision                                                                                                                                                                                    |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where the fare is computed | On the server. The `fare-quote` Edge Function runs the same `priceQuote` engine as the marketing site and saves the quote. Staff can't insert or change quote amounts.                      |
| Maps                       | Google Places (New) and Routes with a server key (`GOOGLE_MAPS_API_KEY`). Without the key: places from `service_areas`, distance = straight line × 1.3, shown as "approximate" on the desk. |
| Undecided business rules   | Provisional Settings values (below), editable per account. The code reads them; nothing is hard-coded.                                                                                      |
| Quote delivery             | A PDF (stored privately, opened through a 10-minute link) plus a queued `quote_sent` WhatsApp message. Sending happens in Phase 7.                                                          |

Provisional settings (seeded for existing accounts; built-in defaults for new ones):

| Setting                         | Value now                                                                        |
| ------------------------------- | -------------------------------------------------------------------------------- |
| `fare_adjust_limits`            | shipper_agent 5 %, team_lead 10 %, ops_manager 20 %, super_admin 100 %; others 0 |
| `target_cost_pct`               | 88 (target truck cost = 88 % of the fare, unless a contract rate sets it)        |
| `quote_valid_hours`             | 24                                                                               |
| `enquiry_first_contact_minutes` | 15 (from Phase 2)                                                                |

## Acceptance criteria

| Criterion                                                                      | How it is met                                                                                                                                                                                                                                                           | Checked by                                                |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| A repeat shipper booked in under 60 s, a new one in under 120 s, keyboard only | Desk in call order with the focus on the phone. A known number picks the shipper; a new one is created inline (name, city, Enter). Saved addresses come first in the place search; arrow keys and Enter pick. `Ctrl+Enter` confirms.                                    | `phase4.spec.ts` (timed), `phase4.test.tsx`               |
| A fare below the floor can't be saved without an approval record               | `app.check_quote_fare` runs in `ops_create_booking` and `ops_prepare_quote_send`: below `ceil(suggested × (100 − limit) / 100)` needs an approved `approval_requests` row for that quote with `requested_fare ≤ fare`, decided by someone else with `bookings.approve`. | `ops_booking_desk.sql` §1–2, `phase4.spec.ts`, unit tests |
| Every booking shows its full timeline from enquiry to now                      | `ops_booking_timeline`: enquiry, quote priced and sent, approvals, status changes from the audit log, calls and messages. Shown on the booking page.                                                                                                                    | `ops_booking_desk.sql` §5, unit tests                     |

## What was built

**Database:** `20261206090000_ops_booking_desk` (rollback in `supabase/rollbacks/`).

- Quote columns for the server price (suggested fare, GST, distance and its source, places,
  contract rate, PDF path, sent time). Staff lose insert / update on `quotes`; the function saves
  through `ops_save_quote_as` (service role only), which records the agent as the author.
- `ops_quote_inputs` (rate card, contract rate, target %, fare limit for the caller).
- Fare floor by role, `approval_requests` with maker-checker, `ops_request_fare_approval` /
  `ops_decide_fare_approval` with notifications both ways.
- Enquiries: round robin on insert to an available shipper agent (least recently assigned), the
  first-contact deadline, `ops_claim_enquiry` (taking someone else's or releasing it needs
  `bookings.approve`).
- `ops_create_booking`: 1–20 trucks from one quote (linked to the first), two stops each, the
  confirmation (`call` with a recording reference, `whatsapp` or `link`), target cost, quote
  accepted, enquiry converted, the confirming interaction logged.
- `ops_prepare_quote_send`, private bucket `quote-pdfs`, draft `quote_sent` templates (en, hi, ta).
- `ops_cancel_booking` (reason + cancellation charge), `ops_booking_timeline`, `ops_shipper_context`.

**Edge Functions:** `fare-quote` (autocomplete, place details, price and save) and `quote-pdf`
(marks the quote sent, queues WhatsApp, draws the PDF, returns a 10-minute link). The pricing
engine is copied into `supabase/functions/_shared/pricing` by `scripts/sync-function-pricing.mjs`;
a unit test fails if the copy drifts from `packages/pricing`.

**Console** (`apps/admin`):

- **Enquiries** (`g e`): inbox with Mine / Team queue / All open, first-contact countdown (red when
  overdue), take / release / contacted / lost with a reason, new enquiry from a call
  (`i`), Book (`Enter`). Keys: `j` / `k`, `m`, `u`, `x`, `l`. The old table is under "Full list".
- **New booking** (`n`): shipper (phone lookup or inline create), pickup and drop (saved addresses,
  then places), address lines for the driver, pickup time (IST), truck, material / weight /
  packages, loading and unloading, payment terms (from the shipper's credit terms), number of
  trucks, instructions. Fare panel: suggested (or contract) fare, the agent's floor, target truck
  cost, margin, GST, total, distance and transit time. Below the floor: request approval with a
  reason; the panel refreshes every 10 s until decided. Send quote (PDF + WhatsApp) or confirm.
  Side panel: status, credit, dues, notes, recent bookings (Book again), usual transporters.
  `?enquiry=` prefills from an enquiry, `?from=` books again (all but the date), `?quote=`
  restores a draft (the link in the approval notification).
- **Fare approvals** (`/bookings/approvals`, `bookings.approve`): approve, or reject with a note.
- **Board** (`/bookings/board`): Kanban by state, filters (truck, pickup dates, SLA breached),
  red past the state's SLA, amber within 30 minutes. The Bookings list stays as the table view.
- **Booking page:** Timeline panel, Book again, Cancel with a reason and a charge.

## How to run and test

```powershell
npx -y pnpm@12.16.1 --filter @truckbuck/admin dev
```

```powershell
npx -y pnpm@12.16.1 --filter @truckbuck/admin test
```

```powershell
npx -y pnpm@12.16.1 --filter @truckbuck/admin exec playwright test e2e/phase4.spec.ts
```

- Unit and component tests: 52 in `apps/admin` (10 new in `src/app/phase4.test.tsx`: IST
  helpers, inbox and take, keyboard booking of a repeat shipper, below-floor block and approval
  request, send quote, approvals screen and its permission, timeline and cancel with charge,
  board SLA colour). Pricing: 44 (including the copy drift check). Lint, typecheck, Prettier and
  `lint:colors` clean.
- RLS tests: `supabase/tests/rls/ops_booking_desk.sql` (new, 5 sections) passes.
- E2E: `e2e/phase4.spec.ts` (new shipper < 120 s, repeat < 60 s, below-floor approval by the ops
  manager). Passes against the sandbox: the bookings took about 5 s and 4 s. Full suite: 14 of 14
  pass (needs `E2E_STAFF_PASSWORD`). Each run adds an "E2E Desk …" shipper and bookings.
- Supabase advisors: only the expected warnings (31 permission-checked `ops_*` functions, 9 of
  them new; leaked password protection off). `ops_save_quote_as` is not callable by staff.

## Open TODOs

See [manual-inputs-and-follow-ups.md §3](manual-inputs-and-follow-ups.md#3-follow-ups-known-gaps-by-phase-that-should-close-them).
The main ones: the Maps key, confirming the provisional fare limits and target %, approving the
`quote_sent` wording, sending WhatsApp (Phase 7), Indian-script fonts in the PDF, and
redeploying the live console.

## Notes

- Supabase's migration history shows five entries for this phase (the migration, three fixes and
  the column grants found by the E2E run: staff could not read the new quote and booking columns); the repository has them folded into one file with the same end state.
- The deployed Edge Function copies have comments stripped; the repository is the source.

## Decisions needed (client)

1. Fare adjustment limit per role and the target truck cost % (provisional now).
2. Quote validity (24 h now).
3. Wording of the `quote_sent` WhatsApp message (en, hi, ta).
4. Cancellation charges policy (the desk records any amount; billing is Phase 9).
5. The remaining Phase 4 decisions in the follow-ups note (commission, payment terms, GST, providers).
