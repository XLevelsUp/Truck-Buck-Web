# Ops Console: manual inputs and follow-ups

A running list of what the console needs from people (accounts, keys, decisions) and the
known points to come back to. Updated at the end of each phase. Last update: Phase 7
(communication hub), 16 December 2026.

## 1. Manual inputs needed

### Accounts, keys and providers

| Input                                       | Where it goes                                                                                                                                                                                        | Until then                                                                                                                                               |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| KYC provider (GSTIN, PAN, RC, licence)      | New provider in `supabase/functions/kyc-check`; secret `KYC_PROVIDER` plus the provider's own keys as Edge Function secrets                                                                          | `mock` provider: deterministic results (numbers ending `0000` fail; a holder name containing "mismatch" mismatches). Not real checks.                    |
| Penny-drop (bank account) provider          | Same function, `bankAccount` method                                                                                                                                                                  | Mock. Finance must not rely on the "verified" badge in production.                                                                                       |
| WhatsApp Business (Meta) account and number | Edge Function secrets `WHATSAPP_PROVIDER=meta`, `WHATSAPP_CLOUD_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN`; the number id also in `private.whatsapp_numbers` | Mock. Real accounts see "Not sent: no WhatsApp provider is connected yet".                                                                               |
| WhatsApp webhook                            | Register `https://<project>.supabase.co/functions/v1/whatsapp-webhook` in Meta's dashboard with the verify token; subscribe to `messages`                                                            | No real replies or delivery statuses arrive.                                                                                                             |
| `COMMS_ALLOWLIST` (staging only)            | Edge Function secret: your own test numbers, comma-separated, as `+91…`                                                                                                                              | Set it **before** connecting Meta on staging, which holds copies of real contacts.                                                                       |
| SMS provider and DLT registration           | An adapter in `supabase/functions/_shared/comms/providers.ts`; the DLT template id is recorded when a text is approved                                                                               | Mock. Seven SMS drafts exist (en, hi, ta).                                                                                                               |
| Telephony provider                          | An adapter in `supabase/functions/_shared/comms/telephony.ts`; `TELEPHONY_PROVIDER`; its webhook points to `telephony-webhook`                                                                       | Mock: calls are simulated. Do not set calling numbers for live staff until this is done.                                                                 |
| Agents' calling numbers                     | Staff screen, per person (ops manager)                                                                                                                                                               | Without one, that agent cannot place calls.                                                                                                              |
| Template approval (all 16 messages)         | Client agrees the wording in Settings > Message templates, then Meta (and DLT for SMS) approves; record the approval and the provider name there                                                     | Drafts. Meta refuses to send them.                                                                                                                       |
| Supabase Auth: leaked password protection   | Supabase dashboard > Authentication > Passwords                                                                                                                                                      | Off (advisor warning).                                                                                                                                   |
| Google Maps server key                      | Edge Function secret `GOOGLE_MAPS_API_KEY` (Places API (New) and Routes API enabled; no browser key needed)                                                                                          | The booking desk uses the service-area list and straight-line × 1.3 distance, marked "approximate" on the fare panel.                                    |
| Google Maps browser key (map view)          | A Google provider in `apps/admin/src/lib/map/`, `VITE_MAP_PROVIDER=google`, key restricted to the console origins                                                                                    | Leaflet with OpenStreetMap tiles. OSM's tile policy allows light use only: move to Google or a paid tile provider before the floor uses the map all day. |
| Hindi and Tamil tracking page copy          | `tracking` section in `apps/marketing/src/content/hi.ts` and `ta.ts`                                                                                                                                 | Machine drafts, hidden until the locale is published; English shows meanwhile. Needs native review.                                                      |
| `OPS_CONSOLE_ORIGINS`                       | Edge Function secret used by `staff-invite`                                                                                                                                                          | Must list every console URL (live and preview) or invites are refused.                                                                                   |

### Settings values (Settings screen, per account)

