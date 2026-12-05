# Ops Console: manual inputs and follow-ups

A running list of what the console needs from people (accounts, keys, decisions) and the
known points to come back to. Updated at the end of each phase. Last update: Phase 3
(directory and KYC), 2 December 2026.

## 1. Manual inputs needed

### Accounts, keys and providers

| Input                                     | Where it goes                                                                                                               | Until then                                                                                                                            |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| KYC provider (GSTIN, PAN, RC, licence)    | New provider in `supabase/functions/kyc-check`; secret `KYC_PROVIDER` plus the provider's own keys as Edge Function secrets | `mock` provider: deterministic results (numbers ending `0000` fail; a holder name containing "mismatch" mismatches). Not real checks. |
| Penny-drop (bank account) provider        | Same function, `bankAccount` method                                                                                         | Mock. Finance must not rely on the "verified" badge in production.                                                                    |
| WhatsApp Business provider and number     | Phase 7 sender; reads `interactions` rows with `delivery_status = 'queued'`                                                 | Re-upload requests are queued only, nothing is sent.                                                                                  |
| WhatsApp template approval                | `document_reupload` in English, Hindi and Tamil (drafts seeded in `message_templates`)                                      | Drafts. Wording to be approved by the client, then submitted to Meta.                                                                 |
| Supabase Auth: leaked password protection | Supabase dashboard > Authentication > Passwords                                                                             | Off (advisor warning).                                                                                                                |
| Google Maps server key                    | Edge Function secret `GOOGLE_MAPS_API_KEY` (Places API (New) and Routes API enabled; no browser key needed)                 | The booking desk uses the service-area list and straight-line × 1.3 distance, marked "approximate" on the fare panel.                 |
| WhatsApp template `quote_sent`            | Drafts in `message_templates` (en, hi, ta)                                                                                  | Drafts. Quotes are queued, not sent.                                                                                                  |
| WhatsApp dispatch templates               | `load_offer`, `load_taken`, `truck_assigned`, `truck_changed`, `driver_assigned`, `driver_changed` drafts (en, hi, ta)      | Drafts. Offers and confirmations are queued, not sent.                                                                                |
| `OPS_CONSOLE_ORIGINS`                     | Edge Function secret used by `staff-invite`                                                                                 | Must list every console URL (live and preview) or invites are refused.                                                                |

### Settings values (Settings screen, per account)

| Setting                                              | Default now                                 | Needs                                                                                                      |
| ---------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `verification_sla_hours`                             | 24                                          | Confirm the document review deadline.                                                                      |
| `allowed_email_domains`, `allowed_emails`            | `truckbuck.in`                              | The real staff domains and named exceptions.                                                               |
| `ip_allowlist`                                       | empty (any IP)                              | Office IP addresses, if the BPO floor should be the only place.                                            |
| `idle_timeout_minutes`                               | 30                                          | Confirm.                                                                                                   |
| Provisional operations values                        | marked in Settings                          | First-contact SLA, offer timeout, escalation hours, check-call interval, advance %.                        |
| `fare_adjust_limits`                                 | agent 5, lead 10, manager 20, admin 100 (%) | How far below the suggested fare each role may go without approval.                                        |
| `target_cost_pct`                                    | 88                                          | Target truck cost as % of the fare (contract rates override).                                              |
| `quote_valid_hours`                                  | 24                                          | Confirm quote validity.                                                                                    |
| `offer_batch_size`                                   | 3                                           | Transporters offered at once by auto-cascade.                                                              |
| `min_margin_pct`                                     | 8                                           | Lowest margin a counter offer may leave without a team lead's approval.                                    |
| `dispatch_home_radius_km`                            | 150                                         | A transporter whose home base is this close to the pickup is a candidate.                                  |
| `offer_timeout_minutes`, `escalate_unassigned_hours` | 30, 4 (Phase 1)                             | Now used: offers expire after the timeout; team leads are alerted when pickup is this close with no truck. |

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
- **Activation needs an approved PAN** and one fully documented truck. Transporters that were
  already active stay active; the rule applies to the next activation.

## 2. Decisions needed before Phase 4 (from the client phase document)

