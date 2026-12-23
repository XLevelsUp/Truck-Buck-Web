# Security: TruckBuck marketing site and Ops Console

Scope: `apps/marketing` (truckbuck.in), `apps/admin` (the staff Ops Console) and their shared Supabase project. The site takes enquiries and shows public content; it has no logins or payments. The Ops Console is the staff-only system of record (section 1b). Keep both attack surfaces small.

**Reporting a vulnerability:** email the security contact in `company.ts` (NFC-4, not set yet). Don't open a public issue.

---

## 1. Who can do what in Supabase

The site's server connects with the **publishable (anon) key**, which is public by design, plus a **site secret** (`SUPABASE_SITE_SECRET`, server-only). There's no secret or service-role key in the site at all: `src/env.server.ts` refuses to start if one is set, or if the "publishable" key is really a service-role key.

- **Reads:** row-level security (RLS) filters them, and column grants hide internal fields.
- **Writes:** only through `site_*` database functions that check the site secret. Each function is `SECURITY DEFINER` with a fixed `search_path`. The secret's SHA-256 hash is stored in `private.site_secret`, a schema the API doesn't expose.

Roles:

| Role                                                                                              | Who holds it                                                   | What it can do                                                                                                                             |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `anon` with the publishable key only                                                              | Anyone. The key is public.                                     | Read public content (table below). Write nothing. Call the `site_*` functions, but every one fails without the site secret.                |
| record web vitals and estimates, read web-vitals p75 and the weekly aggregates. Can't read leads. |
| `authenticated`                                                                                   | Ops Console staff, after Supabase Auth sign-in.                | Same public content as the publishable key, plus exactly what their staff role allows (section 1b). Nothing without an active `staff` row. |
| `service_role` / `postgres`                                                                       | Ops tooling and migrations only. Never deployed with the site. | Everything. Used for reading and handling leads, and for scheduled jobs.                                                                   |

### Tables

| Table                 | RLS                | `anon` / `authenticated`                                                                      | Columns exposed                                                  | Writes                                                                                                                                         | Retention                                                                                                                 |
| --------------------- | ------------------ | --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `truck_types`         | on                 | SELECT where `active`                                                                         | all                                                              | ops only                                                                                                                                       | —                                                                                                                         |
| `rate_cards`          | on                 | SELECT where `active`                                                                         | all (public price inputs)                                        | ops only                                                                                                                                       | —                                                                                                                         |
| `service_areas`       | on                 | SELECT where `active`                                                                         | all                                                              | ops only                                                                                                                                       | —                                                                                                                         |
| `lanes`               | on                 | SELECT where `active`                                                                         | all                                                              | ops only                                                                                                                                       | —                                                                                                                         |
| `faqs`                | on                 | SELECT where `published`                                                                      | all                                                              | ops only                                                                                                                                       | —                                                                                                                         |
| `testimonials`        | on                 | SELECT where `published AND consent_on_file AND approved_at IS NOT NULL`                      | not `approved_by`                                                | ops only                                                                                                                                       | —                                                                                                                         |
| `client_logos`        | on                 | SELECT where `published AND permission_on_file AND approved_at IS NOT NULL`                   | not `approved_by`                                                | ops only                                                                                                                                       | —                                                                                                                         |
| `site_config`         | on                 | SELECT all rows                                                                               | not `note`                                                       | ops only                                                                                                                                       | —                                                                                                                         |
| `site_metrics`        | on                 | SELECT all rows                                                                               | all                                                              | booking system job                                                                                                                             | —                                                                                                                         |
| `leads`               | on                 | `anon`: **none**. `authenticated`: SELECT and UPDATE by staff role and lead type (section 1b) | staff: all except `phone_e164`, `email` (masked columns instead) | `site_submit_lead` (allow-listed fields; `status` forced to `new`), `site_annotate_lead` (merges into `details`, rows < 1 h old only)          | `prune_leads(months)` deletes enquiries that never converted. Scheduled once the privacy policy sets the period (NFC-19). |
| `rate_limits`         | on, no policies    | **none**                                                                                      | none                                                             | `site_rate_limit_hit`                                                                                                                          | 1 day (nightly `pg_cron`)                                                                                                 |
| `distance_cache`      | on, no policies    | **none**                                                                                      | none                                                             | `site_distance_get` / `site_distance_put`                                                                                                      | 30 days (Google Maps terms; nightly `pg_cron`)                                                                            |
| `web_vitals`          | on, no policies    | **none**                                                                                      | none                                                             | `site_record_vitals` (≤ 10 rows per call); `site_vitals_p75` reads aggregates                                                                  | 90 days (nightly `pg_cron`)                                                                                               |
| `estimate_log`        | on, no policies    | **none**                                                                                      | none                                                             | `site_record_estimate` (anonymous: "City, State" places, coordinates rounded to ~10 km, no ids); `site_weekly_summary` returns aggregates only | 400 days (nightly `pg_cron`)                                                                                              |
| `private.site_secret` | schema not exposed | **none**                                                                                      | none                                                             | `private.set_site_secret()` as postgres only                                                                                                   | —                                                                                                                         |

