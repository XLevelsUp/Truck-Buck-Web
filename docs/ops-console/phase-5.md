# Ops Console: Phase 5 report (dispatch and matching)

Client phase document: **Phase 5 — Dispatch and matching**. Builds on [phase-4.md](phase-4.md).
Access rules: [SECURITY.md §1b](../../SECURITY.md#1b-ops-console-appsadmin). Everything that needs
a person (keys, providers, decisions) is in
[manual-inputs-and-follow-ups.md](manual-inputs-and-follow-ups.md).

## Decisions taken at the start

| Question                 | Decision                                                                                                                                                                                     |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Where matching runs      | In the database (`app.dispatch_candidates`), so the ranking, the offer check and the auto-cascade use the same rules. The desk reads it through `ops_dispatch_candidates` (`dispatch.view`). |
| Score                    | Out of 100, eight parts, each returned with its points and a plain-language reason (below). Missing history scores neutral, so new transporters are not buried.                              |
| Undecided business rules | Provisional Settings values, editable per account: batch size 3, minimum margin 8 %, home radius 150 km; offer timeout 30 min and escalation 4 h from Phase 1.                               |
| Messages                 | Offers, "load taken" and the shipper / driver confirmations are queued as WhatsApp templates in the driver's or contact's language (drafts in en, hi, ta). Sending is Phase 7.               |
| Spot / market fallback   | **Not built.** The brief puts it behind a flag; a spot truck has no approved documents, which the Phase 3 dispatch rules require. Listed as a decision in the follow-ups.                    |
| Counter above the margin | Reuses the Phase 4 approval requests (`counter_above_margin`), decided by someone else with `dispatch.approve` on the Approvals screen.                                                      |

### Eligibility and score

A transporter is a candidate when it is **active**, not merged, **not blocked** for this shipper
(`shipper_transporter_rules`), has **an available truck of the booking's type with valid documents
on the pickup date**, and **serves the lane**: a declared lane (`service_lanes`), past trips on the
lane, home city = pickup city, or home base within `dispatch_home_radius_km`.

| Part           | Points | How                                                                        |
| -------------- | -----: | -------------------------------------------------------------------------- |
| Lane history   |     25 | 5 points per past trip on the lane (max 5); a declared lane alone gives 10 |
| Acceptance     |     15 | % of answered offers accepted (neutral 50 %)                               |
| On time        |     15 | % of finished trips without a delay flag (neutral 80 %; real data Phase 6) |
| Rating         |     10 | rating out of 5 (neutral 3.5)                                              |
| Recent work    |     10 | last assignment within 7 / 30 / 90 days: 10 / 6 / 3                        |
| Free capacity  |     10 | share of the fleet not on a running trip                                   |
| Shipper's pick |     10 | preferred rule, or one of the shipper's three most used transporters       |
| Cost history   |      5 | average accepted rate at or below the target: 5, falling off above it      |

## Acceptance criteria

| Criterion                                                       | How it is met                                                                                                                                                                                                        | Checked by                                                     |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Concurrent accepts: only one succeeds                           | `app.accept_offer` locks the booking row, then refuses if the booking is no longer `offered` or has an accepted offer ("already assigned"); the unique index on accepted offers backs it up. The rest are withdrawn. | `phase5.spec.ts` (two users click at once), `ops_dispatch.sql` |
| Ranked candidates load in under 1 s, with the score explanation | One SQL call returns the ranked list with the breakdown; the desk shows it under each score.                                                                                                                         | `phase5.spec.ts` (request timed), unit tests                   |
| Time-to-assign and offers-per-assignment are captured           | `first_offered_at`, `accepted_at`, `assigned_at` on bookings, offers with batch and score snapshot; `ops_dispatch_metrics` reports both by day (IST) with the average margin.                                        | `ops_dispatch.sql` §5                                          |

## What was built

**Database:** `20261207090000_ops_dispatch` (rollback in `supabase/rollbacks/`).

- Settings `offer_batch_size`, `min_margin_pct`, `dispatch_home_radius_km` (provisional).
- `shipper_transporter_rules` (preferred / blocked with a reason) used by matching.
- Booking timestamps (`first_offered_at`, `accepted_at`, `assigned_at`, `escalated_at`) and
  `auto_cascade`; offer score snapshot, batch, call outcome, call-back time, accepted rate. Staff
  lose insert and update on `booking_offers`.
- `ops_dispatch_queue`, `ops_dispatch_candidates`, `ops_booking_offers`, `ops_offer_booking`,
  `ops_record_offer_response` (accepted, declined with a reason, counter, no answer, call back),
  `ops_accept_counter`, `ops_request_counter_approval`, `ops_withdraw_offer`, `ops_assignable`,
  `ops_assign_truck` (trip row, truck on trip, confirmations queued), `ops_change_assignment`
  (reason, everyone told), `ops_dispatch_metrics`. `ops_decide_fare_approval` now decides counters
  too (`dispatch.approve`).
- `app.run_dispatch_sweep` every minute (pg_cron): expires offers, offers the next batch for
  bookings with auto-cascade on, alerts `dispatch.approve` holders when pickup is within
  `escalate_unassigned_hours` with no truck.
- Cancelling a booking frees its truck.
- Draft templates `load_offer`, `load_taken`, `truck_assigned`, `truck_changed`, `driver_assigned`,
  `driver_changed` (en, hi, ta).

**Console** (`apps/admin`):

- **Dispatch** (`g p`): the queue on the left (pickup soonest first, time to pickup amber within
  4 h and red when late, fare and target, offers open, escalated in red); the selected booking on
  the right with:
  - **Candidates**: score bar, the eight-part explanation, lane, trucks ready, acceptance and
    on-time %, masked phone, offer status. Tick, set the rate (defaults to the target cost), pick
    WhatsApp or call list, optional auto-cascade, `o` to offer.
  - **Offers**: Accepted, Declined (reason), Counter (amount), No answer, Call back (time, IST),
    Withdraw (reason). A counter inside the margin is accepted directly; above it, "Ask approval".
  - **Assign**: the transporter's trucks and drivers, unusable ones disabled with the reason
    (other type, documents, licence), optional ETA.
  - **Truck and driver** after assignment: change with a reason.
  - `?booking=` opens a booking (notifications, approvals, the booking page). `j` / `k` move.
- **Approvals** (`/bookings/approvals`): fares (`bookings.approve`) and counter offers
  (`dispatch.approve`).
- **Booking page:** "Open in dispatch" / "Change truck (dispatch)"; the offer, accept and assign
  moves are no longer offered there.

## How to run and test

```powershell
npx -y pnpm@12.16.1 --filter @truckbuck/admin test
```

```powershell
npx -y pnpm@12.16.1 --filter @truckbuck/admin exec playwright test e2e/phase5.spec.ts
```

- Unit and component tests: 58 in `apps/admin` (6 new in `src/app/phase5.test.tsx`: time to
  pickup, queue and explained candidates, offer by keyboard then accept and assign with disabled
  invalid trucks and drivers, decline needs a reason, counter above the margin approved by a team
  lead, shipper agent can't offer).
- RLS tests: `supabase/tests/rls/ops_dispatch.sql` (new, 5 sections) passes.
- E2E: `e2e/phase5.spec.ts` (book, candidates under 1 s with the explanation, offer to two, two
  dispatchers accept at once, assign, cancel). Needs `E2E_STAFF_PASSWORD` and
  `supabase/seed/ops_dispatch_sandbox.sql`. Each run adds an "E2E Dispatch …" shipper and a
  cancelled booking.
- Supabase advisors: only the expected warnings (43 permission-checked `ops_*` functions, 12 of
  them new; leaked password protection off). The sweep and ranking helpers are not callable by
  staff.

## Notes

- Supabase's migration history shows three entries for this phase (the migration, the truck
  release on cancel and a fix for the generated margin column); the repository has them in one
  file with the same end state.
- The sandbox seed `ops_dispatch_sandbox.sql` was applied to the live sandbox account.

## Decisions needed (client)

1. Minimum margin for counter offers (8 % now), offer batch size (3), home radius (150 km),
   offer timeout (30 min) and escalation (4 h).
2. Score weights (table above) and whether any part should be dropped or added.
3. Spot / market fallback: allowed or not, and what a spot truck must show.
4. Wording of the six dispatch WhatsApp templates (en, hi, ta).
5. Real transporter lanes for the pilot.