| Setting                                              | Default now                                 | Needs                                                                                                              |
| ---------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `verification_sla_hours`                             | 24                                          | Confirm the document review deadline.                                                                              |
| `allowed_email_domains`, `allowed_emails`            | `truckbuck.in`                              | The real staff domains and named exceptions.                                                                       |
| `ip_allowlist`                                       | empty (any IP)                              | Office IP addresses, if the BPO floor should be the only place.                                                    |
| `idle_timeout_minutes`                               | 30                                          | Confirm.                                                                                                           |
| Provisional operations values                        | marked in Settings                          | First-contact SLA, offer timeout, escalation hours, check-call interval, advance %.                                |
| `fare_adjust_limits`                                 | agent 5, lead 10, manager 20, admin 100 (%) | How far below the suggested fare each role may go without approval.                                                |
| `target_cost_pct`                                    | 88                                          | Target truck cost as % of the fare (contract rates override).                                                      |
| `quote_valid_hours`                                  | 24                                          | Confirm quote validity.                                                                                            |
| `offer_batch_size`                                   | 3                                           | Transporters offered at once by auto-cascade.                                                                      |
| `min_margin_pct`                                     | 8                                           | Lowest margin a counter offer may leave without a team lead's approval.                                            |
| `dispatch_home_radius_km`                            | 150                                         | A transporter whose home base is this close to the pickup is a candidate.                                          |
| `detention_free_hours`                               | pickup 3, drop 3                            | Free time before detention minutes count.                                                                          |
| `detention_rate_paise_per_hour`                      | 0                                           | Detention rate; charged by finance in Phase 9.                                                                     |
| `loading_hours`, `overdue_grace_minutes`             | 3, 30                                       | Expected loading / unloading time (check-call rule) and grace before a trip shows as overdue.                      |
| `tracking_link_days`, `shipper_transit_update_hour`  | 7, 10 (IST)                                 | Tracking link lifetime; hour of the daily in-transit message to the shipper.                                       |
| `offer_timeout_minutes`, `escalate_unassigned_hours` | 30, 4 (Phase 1)                             | Now used: offers expire after the timeout; team leads are alerted when pickup is this close with no truck.         |
| `quiet_hours`                                        | 21:00 to 08:00 IST                          | When automatic messages that are not urgent wait.                                                                  |
| Notification rules (own screen)                      | see phase-7.md                              | Which messages go, by WhatsApp or SMS, and which may go at night.                                                  |
| `call_dispositions`                                  | 10 outcomes, provisional                    | The outcome list agents choose from after a call.                                                                  |
| `inbox_reply_minutes`                                | 15                                          | How soon a WhatsApp message should be answered.                                                                    |
| `gst_rules`, `gst_details`, `tds_rules`              | provisional (sandbox)                       | The CA's answers, and TruckBuck's GSTIN, legal name and address. Real invoices and payouts stay locked until then. |
| `payout_file_columns`                                | a generic layout                            | Your bank's bulk payment format.                                                                                   |
| `tally_ledgers`                                      | common names                                | The ledger names used in Tally.                                                                                    |
| `payment_reminder_days`, `payout_bank_cooloff_hours` | -3, 0, 7, 15 days; 24 hours                 | Confirm.                                                                                                           |
| Driver WhatsApp consent                              | on by default                               | Confirm drivers may be messaged without asking first.                                                              |

### Data

- **Expiry dates come only from approved documents** (Phase 3). Staff can no longer type an
  insurance or permit date on a truck. Existing trucks keep the dates they had, but any truck
  without approved RC, insurance, permit and fitness documents will show as blocked once those
  dates pass. Before go-live, upload and approve the real documents for every active truck.
- **Transporter lanes** (`service_lanes`, Phase 5): a list of `{"from": "Erode", "to": "Chennai"}`
  (`"to": "*"` for any drop). Matching uses declared lanes, past trips on the lane, and the home
  base within `dispatch_home_radius_km`. Real lanes are empty today; fill them for the pilot
  transporters, or only nearby transporters and those with history show as candidates.
- **Home base coordinates** come from `service_areas` by city name; a home city not in that list
  only matches by lane or by city name.
- **Service radius of the 31 new cities** (`20270105090000_served_cities.sql`, 29 December 2026): the
  centre points and radii are our starting values, not the client's. Ops should confirm how far around
  each city pickups are accepted. The list is on staging, not on production.
- **Activation needs an approved PAN** and one fully documented truck. Transporters that were
  already active stay active; the rule applies to the next activation.

## 2. Decisions needed before Phase 4 (from the client phase document)

The client answered 1, 2 and part of 4 and 6 on 26 December 2026: [client-requirements-2026-12-26.md](../client-requirements-2026-12-26.md).

1. Commission model (per booking, % of fare, or per lane).
2. Payment terms for shippers and the transporter advance / balance split.
3. Offer timeout and how many transporters are offered a load at once.
4. Cancellation, detention and waiting charges.
5. GST treatment (who invoices, rates, place of supply rules).
6. Telephony, WhatsApp and SMS providers, and the number of agent seats.
7. Languages the desk must support on day one.
8. Pilot lanes.

## 3. Follow-ups (known gaps, by phase that should close them)

