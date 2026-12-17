# Ops Console: Phase 6 report (trip control tower, exceptions, POD)

Client phase document: **Phase 6 — Trip control tower, exceptions and POD**. Builds on
[phase-5.md](phase-5.md). Access rules: [SECURITY.md §1b](../../SECURITY.md#1b-ops-console-appsadmin).
Everything that needs a person (keys, providers, decisions) is in
[manual-inputs-and-follow-ups.md](manual-inputs-and-follow-ups.md).

This is the last phase before the go-live gate: one real shipper booking handled from call to POD
inside the console. It is the first phase built and tested on the **staging** Supabase project
(`dixpimxxwbuvvsfurofj`) before production.

## Decisions taken at the start

| Question               | Decision                                                                                                                                                                                   |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| How trips are followed | Mostly agent check-calls (most drivers won't use an app). Driver WhatsApp replies and GPS pings have database entry points now (`app.ingest_driver_message`, `app.ingest_trip_ping`).      |
| Map                    | Behind an adapter (`src/lib/map/`). Leaflet with OpenStreetMap tiles now, lazy-loaded; Google Maps becomes a second provider once a browser key exists. `VITE_MAP_PROVIDER=none` hides it. |
| Public tracking page   | On the marketing site, `truckbuck.in/track/<token>`. Only a SHA-256 hash of the token is stored; the page shows no phone numbers or prices.                                                |
| Detention              | Free hours 3 at pickup and 3 at drop, rate 0 (provisional). Minutes are computed now; finance charges them in Phase 9.                                                                     |
| Check-call rules       | 1 h before pickup; at the expected loading end (`loading_hours`, 3); every `check_call_interval_hours` (4) in transit; 2 h before ETA. Overdue after the interval plus 30 min grace.       |
| POD                    | Files in a private bucket; maker-checker: the person who submitted a POD can't verify it, and verifying needs `trips.approve`.                                                             |

## Acceptance criteria

| Criterion                                              | How it is met                                                                                                                                                                                | Checked by                                     |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Every active trip is on the board with its last update | `ops_trip_board` returns all running trips with state, last update and source, ETA, delay risk and the masked driver phone; the board groups them into lanes with an **Overdue** lane first. | `phase6.test.tsx`, `ops_trip_control.sql`      |
| No trip goes silent                                    | `app.run_trip_sweep` (pg_cron, every 5 min) creates due check-calls by rule (idempotent: unique `(trip, rule, due_at)`), flags trips with no update past the interval plus grace as overdue. | `ops_trip_control.sql` (sweep run twice)       |
| Exceptions have an owner, SLA and playbook             | 9 playbooks with severity, SLA, checklist and shipper template. Breakdown, accident and wrong address stop the trip (booking → `exception`); only `trips.approve` resolves and resumes it.   | `phase6.spec.ts`, `phase6.test.tsx`, RLS test  |
| POD is verified by someone else                        | `ops_submit_pod` moves the booking to `pod_collected`; `ops_verify_pod` refuses the submitter and needs `trips.approve`; verified → `pod_verified` and the delivery message is queued.       | `phase6.spec.ts`, RLS test                     |
| The shipper can follow the trip without calling        | Tokenised link (7 days, revocable, views counted); `site_tracking_view` returns ref, cities, state, last city, ETA, vehicle and masked driver, nothing else.                                 | RLS test (no phone or price), `phase6.spec.ts` |

## What was built

**Database:** `20261208090000_ops_trip_control` (rollback in `supabase/rollbacks/`).

- Settings (provisional): `detention_free_hours`, `detention_rate_paise_per_hour`,
  `loading_hours`, `overdue_grace_minutes`, `tracking_link_days`, `shipper_transit_update_hour`.
- Trip columns: owner, next check due, overdue, last source, reached / loaded / unloaded times,
  detention minutes.
- `exception_playbooks` (9 types), `trip_exceptions` (owner, SLA due time, checklist state,
  resolution; `ticket_id` for Phase 8), `tracking_links` (hash only), `pod_files` and the private
  bucket `pod-files` (upload-only for staff).
- Functions (permission-checked, audited): `ops_trip_board`, `ops_trip_detail`, `ops_update_trip`
  (check-call outcome, move, location, ETA, issue, driver-reply review), `ops_claim_trip`,
  `ops_reschedule_check_call`, `ops_raise_exception`, `ops_update_exception`,
  `ops_resolve_exception`, `ops_submit_pod`, `ops_verify_pod`, `ops_pods_to_verify`,
  `ops_pod_file_access`, `ops_create_tracking_link`, `ops_revoke_tracking_link`; for the site,
  `site_tracking_view(p_secret, p_token)`.
- Service-role only: `app.ingest_trip_ping`, `app.parse_driver_reply` (1–5 and en/hi/ta words,
  with a confidence; low confidence goes to review), `app.ingest_driver_message`,
  `app.run_trip_sweep`, `app.detention_minutes`.
- Sweep `ops-trip-sweep` every 5 minutes: check-calls, overdue flag, detention events, delay risk
  (high risk raises a `delay` exception), daily in-transit shipper update.
- Draft templates (en, hi, ta): `trip_reached_pickup`, `trip_loaded`, `trip_in_transit_daily`,
  `trip_reached_drop`, `trip_delivered_pod`, `delay_notice`, `trip_tracking_link`.
- Edge Function `document-url` also signs POD files (`{pod_file_id}`), with a REVEAL audit row.

**Console** (`apps/admin`):

- **Trips** (`/trips`, replaces "coming in 6"): views **Board**, **Map** and **My check-calls**
  (`?view=`); `?booking=` selects a trip. Board lanes: Overdue, Exception, To pickup, At pickup,
  Loaded, In transit, At drop, POD pending, POD to verify. Live through Realtime on `trips` and
  `check_calls`, with a 30 s refetch as fallback.
- **Keyboard:** `j` / `k` move, `Enter` opens the booking, `c` check-call, `e` exception, `p` POD.
  Listed under "Trips" in the shortcuts dialog.
- **Check-call form:** outcome, source (call, WhatsApp, GPS…), allowed next state only, location,
  new ETA (IST), notify shipper, and an issue that raises an exception in the same save.
- **Trip panel:** take / release the trip, next check-call (reschedule), detention timers,
  exceptions with the playbook checklist, POD (upload, then verify or reject), tracking link
  (create, copy once, revoke), timeline with source badges and driver-reply review.
- **Map:** trips with a position as markers coloured by risk; the rest in a "No position yet"
  list with their last city.
- **Approvals:** a "PODs to verify" table for `trips.approve`.
- **Booking page:** a "Trip" summary panel and "Open in trips"; trip moves are no longer offered
  on the booking page.

**Marketing site** (`apps/marketing`): `/track/[token]` with a state stepper, last city, ETA and
vehicle, in the shipper's language (en, or hi / ta once published). `noindex`, `no-store`,
`no-referrer`, rate limited to 30 views a minute per IP. An expired, revoked or cancelled link
shows a friendly message with the support number.

## How to run and test

```powershell
npx -y pnpm@12.16.1 --filter @truckbuck/admin test
```

```powershell
npx -y pnpm@12.16.1 --filter @truckbuck/admin exec playwright test e2e/phase6.spec.ts
```

- Unit and component tests: 68 in `apps/admin` (new `src/app/phase6.test.tsx`: lanes and my
  queue, allowed moves, POD open rule, formats, map coordinate split, check-call flow, breakdown
  that a trip agent can't resolve, POD submit then team-lead verify, tracking link, shortcuts).
- RLS tests: `supabase/tests/rls/ops_trip_control.sql` (6 sections) passes on staging.
- E2E: `e2e/phase6.spec.ts` (book and assign, check-calls through each state, breakdown resolved
  by a team lead, tracking link, POD submitted and verified by someone else). Needs
  `E2E_STAFF_PASSWORD`; set `E2E_MARKETING_URL` to also open the tracking page. Each run leaves an
  "E2E Trips …" shipper and a delivered booking in the sandbox.
- Supabase advisors on staging: only the expected warnings (58 permission-checked `ops_*`
  functions; leaked password protection off).
- Sweep: `ops-trip-sweep` runs every 5 minutes on staging and succeeds.

## Notes

- Staging shows three migration entries for this phase (the migration, a `clock_timestamp` fix in
  `ops_update_trip`, and the shipper language for the tracking page); the repository has one file
  with the same end state.
- "Mark reviewed" on a driver reply goes through `ops_update_trip`, which also closes the open
  check-call.
- Production: applied on 9 December 2026 after the staging run, as four migration entries
  (`ops_trip_control_1_settings_exceptions` to `_4_ingest_sweep_templates`) with the same end state
  as the repository file; every Phase 6 function matches staging line for line (comments aside).
  `document-url` v2 is deployed and `packages/types` is regenerated from production.

## Decisions needed (client)

1. Detention free hours and rate, and whether detention is charged to the shipper.
2. Check-call rules and interval, the overdue grace and loading time.
3. Exception playbooks: types, which stop the trip, SLAs and checklists.
4. Wording of the seven trip WhatsApp templates (en, hi, ta) and the Hindi and Tamil tracking page.
5. Tracking link lifetime (7 days) and whether it is sent automatically on loading.
6. Google Maps browser key, or a paid tile provider, before the map is used at scale.
