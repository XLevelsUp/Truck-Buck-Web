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
| `OPS_CONSOLE_ORIGINS`                     | Edge Function secret used by `staff-invite`                                                                                 | Must list every console URL (live and preview) or invites are refused.                                                                |

### Settings values (Settings screen, per account)

| Setting                                   | Default now        | Needs                                                                               |
| ----------------------------------------- | ------------------ | ----------------------------------------------------------------------------------- |
| `verification_sla_hours`                  | 24                 | Confirm the document review deadline.                                               |
| `allowed_email_domains`, `allowed_emails` | `truckbuck.in`     | The real staff domains and named exceptions.                                        |
| `ip_allowlist`                            | empty (any IP)     | Office IP addresses, if the BPO floor should be the only place.                     |
| `idle_timeout_minutes`                    | 30                 | Confirm.                                                                            |
| Provisional operations values             | marked in Settings | First-contact SLA, offer timeout, escalation hours, check-call interval, advance %. |

### Data

- **Expiry dates come only from approved documents** (Phase 3). Staff can no longer type an
  insurance or permit date on a truck. Existing trucks keep the dates they had, but any truck
  without approved RC, insurance, permit and fitness documents will show as blocked once those
  dates pass. Before go-live, upload and approve the real documents for every active truck.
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

| Item                                                  | Why                                                                                                                            | When                                       |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| Real KYC and penny-drop provider adapters             | Only the mock exists                                                                                                           | When the provider is chosen                |
| Send queued WhatsApp re-upload requests               | Outbox only for now                                                                                                            | Phase 7                                    |
| On-time % on the transporter page is provisional      | Counts trips without a delay flag; real arrival times come from tracking                                                       | Phase 6                                    |
| Merge trucks and drivers                              | Merge covers shippers and transporters only                                                                                    | Later phase                                |
| Finance bank-approval queue in the finance module     | Today it sits at the bottom of the verification desk for `finance.approve`                                                     | Phase 9                                    |
| Offer screen to show the "active only" rule in the UI | The rule is enforced in the database already                                                                                   | Phase 5 (dispatch)                         |
| Orphan files in storage                               | If the document row insert fails after the upload, the file stays in the bucket. Needs a nightly sweep or a server-side upload | Before go-live                             |
| Merged records and search                             | A merged record is removed from search; a later edit to it would add it back                                                   | Small trigger fix                          |
| Sandbox clutter from E2E                              | Each run adds an "E2E Quick …" shipper and a PAN document for Transport Co 13                                                  | Periodic `ops_sandbox_remove.sql` + reseed |
| Truck type field                                      | Free text with suggestions; should be a list from `truck_types`                                                                | Phase 4 (rate card)                        |
| Saved view name                                       | Uses the browser prompt                                                                                                        | Small dialog                               |
| Holidays pause SLA timers                             | Stored, not used yet                                                                                                           | Phase 8                                    |
| Re-deploy the live console                            | Phase 3 screens are not on https://ops.truckbuck.in yet                                                                        | On approval                                |