| Item                                                  | Why                                                                                                                                                                                                    | When                                       |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| Real KYC and penny-drop provider adapters             | Only the mock exists                                                                                                                                                                                   | When the provider is chosen                |
| On-time % on the transporter page is provisional      | Counts trips without a delay flag; real arrival times come from tracking                                                                                                                               | Phase 6                                    |
| Merge trucks and drivers                              | Merge covers shippers and transporters only                                                                                                                                                            | Later phase                                |
| Finance bank-approval queue in the finance module     | Today it sits at the bottom of the verification desk for `finance.approve`                                                                                                                             | Phase 9                                    |
| Orphan files in storage                               | If the document row insert fails after the upload, the file stays in the bucket. Needs a nightly sweep or a server-side upload                                                                         | Before go-live                             |
| Merged records and search                             | A merged record is removed from search; a later edit to it would add it back                                                                                                                           | Small trigger fix                          |
| Sandbox clutter from E2E                              | Each run adds an "E2E Quick …" shipper and a PAN document for Transport Co 13, and an "E2E Desk …" shipper with three bookings and a fare approval                                                     | Periodic `ops_sandbox_remove.sql` + reseed |
| Truck type field on the transporter page              | Still free text with suggestions; the booking desk now uses `truck_types`                                                                                                                              | Small change                               |
| Saved view name                                       | Uses the browser prompt                                                                                                                                                                                | Small dialog                               |
| Holidays pause SLA timers                             | Stored, not used yet                                                                                                                                                                                   | Phase 8                                    |
| Quote PDF in Indian scripts                           | Standard PDF fonts are Latin only: Tamil or Hindi names are dropped from the PDF                                                                                                                       | Embed Noto fonts                           |
| Rate limit on `fare-quote`                            | Signed-in staff only, but no per-user limit on Google lookups                                                                                                                                          | Before go-live                             |
| Spot / market fallback (Phase 5 brief, behind a flag) | Not built: a spot truck has no approved documents, which the Phase 3 dispatch rules require. Needs a decision on what a spot truck must show (RC and insurance photos at least) and who can approve it | Decision, then a small phase               |
| Shipper-transporter rules screen                      | `shipper_transporter_rules` (preferred / blocked, with a reason) exists and is used by matching; no screen yet, so rules are added in SQL                                                              | Small screen on the shipper page           |
| On-time % in the match score                          | Counts finished trips without a delay flag (neutral 80 % until trips exist)                                                                                                                            | Phase 6                                    |
| Sandbox lanes for dispatch tests                      | `supabase/seed/ops_dispatch_sandbox.sql` gives Transport Co 3 and 9 a lane out of Erode; each `phase5.spec.ts` run adds an "E2E Dispatch …" shipper and a cancelled booking                            | Covered by the sandbox reseed              |
| Re-deploy the live console                            | Phase 3 to 6 screens are not on https://ops.truckbuck.in yet                                                                                                                                           | On approval                                |
| GPS pings                                             | `app.ingest_trip_ping` exists; nothing calls it yet                                                                                                                                                    | When a GPS provider is chosen              |
| First real WhatsApp send                              | The Meta adapter has never run against Meta                                                                                                                                                            | With the test number, on staging           |
| How long recordings and attachments are kept          | Nothing deletes them today                                                                                                                                                                             | Phase 12 (retention)                       |
| Ticket message templates                              | `ticket_ack`, `ticket_resolved` and `trip_rating_request` are drafts in en, hi, ta                                                                                                                     | Client approval, then Meta                 |
| Phase 8 rollbacks                                     | Never run in full: dropping tables and columns on staging needs a person to confirm                                                                                                                    | With the Phase 9 rehearsal                 |
| Skipped browser tests                                 | 9 tests need `E2E_WEBHOOK_SECRET` or `E2E_MARKETING_URL` (WhatsApp replies, inbox, calls, tracking page)                                                                                               | Set them in the E2E env file               |
| Finance template placeholders                         | The template editor does not check the placeholders of `invoice_sent`, `payment_reminder`, `payment_receipt` and `payout_advice` (`app.template_known_variables` returns null)                         | Small fix                                  |
| Detention charges on the invoice                      | Finance adds them by hand as an extra when preparing the invoice; only the transporter's side is worked out from `detention_rate_paise_per_hour`                                                       |
| Phase 9 rollbacks                                     | Never run in full: dropping tables and columns on staging needs a person to confirm                                                                                                                    |
| Tally import and bank file                            | Never tried against a real Tally company or a bank's site                                                                                                                                              |
| `sm:` layout classes                                  | The design system has no `sm` breakpoint, so `sm:` does nothing in the booking desk, dispatch, verification and transporter screens                                                                    |
| On-time % from real arrival times                     | Reached-drop times now exist; the score still counts delay flags                                                                                                                                       | Small change                               |