Internal functions `rate_limit_hit`, `prune_marketing_caches` and `prune_leads` can be executed by `service_role` only.

**Defaults are closed.** Default privileges in `public` grant nothing to `anon`/`authenticated` on new tables, sequences or functions. A new table is invisible to the site until a migration grants and adds a policy for it.

**Verified by** `apps/marketing/e2e/rls.spec.ts`, which uses the public key the way an attacker would. It checks that the private tables read nothing, that content tables are readable, that `approved_by` is refused, that content writes and direct lead inserts are refused, that every `site_*` function returns `forbidden` with a wrong secret, and that internal functions can't be called.

**Supabase advisors** (security): 0 errors.

- INFO "RLS enabled, no policy" on `leads`, `rate_limits`, `distance_cache`, `web_vitals` and `estimate_log`. This is intentional: deny-all.
- WARN "public can execute SECURITY DEFINER" on the nine `site_*` functions. This is intentional: each one checks the site secret first.

### Setting or rotating the site secret

1. Generate one: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
2. Register its hash in the Supabase SQL editor: `select private.set_site_secret('<secret>');`
3. Set `SUPABASE_SITE_SECRET` in Vercel (Production and Preview) and in the GitHub secrets used by `monitoring.yml`, then redeploy. The old secret stops working at step 2.

Migrations: `supabase/migrations/20261123130000_marketing_core.sql` and `20261125090000_phase8_least_privilege.sql`.

---

## 1b. Ops Console (`apps/admin`)

The console is a static Vite app. It talks to Supabase directly with the **publishable key**. Every request runs as the signed-in staff member (`authenticated`), so RLS and the `ops_*` functions decide what it can read and write. The secret/service-role key never reaches the browser: `src/env.schema.ts` refuses an `sb_secret_` key, and `e2e/smoke.spec.ts` fails if a secret key or a `service_role` JWT appears in the bundle.

**Signing in grants nothing on its own.** Access needs an active row in `public.staff` (client account + role), created by a super admin or ops manager. On first sign-in with a verified email, `ops_me()` binds that row to the auth user. A signed-in user without one sees "No access yet", and RLS returns nothing.

Sign-in methods:

- Google Workspace (`VITE_STAFF_GOOGLE_DOMAIN` is passed as `hd`).
- Email code, optional (`VITE_AUTH_EMAIL_OTP`; `shouldCreateUser: false`).
- Password, for development and E2E only (`VITE_AUTH_PASSWORD`). The env check refuses it in production builds and the Docker image forces it off.

**Multi-tenant.** Every console table has `client_account_id`; child tables use composite foreign keys `(parent_id, client_account_id)`, so a row can never point into another tenant. Staff see only rows in accounts where they hold an active role. The `truckbuck-sandbox` account holds fake data and the E2E logins; RLS keeps its staff out of the real account.

### Roles and permissions (data, not code)

A permission is `module.action` (80 of them, `public.permissions`); a role is a set of permissions (`roles`, `role_permissions`, per account). Every check is `app.has_permission(account, 'module.action')`.

- The 9 desks are **system roles**: installed in every account by trigger, not editable.
- **Custom roles**: only holders of `roles.manage` (super admin) create or change them, through `ops_save_role`, with a reason for changes.
- **No privilege escalation**: a staff manager can only assign, or edit staff holding, roles strictly weaker than their own (`app.can_assign_role`), unless they hold `roles.manage`. Nobody changes their own role.