1. Commission model (per booking, % of fare, or per lane).
2. Payment terms for shippers and the transporter advance / balance split.
3. Offer timeout and how many transporters are offered a load at once.
4. Cancellation, detention and waiting charges.
5. GST treatment (who invoices, rates, place of supply rules).
6. Telephony, WhatsApp and SMS providers, and the number of agent seats.
7. Languages the desk must support on day one.
8. Pilot lanes.

## 3. Follow-ups (known gaps, by phase that should close them)

| Item                                                                               | Why                                                                                                                                                                                                    | When                                       |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| Real KYC and penny-drop provider adapters                                          | Only the mock exists                                                                                                                                                                                   | When the provider is chosen                |
| Send queued WhatsApp re-upload requests                                            | Outbox only for now                                                                                                                                                                                    | Phase 7                                    |
| On-time % on the transporter page is provisional                                   | Counts trips without a delay flag; real arrival times come from tracking                                                                                                                               | Phase 6                                    |
| Merge trucks and drivers                                                           | Merge covers shippers and transporters only                                                                                                                                                            | Later phase                                |
| Finance bank-approval queue in the finance module                                  | Today it sits at the bottom of the verification desk for `finance.approve`                                                                                                                             | Phase 9                                    |
| Orphan files in storage                                                            | If the document row insert fails after the upload, the file stays in the bucket. Needs a nightly sweep or a server-side upload                                                                         | Before go-live                             |
| Merged records and search                                                          | A merged record is removed from search; a later edit to it would add it back                                                                                                                           | Small trigger fix                          |
| Sandbox clutter from E2E                                                           | Each run adds an "E2E Quick …" shipper and a PAN document for Transport Co 13, and an "E2E Desk …" shipper with three bookings and a fare approval                                                     | Periodic `ops_sandbox_remove.sql` + reseed |
| Truck type field on the transporter page                                           | Still free text with suggestions; the booking desk now uses `truck_types`                                                                                                                              | Small change                               |
| Saved view name                                                                    | Uses the browser prompt                                                                                                                                                                                | Small dialog                               |
| Holidays pause SLA timers                                                          | Stored, not used yet                                                                                                                                                                                   | Phase 8                                    |
| Send queued `quote_sent` WhatsApp messages with the PDF                            | Outbox only; the PDF path is on the interaction                                                                                                                                                        | Phase 7                                    |
| Quote PDF in Indian scripts                                                        | Standard PDF fonts are Latin only: Tamil or Hindi names are dropped from the PDF                                                                                                                       | Embed Noto fonts                           |
| Rate limit on `fare-quote`                                                         | Signed-in staff only, but no per-user limit on Google lookups                                                                                                                                          | Before go-live                             |
| Spot / market fallback (Phase 5 brief, behind a flag)                              | Not built: a spot truck has no approved documents, which the Phase 3 dispatch rules require. Needs a decision on what a spot truck must show (RC and insurance photos at least) and who can approve it | Decision, then a small phase               |
| Shipper-transporter rules screen                                                   | `shipper_transporter_rules` (preferred / blocked, with a reason) exists and is used by matching; no screen yet, so rules are added in SQL                                                              | Small screen on the shipper page           |
| Send queued dispatch messages (offers, load taken, truck and driver confirmations) | Outbox only                                                                                                                                                                                            | Phase 7                                    |
| Accept / decline from WhatsApp replies                                             | Agents record the answer today; the reply webhook should call the same functions                                                                                                                       | Phase 7                                    |
| Click-to-call for the call list                                                    | Offers by "Call list" show the masked number; dialling is manual                                                                                                                                       | Phase 7 (telephony)                        |
| On-time % in the match score                                                       | Counts finished trips without a delay flag (neutral 80 % until trips exist)                                                                                                                            | Phase 6                                    |
| Sandbox lanes for dispatch tests                                                   | `supabase/seed/ops_dispatch_sandbox.sql` gives Transport Co 3 and 9 a lane out of Erode; each `phase5.spec.ts` run adds an "E2E Dispatch …" shipper and a cancelled booking                            | Covered by the sandbox reseed              |
| Re-deploy the live console                                                         | Phase 3, 4 and 5 screens are not on https://ops.truckbuck.in yet                                                                                                                                       | On approval                                |