The full role × module × action matrix is in [docs/ops-blueprint.md §4](docs/ops-blueprint.md#4-roles-and-permissions). Key points:

- **Purpose limitation (DPDP)**: shipper leads, transporter leads and privacy requests are separate modules. The shipper desk never sees transporter applications; only managers and QA see deletion requests.
- **Phones**: only `.see_phone` permissions reveal raw numbers. QA never has one.
- **Payout approval** (`finance.approve`): finance and super admin only, and never the person who prepared the payout.

### Tables and functions

| Object                                                                                                            | Exposure                                | Staff access                                                                                                                                                                                                                                                                                                                                        |
| ----------------------------------------------------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `client_accounts`, `teams`, `roles`, `role_permissions`                                                           | RLS on                                  | SELECT in own accounts. No direct writes.                                                                                                                                                                                                                                                                                                           |
| `permissions`, `booking_states`, `booking_transitions`                                                            | RLS on                                  | SELECT (catalogues). No writes.                                                                                                                                                                                                                                                                                                                     |
| `staff`                                                                                                           | RLS on                                  | SELECT colleagues in own accounts. Writes only through `ops_save_staff`.                                                                                                                                                                                                                                                                            |
| `leads`                                                                                                           | RLS on                                  | SELECT and UPDATE by lead module. No `phone_e164` or `email` (staff get the masked columns). UPDATE only `status`, `assigned_to`.                                                                                                                                                                                                                   |
| All other ops tables (directory, KYC, pricing, enquiries, quotes, bookings, trips, engagement, finance, settings) | RLS on, set up by `app.setup_ops_table` | SELECT / INSERT / UPDATE need `<module>.view / .create / .edit`. **No DELETE** for staff. Raw phone columns are not granted.                                                                                                                                                                                                                        |
| `bookings.status` (and its timer columns)                                                                         | column not granted                      | Changes only through `ops_transition_booking`; a trigger refuses any other status change.                                                                                                                                                                                                                                                           |
| `staff_sessions`, `agent_presence`                                                                                | RLS on                                  | SELECT with `staff.view` (own rows always). Writes only through `ops_record_session`, `ops_set_status`, `ops_force_logout`.                                                                                                                                                                                                                         |
| `notifications`, `saved_views`                                                                                    | RLS on, owner-only                      | Each person reads and updates only their own rows. Notifications are created by triggers on assignment. Realtime delivers only the recipient's rows.                                                                                                                                                                                                |
| `search_index`                                                                                                    | RLS on, no policies                     | Read only through `ops_global_search`. Kept current by triggers; holds masked phones only.                                                                                                                                                                                                                                                          |
| `settings`, `holidays`                                                                                            | RLS on, `app.setup_ops_table`           | `settings.view` / `settings.edit`. Every change needs a reason (`ops_save_setting`).                                                                                                                                                                                                                                                                |
| `documents`, `document_types`, `verifications`                                                                    | RLS on                                  | `documents`: SELECT with `verification.view` or the owner's module; INSERT with `verification.create` or `<owner module>.edit` (always `pending`, path must start with the account id). `status`, `expires_on`, `storage_path`, owner and type are not updatable: review goes through `ops_review_document`. `document_types`: read-only catalogue. |
| Storage bucket `kyc-documents`                                                                                    | private, 10 MB, JPG / PNG / WebP / PDF  | Upload policy only (path `<account>/<owner type>/...`, same permissions as the insert). **No read policy**: a file opens only through the `document-url` Edge Function (10-minute signed URL, `REVEAL` audit row).                                                                                                                                  |
| `transporters.status`, `status_reason`                                                                            | column not granted                      | Changes only through `ops_set_transporter_status`; a trigger refuses any other status change.                                                                                                                                                                                                                                                       |
| `trucks` expiry columns, `drivers.licence_expiry`                                                                 | column not granted                      | Set only by an approved document (`ops_review_document`). `trucks.blocked_reason` is computed by trigger and the nightly expiry job.                                                                                                                                                                                                                |
| `transporter_bank_accounts`                                                                                       | RLS on, module `transporters`           | SELECT only; `account_number` is not granted (staff see `account_masked`). Writes only through `ops_request_bank_change` and `ops_decide_bank_change`.                                                                                                                                                                                              |
| `kyc_checks`                                                                                                      | RLS on, module `verification`           | SELECT only. Written only by `svc_record_kyc_check` (service role, called by the `kyc-check` Edge Function after it checks the caller). Stores a short summary, never the raw provider response.                                                                                                                                                    |
| `interactions`                                                                                                    | RLS on                                  | Insert-only: a call or message record is never edited.                                                                                                                                                                                                                                                                                              |
| `ref_counters`                                                                                                    | RLS on, no policies                     | None (internal).                                                                                                                                                                                                                                                                                                                                    |
| `audit.log`                                                                                                       | schema not exposed                      | Read through `ops_audit_feed` only. Append-only: a trigger refuses UPDATE, DELETE and TRUNCATE, even for the owner.                                                                                                                                                                                                                                 |
| schema `app`                                                                                                      | not exposed                             | Helpers used by the policies (`has_permission`, `can_read_lead`, `setup_ops_table`, ...).                                                                                                                                                                                                                                                           |

`SECURITY DEFINER` functions that `authenticated` can call. Each checks permissions itself and has a fixed `search_path`:

| Function                                                | Check                                                                                                                                                                                                                                                             |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ops_me()`                                              | Signed in. Binds pre-provisioned staff rows by **verified** email; returns memberships with role and permissions.                                                                                                                                                 |
| `ops_save_staff(...)`                                   | `staff.create` / `staff.edit`; role strictly weaker than the caller's (or `roles.manage`); not your own role. Reason for role change or deactivation.                                                                                                             |
| `ops_save_role(...)`                                    | `roles.manage`. System roles refused. Reason for changes.                                                                                                                                                                                                         |
| `ops_reveal_lead_contact(id, reason)`                   | `<lead module>.see_phone`. Reason of 5+ characters. Writes a `REVEAL` audit row.                                                                                                                                                                                  |
| `ops_reveal_phone(table, id, reason)`                   | `shippers.see_phone` or `transporters.see_phone` for contacts and drivers. Reason; `REVEAL` audit row.                                                                                                                                                            |
| `ops_transition_booking(id, to, reason, fields)`        | Pair exists in `booking_transitions`; caller has its permission; reason and required fields present; truck dispatchable.                                                                                                                                          |
| `ops_audit_feed(...)`                                   | Whole feed: `audit.view`. One record: anyone who can read it.                                                                                                                                                                                                     |
| `ops_record_session(event)`                             | Signed-in staff; records sign-in / sign-out / idle timeout with IP and user agent.                                                                                                                                                                                |
| `ops_force_logout(account, staff, reason)`              | `staff.edit`; target's role strictly weaker (a manager cannot sign out a super admin); reason. Deletes `auth.sessions`, sets `sessions_revoked_at`; older tokens get nothing.                                                                                     |
| `ops_set_status(status)`                                | Signed-in staff; own presence only.                                                                                                                                                                                                                               |
| `ops_log_export(account, module, screen, params, rows)` | `<module>.export`; max 5000 rows; writes an `EXPORT` audit row.                                                                                                                                                                                                   |
| `ops_save_setting(...)`, `ops_save_holiday(...)`        | `SECURITY INVOKER`: RLS applies; reason required.                                                                                                                                                                                                                 |
| `ops_has_permission(account, key)`                      | Signed in; answers only for the caller. Used by the `staff-invite` Edge Function.                                                                                                                                                                                 |
| `ops_global_search(...)`                                | Active staff in the account. Same purpose rules as `leads`. Never returns a raw phone number.                                                                                                                                                                     |
| `ops_quick_create_shipper(account, name, phone, city)`  | `shippers.create`. Normalises the mobile; returns the existing shipper when the number is already on file.                                                                                                                                                        |
| `ops_document_access(document_id)`                      | `verification.view` or the owner module's `.view`. Writes a `REVEAL` audit row, returns the path for the Edge Function to sign.                                                                                                                                   |
| `ops_review_document(...)`                              | `verification.approve`. **Maker-checker**: the uploader cannot approve (super admin excepted). Reason for reject / re-upload; expiry required where the type needs one. Copies the expiry to the truck or driver; a re-upload queues a WhatsApp message (outbox). |
| `ops_set_transporter_status(id, status, reason)`        | `active` / `suspended` / `blacklisted` need `transporters.approve` and a reason; other moves `transporters.edit`. Activation needs an approved PAN and one truck with valid RC, insurance, permit and fitness. Leaving active withdraws open offers.              |
| `ops_request_bank_change(...)`                          | `transporters.edit` and a reason. Creates a `pending_approval` row; the number is stored, only the mask is readable.                                                                                                                                              |
| `ops_decide_bank_change(id, approve, reason)`           | `finance.approve`, **not the requester**, reason. A failed or name-mismatch bank check blocks approval.                                                                                                                                                           |
| `ops_find_duplicates(account, kind)`                    | `<kind>s.edit`.                                                                                                                                                                                                                                                   |
| `ops_merge_records(kind, keep, merge, reason)`          | `<kind>s.edit` (transporters also `transporters.approve`) and a reason. Moves every linked row to the kept record; the merged one stays, marked and hidden.                                                                                                       |

`ops_update_lead` is `SECURITY INVOKER`: RLS and column grants apply exactly as for a direct update.

### Audit and reasons

Every INSERT, UPDATE and DELETE on every ops table writes one `audit.log` row: auth user, staff row and role, database role, table, row id, changed columns with before and after, the reason, and the browser's `x-request-id`. Raw phone and email values are stored as `[redacted]`. Reveals are logged as `REVEAL`.

A reason of 5+ characters (set with `set_config('app.reason', ...)` in the same transaction) is required for:

- lead status overrides (to `lost` or `spam`, or out of `converted`, `lost` or `spam`) and moving a lead between accounts;
- booking cancellations, exceptions and backward moves (per `booking_transitions.requires_reason`);
- money changes: booking fare and cost, contract rates, invoices and lines, payables, commissions;
- staff role, active flag or account changes; role changes; settings changes; deletes on guarded tables.

### Sign-in rules (Phase 2)

- **Email domains.** `app.email_allowed` refuses staff whose email is not in the account's `allowed_email_domains` (truckbuck: `truckbuck.in`; sandbox: `truckbuck.test`) or its named `allowed_emails` exceptions. Enforced in `ops_save_staff` and when binding a login in `ops_me`.
- **IP allowlist.** `ip_allowlist` (empty = any IP). `app.my_role_id` checks the request IP, so RLS refuses data from other addresses.
- **Idle timeout.** `idle_timeout_minutes` (default 30). The console warns 1 minute before and signs out, logging `idle_timeout`.
- **Forced logout.** `ops_force_logout` deletes the person's Supabase sessions and rejects any JWT issued before `sessions_revoked_at`.
- **Invites.** Edge Function `staff-invite` (JWT verified). It checks `staff.create` with the caller's own token, then the service role (server-side only) sends the Supabase invite. `redirect_to` must be one of `OPS_CONSOLE_ORIGINS`.
- The audit log now also stores the caller's IP and user agent.

### Documents and KYC (Phase 3)

- **Edge Function `document-url`** (JWT verified): calls `ops_document_access` with the caller's token (permission check and audit row), then signs a 10-minute URL with the service role. The console fetches the file as a blob, so the page never frames the storage domain (CSP `frame-src 'self' blob:`).
- **Edge Function `kyc-check`** (JWT verified): GSTIN, PAN, RC, licence and bank (penny-drop) checks behind one provider interface. `KYC_PROVIDER` has no default: unset means checks are off and review is manual; `mock` is for staging only and its results are labelled as practice. Limited per day (`kyc_limits`), with a timeout. The service role reads only the bank account number, after the caller is shown to see that bank row; the result is recorded by a service-role function, so staff cannot write a check result themselves.
- **Dispatch rules in the database:** offers only to `active` transporters (`booking_offers` trigger); a truck goes on a booking only when dispatchable (transporter active, RC, insurance, permit and fitness valid).
- **Expiry job:** pg_cron `ops-document-expiry` at 06:00 IST stages reminders at 30 / 15 / 7 / 0 days, marks documents expired and blocks trucks.

### Booking desk (Phase 4)

- **Server-priced quotes.** Staff have no insert or update on `quotes`. Edge Function `fare-quote` (JWT verified) reads the inputs with the caller's token (`ops_quote_inputs`), prices with the shared engine and saves through `ops_save_quote_as`, which only the service role can execute; it records the agent as the author in the audit log. The Google key stays in the function.
- **Fare floor and maker-checker.** `app.check_quote_fare` refuses a fare below the role's limit unless an approved `approval_requests` row exists for that quote; the decider must hold `bookings.approve` and can't be the requester.
- **Quote PDFs.** Private bucket `quote-pdfs` with no staff policy. Edge Function `quote-pdf` (JWT verified) calls `ops_prepare_quote_send` with the caller's token first, then stores the PDF and signs a 10-minute link with the service role.
- **Enquiries.** Taking or releasing someone else's enquiry needs `bookings.approve` (`ops_claim_enquiry`).

### Dispatch (Phase 5)

- **Offers only through functions.** Staff lose insert and update on `booking_offers`. `ops_offer_booking` (`dispatch.create`) offers only to current candidates (active, not blocked for the shipper, an available truck of the type with valid documents on the pickup date). Responses, counters, withdrawals and assignment go through `ops_record_offer_response`, `ops_accept_counter`, `ops_withdraw_offer`, `ops_assign_truck` and `ops_change_assignment` (`dispatch.edit`), each audited with a reason.
- **First acceptance wins.** Accepting locks the booking row (`for update`) and refuses when the booking is no longer `offered` or already has an accepted offer; the unique index on accepted offers backs this up. The other open offers are withdrawn and told the load is taken.
- **Margin rule and maker-checker.** A counter that leaves less than `min_margin_pct` needs an approved `counter_above_margin` request, decided by someone else with `dispatch.approve`.
- **Assignment.** The truck must belong to the accepting transporter, match the type and be dispatchable on the pickup date; the driver must be active with a licence valid on that date. Changing truck or driver needs a reason; cancelling frees the truck.
- **Sweep job.** `app.run_dispatch_sweep` (pg_cron, every minute) is not callable by staff. The ranking (`app.dispatch_candidates`) is only reachable through `ops_dispatch_candidates`, which checks `dispatch.view`.

### Trips (Phase 6)

- **Trip writes only through functions.** Check-calls, moves, ETA, exceptions, POD and tracking links go through `ops_update_trip`, `ops_claim_trip`, `ops_reschedule_check_call`, `ops_raise_exception`, `ops_update_exception`, `ops_resolve_exception`, `ops_submit_pod`, `ops_verify_pod`, `ops_create_tracking_link` and `ops_revoke_tracking_link` (`trips.edit`, or `trips.approve` where noted), each audited. A dispatch agent can view trips but not change them.
- **Blocking exceptions.** Breakdown, accident and wrong address move the booking to `exception`; only `trips.approve` resolves them and resumes the trip to the state it left.
- **POD maker-checker.** Files go to the private bucket `pod-files` (staff may upload, never read). Verifying needs `trips.approve` and refuses the person who submitted the POD. Files open through `document-url` (`{pod_file_id}` → `ops_pod_file_access`), which writes a REVEAL audit row and signs a 10-minute link.
- **Public tracking links.** The token is shown once; only its SHA-256 hash is stored. Links expire (`tracking_link_days`, 7) and can be revoked. `site_tracking_view` needs the site secret and returns ref, cities, state, last city, ETA, vehicle number and the masked driver phone: no shipper or consignee contacts, no prices. The page is `noindex`, `no-store`, `no-referrer` and rate limited.
- **Ingest and sweep.** `app.ingest_trip_ping`, `app.ingest_driver_message`, `app.parse_driver_reply` and `app.run_trip_sweep` (pg_cron `ops-trip-sweep`, every 5 minutes) are service-role only.

### Communications (Phase 7)

- **No staff member sees a full number.** Recipients are looked up and messages sent by Edge Functions with the service role. The `svc_*` functions (claim, record, ingest, call events) can only be run by the service role.
- **Messages are written only by functions.** Staff send, retry, cancel, assign and close through `ops_*` functions, each permission-checked and audited. The 24-hour rule, consent, quiet hours and switched-off templates are enforced in the database.
- **Webhooks prove who they are.** `whatsapp-webhook` checks `X-Hub-Signature-256` with `WHATSAPP_APP_SECRET` (Meta) or the Vault secret `comms_webhook_secret` (mock). `telephony-webhook` checks `X-Signature-256` with the same Vault secret. A bad signature gets 401. Repeated messages are ignored.
- **The sender** (`comms-send`) accepts the cron secret (Vault, `comms_cron_secret`) or a signed-in agent who may send that message.
- **Test safety.** `COMMS_ALLOWLIST` limits real sends and calls to the listed numbers: set it on staging, never in production. The mock never marks a real account's message as sent.
- **Calls.** Agents' own numbers live in `private.staff_phones` and are shown masked. Recordings need `interactions.listen`; opening one, or a message attachment, goes through `document-url` with a `REVEAL` audit row and a 10-minute link.
- **Templates.** The person who edits a text cannot approve it. Notification rules change only through `ops_save_notification_rule` (`settings.edit`, with a reason).

### Finance (Phase 9, staging only so far)

- **Written only by functions.** Direct inserts and updates on every finance table are revoked, including for finance staff. Each `ops_*` function checks the permission, and changes are audited with a reason.
- **The journal cannot be edited.** Entries must balance, and no role can change or delete a line. Mistakes are reversed. Nothing can be posted into a locked month; only a super admin reopens one.
- **Two people** on CA confirmation, credit notes, write-offs, payouts and month locks. The database refuses the same person twice.
- **Real accounts are locked** for invoices and payout approval until a CA's confirmation is recorded; changing a tax rule cancels it.
- **Full account numbers** leave the database only in the bank file (`ops_payout_file`): `finance.approve`, approved payouts only, refused if the account changed, an `EXPORT` audit row each time, nothing stored. Names that look like formulas are escaped.
- **Exports** (registers, Tally, ageing, statements, margins) need `finance.export` and are logged. The TDS register holds full PANs, because the return needs them.
- **Invoice PDFs** sit in the private bucket `invoice-pdfs` and open through short-lived links from `invoice-pdf`.

### Tickets and disputes (Phase 8, staging only so far)

- **Written only by functions.** Direct inserts and updates on `tickets`, `ticket_events`, `ticket_adjustments` and `ratings` are revoked. Working a ticket needs `tickets.edit` and being its owner, or `tickets.approve`.
- **Dispute money needs two people.** The proposer can never approve, limits come from `dispute_approval_limits` by role, and a reason is always required. Finance applies approved amounts through the Phase 9 functions, so credit notes still need their own second approver.
- **Scores.** A WhatsApp number counts only as a clear answer to our question, read by the service role. Agents can type in a score once; replacing one needs `tickets.approve` and a reason.
- **The sweep** (`app.run_ticket_sweep`, pg_cron `ops-ticket-sweep`, every 5 minutes) is service-role only.

### Security review (FR8 parity Phase 7, staging, 23 December 2026)

- **Every function a signed-in user can call** was called with ids of real records from other accounts, as an outsider with no role and as another company's customer (4,730 calls each, rolled back). Neither got another company's data. Arguments were generic, so a call can be refused for its input before it reaches a permission check; the RLS tests cover the main paths with valid input.
- **A customer reads no operations table directly**: only the public site tables return rows.
- **Webhooks** (`whatsapp-webhook`, `telephony-webhook`) refuse a wrong signature, and `comms-send` and `fastag-poll` refuse calls without the cron secret.
- **Fixed:** 15 internal `app` functions that write without their own check could be executed by signed-in users in principle (the `app` schema is not exposed, so not through the API). That right is removed, and `rls_auto_enable` can no longer be called signed out.
- **Left as is:** `portal_catalogue` (cities and truck types) and the `site_*` functions (each needs the site secret) are callable signed out on purpose.
- **Still open:** leaked-password protection is off (see the checklist).

### Tests and advisors

Run with `pnpm test:rls` (needs `SUPABASE_DB_URL`). Each file runs in one transaction and rolls back.

- `supabase/tests/rls/ops_phase1.sql`: lead visibility for all 9 roles plus non-staff and deactivated staff, tenant isolation, masked columns, reasons, reveal auditing, staff and custom-role rules, the append-only log.
- `supabase/tests/rls/ops_blueprint.sql`: all 43 booking transitions (owner succeeds, non-owner refused, reason and required fields enforced), invalid moves, direct status writes, expired trucks, one accepted offer per booking, RLS on the new tables, phone reveals, maker-checker payouts, leads becoming enquiries.
- `supabase/tests/rls/ops_foundation.sql`: search by role (GSTIN, vehicle, short refs, no raw phones, account isolation), email-domain refusal, forced logout (reason, rank, revoked token), IP allowlist, notifications, presence, exports, saved views.
- `supabase/tests/rls/ops_directory.sql`: document upload rules, no direct file reads, audited opens, maker-checker review, expiry copy and re-upload outbox, transporter status and activation rules, offer and truck guards, expiry job, quick create, bank masking and finance approval, duplicates and merge (including tickets).
- `supabase/tests/rls/ops_booking_desk.sql`: server-only quotes, fare floor by role, approval maker-checker and notifications, multi-truck booking and confirmation, enquiry round robin and claims, timeline, cancel with charge.
- `supabase/tests/rls/ops_dispatch.sql`: candidate eligibility and the explained score, offers only through functions and only to candidates, first acceptance wins and the rest are withdrawn, counter inside and above the margin with maker-checker approval, truck and driver checks, change with a reason, sweep expiry / auto-cascade / escalation, metrics, cancel frees the truck.
- `supabase/tests/rls/ops_trip_control.sql`: trip role matrix, POD maker-checker, blocking exceptions and resume, sweep idempotency, overdue flag, detention events, tracking link hash / expiry / revoke, no phone or price on the public view.
- `supabase/tests/rls/ops_comms.sql`, `ops_comms_inbox.sql`, `ops_templates.sql`, `ops_telephony.sql`, `ops_notification_rules.sql`: sender functions out of staff reach, no double send, replies through the same offer rules, 24-hour rule, template maker-checker, call outcomes and recordings, SMS fallback once, quiet hours.
- `supabase/tests/rls/ops_finance_ledger.sql`, `ops_invoices.sql`, `ops_receivables.sql`, `ops_payouts.sql`, `ops_finance_close.sql`: no direct writes, balanced and final journal, CA lock, gapless numbers, tax splits, over-allocation, credit control, TDS limits, second approver, bank file, month lock, exports.
- `supabase/tests/rls/ops_tickets.sql`, `ops_ticket_escalation.sql`, `ops_disputes.sql`, `ops_ratings.sql`: no direct writes, business clock, pause and resume, each escalation once, approval limits, own proposal refused, finance hand-over, replies that must and must not count as scores.
- `apps/admin/e2e/phase1.spec.ts` to `phase9-month-end.spec.ts` check the rules through the real UI, in the sandbox account.

Supabase advisors: WARN "authenticated can execute SECURITY DEFINER" on the 83 `ops_*` functions (staging and production, after Phase 7). This is intentional: each one checks permissions first. INFO "RLS enabled, no policy" on `ref_counters` and `search_index` (internal, deny-all; search goes through `ops_global_search`). WARN "leaked password protection disabled" (Auth setting, see the checklist).

Migrations: `supabase/migrations/20261202090000_*` to `20261217090300_ops_ratings.sql` (the `20261216*` and `20261217*` files are on staging only); rollbacks in `supabase/rollbacks/`.

---

## 2. Abuse controls

| Entry point                                                                              | Controls                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lead forms (quote, callback, business, transporter, driver waitlist, support, grievance) | zod schema, honeypot field (answered like a success, nothing saved), Indian mobile validation (`normalizeIndianMobile`), 5 per IP per 10 min, Cloudflare Turnstile verified server-side, fare recomputed on the server (never trusted from the browser)                                      |
| `GET /api/estimate`                                                                      | zod schema, **bot-check cookie** (`tb_h`: HttpOnly, SameSite=Strict, HMAC-signed, 30 min, earned by one Turnstile solve at `POST /api/human`), 20 per IP per min on cache misses. Responses are cacheable for 5 minutes per identical input (`s-maxage=300`), so repeats cost no Maps calls. |
| `POST /api/human`                                                                        | zod, 10 per IP per min, Turnstile                                                                                                                                                                                                                                                            |
| `/api/places/*`, `/api/map`                                                              | zod, 120 and 30 per IP per min, Google calls server-side only                                                                                                                                                                                                                                |
| `/api/vitals`, `/api/client-errors`                                                      | zod (strict path pattern, bounded sizes), 30 and 10 per IP per min, always 204                                                                                                                                                                                                               |

Rate-limit keys are salted SHA-256 hashes of the IP (`RATE_LIMIT_SALT`). IPs aren't stored. Turnstile loads only when someone starts using a form, never on page load.

## 3. Google Maps keys

- **`GOOGLE_MAPS_API_KEY`** (server-only): Places API (New), Routes API, Geocoding API and Maps Static API. Browsers never see it, so an **HTTP-referrer restriction can't apply**; it would block our own server. Restrict it by **API** (only those four) and set daily quotas. If the host gives fixed egress IPs, add an IP restriction too.
- **`NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY`** (public, optional): Maps Embed API only, **restricted by HTTP referrer** to `https://truckbuck.in/*` (and preview domains). It's loaded only when someone taps "Open interactive map".

The site never loads the Maps JavaScript or Places scripts.

## 4. HTTP headers

They're set for every response in `src/lib/security-headers.ts`.

**Content-Security-Policy:**

- `default-src 'self'`.
- Scripts from `'self'` plus Turnstile, with **Subresource Integrity**. `experimental.sri` adds a sha256 `integrity` attribute to every script tag, so a tampered chunk is refused.
- `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors 'none'`, `upgrade-insecure-requests`.
- `connect-src 'self'`: Sentry, vitals and Maps traffic all go through our own `/api` routes.

**Why not a nonce-based CSP:** nonces force every page to render per request, and the site is static/ISR by design. Inline bootstrap scripts therefore still need `'unsafe-inline'`. With no third-party script hosts and SRI on every script file, that's an accepted trade-off. Revisit if a third-party script is ever added.

**Other headers:**

- `Strict-Transport-Security: max-age=63072000; includeSubDomains`. Add `preload` after submitting to hstspreload.org.
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy: strict-origin-when-cross-origin`.
- `Permissions-Policy: camera=(), microphone=(), geolocation=(self), payment=()`.
- `Cross-Origin-Opener-Policy: same-origin`.

Check the grade after deploy at https://securityheaders.com. All the headers it grades are present, so expect **A**. A+ would need the CSP without `'unsafe-inline'`.

## 5. Personal data

- **Leads:** never readable with the public key; the website visitor gets back only a reference like `TB-1A2B3C`. Ops Console staff read leads by role and purpose with phone and email masked. Revealing a number needs a reason and is audited (section 1b).
- **Logs:** every server log goes through `src/server/log.ts`. It masks phone numbers, emails and IPs, and replaces personal fields (`name`, `phone`, `email`, `company`, `pickup`, `drop`, `details`, `message`, cookies, auth headers and tokens) with `[redacted]`.
- **Sentry** (server only, `SENTRY_DSN`): errors only. No tracing or replay. Collection of user info, cookies, headers, bodies and query strings is turned off, and `beforeSend` strips request data and masks messages. The browser never loads the Sentry SDK; its errors are posted to `/api/client-errors`, which forwards them.
- **Web vitals:** metric name, value, rating, URL path, device class and connection type. No IP, user agent or identifiers.
- **Retention:** see the table in section 1. The lead period is pending NFC-19.

## 5b. Analytics and lead alerts (Phase 9)

- **Consent:** GTM, GA4 and Clarity load only after the visitor accepts analytics cookies (`tb_consent`). Events carry no name, phone, email or address (`src/lib/analytics.ts` allow-lists parameters and drops phone/email-like strings). Server-side GA4 conversions are sent only with consent. Details in `docs/analytics.md`.
- **Lead alerts contain PII by design** (ops needs to call back). They go to:
  - the ops WhatsApp numbers (Meta);
  - the ops inbox (Resend);
  - the shared Sheet (Apps Script webhook, protected by `SHEET_WEBHOOK_SECRET`).

  Share the Sheet only with the ops team. Server logs never include lead names or numbers. The weekly client summary has counts only.

- **Cron:** `/api/cron/weekly-summary` requires `Authorization: Bearer $CRON_SECRET` (Vercel sends it), compared in constant time.
- **Cookies:**
  - `tb_consent`: the analytics choice.
  - `tb_cid`: random analytics id, set only after consent and deleted on reject.
  - `tb_exp`: A/B assignment, no identifier.
  - `tb_exp_qa`: QA override, session only.
  - `tb_h`: bot check.
  - `tb_locale`: language.

## 6. Supply chain and CI

- **Dependabot** (`.github/dependabot.yml`): weekly grouped updates for pnpm and GitHub Actions; security fixes immediately.
- **`security.yml`:**
  - gitleaks on every push and PR, with full history on `main`;
  - `pnpm audit --prod --audit-level high` on every push and PR, and weekly.
  - Also turn on **GitHub secret scanning and push protection**: Settings → Code security and analysis.
- **Install scripts:** blocked by default (`pnpm-workspace.yaml` → `allowBuilds`).
- **Patched Next.js:** 16.4.6. In Phase 8, `pnpm audit` flagged 7 advisories on 16.4.3, including Cache Components issues. The one remaining moderate advisory (`minimatch`) is in ESLint tooling only and never ships to users.
- **Monitoring** (`monitoring.yml`):
  - uptime of `/` and `/api/estimate` every 15 minutes;
  - a daily mobile p75 LCP/INP/CLS check from real users.
  - Either one opens a GitHub issue when it fails.

## 7. Checklist before launch

- [ ] Set `SUPABASE_SITE_SECRET` and register its hash. Remove any `SUPABASE_SECRET_KEY` from Vercel.
- [ ] `TURNSTILE_SECRET_KEY` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (the build refuses production without them).
- [ ] Restrict the Maps keys as in section 3, and set quotas.
- [ ] `RATE_LIMIT_SALT`: a long random value.
- [ ] `SENTRY_DSN`, plus `vars.PROD_SITE_URL` and the monitoring secrets in GitHub.
- [ ] GitHub secret scanning and push protection on.
- [ ] Run securityheaders.com and the Supabase security advisor; record the results here.
- [ ] Lead retention period from counsel (NFC-19), then schedule `prune_leads`.
- [ ] Supabase Auth: turn on leaked password protection (Authentication → Policies).
- [ ] Ops Console: Google sign-in set up in Supabase Auth for the staff domain; only real staff in the `truckbuck` account; the sandbox E2E password rotated, or the sandbox removed with `supabase/seed/ops_sandbox_remove.sql`.

## Portal alerts (phase 8)

- `portal_devices` and `push_messages` have no direct access for anyone; only functions read and write them.
- A browser's push address must belong to Google, Mozilla, Apple or Microsoft, so `push-send` cannot be pointed elsewhere.
- An alert carries the booking number and the step, never an amount, address, name or phone number.
- Signing out removes the phone. A phone left subscribed by someone else is unsubscribed at the next sign-in.
- The service worker keeps only the offline page and opens only this portal's own pages.
