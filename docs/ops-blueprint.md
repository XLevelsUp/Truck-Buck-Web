# TruckBuck Ops Console: operations blueprint

The agreed workflows, booking state machine, permissions and data model that every console
phase builds on. Phase numbers follow the client's _Phase-by-Phase Build Prompts_ (Phase 1 is
this blueprint).

- **Enforced in the database**: `supabase/migrations/20261203090000_ops_permissions.sql` to
  `20261203090800_ops_settings.sql` (rollbacks in `supabase/rollbacks/`).
- **Mirrored in code**: `@truckbuck/types/ops` (roles and permissions) and
  `@truckbuck/types/booking-states` (state machine), which the console uses to show only allowed
  actions.
- **Tested**: `supabase/tests/rls/ops_blueprint.sql` tests every one of the 43 transitions;
  `ops_phase1.sql` tests lead access, staff and roles. Both are run with `pnpm test:rls`.
- **Desk SOPs**: [`docs/sops/`](sops/).

---

## 1. Operating model

Shippers, transporters and drivers only ever talk to an agent, by phone or WhatsApp. Each desk owns
one part of a booking and writes to the same record, so any agent can pick a booking up mid-way.

| Desk          | Role key             | Owns                                                                  |
| ------------- | -------------------- | --------------------------------------------------------------------- |
| Shipper desk  | `shipper_agent`      | Enquiries, quotes, bookings, shipper support                          |
| Dispatch      | `dispatch_agent`     | Offering loads, confirming transporter, truck and driver              |
| Trip tracking | `trip_agent`         | Check-calls, status updates, exceptions, POD collection               |
| Verification  | `verification_agent` | KYC of transporters, trucks and drivers                               |
| Finance       | `finance`            | Invoices, receivables, payables, payouts (maker-checker), commission  |
| Team lead     | `team_lead`          | Approvals (margin, POD, cancellation), escalations, reassignment      |
| Ops manager   | `ops_manager`        | Everything operational, staff; not roles, settings or payout approval |
| Super admin   | `super_admin`        | Everything, including roles and settings                              |
| QA / auditor  | `qa_auditor`         | Read-only everywhere, plus the audit log; never sees phone numbers    |

**Rules every screen follows**

- **Phone number is the primary key for humans.** Typing or pasting a number finds the shipper,
  transporter, driver or enquiry. Raw numbers are never selectable by staff; they see
  `+91 •••••• 3210`, and reveal or click-to-call is permission-gated and audited.
- **Nothing off-record.** Every write lands in `audit.log` (who, when, before, after, reason). Calls,
  WhatsApps, SMS and notes are `interactions` rows linked to the party and booking.
- **Roles, not trust.** The database enforces every rule; the UI only hides what would be refused.
- **Overrides need a reason**: status overrides, cancellations, exceptions, money changes, role
  changes, settings.
- **Languages**: `preferred_language` (`en`, `hi`, `ta`) on shippers, contacts and drivers; message
  templates per language.

---

## 2. Workflows

Each workflow lists who acts, what they see, what they enter, which state changes and which
message goes out. Message names refer to `message_templates.key`; sending arrives in phase 7, and
until then agents call or message from the console's script.

### a. Inbound shipper call → quote → booking

| #   | Who          | Sees                                                                      | Enters                                                          | State change                         | Message out         |
| --- | ------------ | ------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------------------ | ------------------- |
| 1   | Shipper desk | Screen-pop or Ctrl+K on the caller's number: shipper, past bookings, dues | Nothing if known; else quick-create shipper (name, phone, city) | `shippers` / `shipper_contacts` row  | —                   |
| 2   | Shipper desk | Open enquiry for this number, if any (website leads arrive here)          | Pickup, drop, date window, truck type, material, weight         | `enquiries.status` new → contacted   | —                   |
| 3   | Shipper desk | Live fare: suggested shipper fare, target transporter cost, margin        | Adjust fare within the role's limit                             | `quotes` row (draft → sent)          | `quote_sent`        |
| 4   | Team lead    | Approval request when the fare is below floor or margin limit             | Approve / reject with reason                                    | `quotes.approved_by`                 | —                   |
| 5   | Shipper desk | Shipper's reply (WhatsApp YES, link, or on the call)                      | Billing entity, payment terms, loading/unloading by whom        | `bookings` row, status **confirmed** | `booking_confirmed` |
| 6   | Shipper desk | —                                                                         | —                                                               | `enquiries.status` → converted       | —                   |

```mermaid
flowchart LR
  call([Shipper calls]) --> find{Known number?}
  find -- yes --> ctx[Shipper context + open enquiry]
  find -- no --> qc[Quick-create shipper] --> ctx
  ctx --> enq[Enquiry: route, date, truck, load]
  enq --> fare[Live fare from rate card / contract rate]
  fare --> limit{Within limit?}
  limit -- no --> tl[Team lead approves] --> quote
  limit -- yes --> quote[Quote sent]
  quote --> yes{Shipper confirms?}
  yes -- no --> lost[Enquiry lost + reason]
  yes -- yes --> bk[Booking: confirmed]
```

### b. Dispatch: offer, accept, confirm truck and driver

| #   | Who       | Sees                                                                                     | Enters                                             | State change                                   | Message out                           |
| --- | --------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------- | ------------------------------------- |
| 1   | Dispatch  | Queue of confirmed bookings by pickup time and SLA                                       | Pick booking                                       | —                                              | —                                     |
| 2   | Dispatch  | Ranked transporters: active, serves lane, dispatchable truck of the type (phase 5 score) | Select 1..N, offered rate                          | `booking_offers` rows; booking **offered**     | `offer_to_transporter`                |
| 3   | Dispatch  | Responses (WhatsApp quick reply or call outcome)                                         | Accepted / declined + reason / counter / no answer | `booking_offers.status`                        | —                                     |
| 4   | Dispatch  | Counter vs target margin                                                                 | Accept within margin, else approval                | `booking_offers.counter_rate_paise`            | —                                     |
| 5   | Dispatch  | First acceptance locks the booking (one accepted offer per booking)                      | —                                                  | booking **accepted** (`transporter_id`)        | `offer_already_assigned` to others    |
| 6   | Dispatch  | Valid trucks and drivers of that transporter only                                        | Truck, driver                                      | booking **assigned** (`truck_id`, `driver_id`) | `assigned_shipper`, `assigned_driver` |
| 7   | Team lead | Escalation when pickup is < 4 h away and unassigned (`escalate_unassigned_hours`)        | Reassign or approve a spot truck                   | —                                              | —                                     |

Back-steps: **offered → confirmed** (all declined) and **accepted → offered** (transporter backed
out), both with a reason.

```mermaid
flowchart LR
  q[Confirmed queue] --> rank[Ranked candidates]
  rank --> offer[Offer to 1..N] --> resp{Response}
  resp -- declined / no answer --> cascade{Timeout?} --> rank
  resp -- counter --> margin{Within margin?}
  margin -- no --> appr[Team lead approval] --> acc
  margin -- yes --> acc[Accepted: booking locked]
  resp -- accepted --> acc
  acc --> asg[Truck + driver assigned]
  asg --> notify[Shipper and driver notified]
```

### c. Trip follow-up and exceptions

| #   | Who        | Sees                                                                                                                     | Enters                                                         | State change                                                                 | Message out                |
| --- | ---------- | ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------- |
| 1   | Trip agent | Check-call queue (`check_calls` due), trips by state, last update                                                        | Call driver; outcome, location, ETA                            | `trip_events`; `check_calls.done_at`                                         | `status_update` to shipper |
| 2   | Trip agent | Trip row                                                                                                                 | Reached pickup / loaded / in transit / reached drop / unloaded | booking moves along the trip states                                          | per state                  |
| 3   | Trip agent | Exception playbook (breakdown, accident, delay, detention, wrong address, shipper not ready, damage, driver unreachable) | Type, severity, notes                                          | booking **exception** (from any operational state) + `trip_events` exception | `delay_notice` if late     |
| 4   | Team lead  | Exception with its origin state                                                                                          | Resolution + reason                                            | **exception → origin state**, or cancelled (approval)                        | —                          |
| 5   | Trip agent | Detention timer from "reached pickup/drop"                                                                               | —                                                              | `trip_events` detention (feeds finance)                                      | —                          |

```mermaid
flowchart LR
  due[Check-call due] --> call[Call driver / WhatsApp update]
  call --> ok{On plan?}
  ok -- yes --> ev[Trip event: location / state / ETA] --> next[Next check-call]
  ok -- no --> exc[Exception: type + severity + reason]
  exc --> lead[Team lead resolves]
  lead --> resume[Resume to origin state]
  lead --> cancel[Cancel with approval]
```

### d. POD → invoice → payment → settlement

| #   | Who                      | Sees                                                         | Enters                                            | State change                                                     | Message out       |
| --- | ------------------------ | ------------------------------------------------------------ | ------------------------------------------------- | ---------------------------------------------------------------- | ----------------- |
| 1   | Trip agent               | POD photo from WhatsApp / driver app                         | Received by, date/time, packages, shortage/damage | `pods` (pending); booking **pod_collected**                      | `pod_received`    |
| 2   | Team lead                | POD next to the booking                                      | Verify / reject with reason                       | `pods.status`; booking **pod_verified**                          | —                 |
| 3   | Finance                  | Ledger: fare, extras, deductions, GST                        | Invoice lines                                     | `invoices`, `invoice_lines`, `receivables`; booking **invoiced** | `invoice_sent`    |
| 4   | Finance                  | Receivable ageing                                            | Payment: amount, mode, reference, TDS             | `receivables`; booking **paid**                                  | `payment_receipt` |
| 5   | Finance                  | Transporter payables (advance on loading, balance after POD) | Payout request (maker)                            | `payouts` requested                                              | —                 |
| 6   | Finance (another person) | Payout request                                               | Approve (checker), then UTR                       | `payouts` approved → paid; booking **settled**                   | `payout_advice`   |
| 7   | Ops / desk               | Settled booking                                              | Ratings                                           | `ratings`; booking **closed**                                    | `rate_your_trip`  |

```mermaid
flowchart LR
  pod[POD collected] --> ver{Verified?}
  ver -- no --> redo[Re-collect: reason]
  ver -- yes --> inv[Invoice + receivable]
  inv --> paid[Shipper pays]
  pod --> adv[Advance payable on loading]
  paid --> bal[Balance payable]
  bal --> maker[Payout prepared] --> checker[Approved by a 2nd person] --> utr[Paid with UTR]
  utr --> settled[Settled] --> closed[Closed + ratings]
```

### e. Transporter onboarding and KYC

| #   | Who                   | Sees                                       | Enters                                                      | State change                                                              | Message out           |
| --- | --------------------- | ------------------------------------------ | ----------------------------------------------------------- | ------------------------------------------------------------------------- | --------------------- |
| 1   | Verification          | Website transporter leads, referrals       | Transporter, owner, contacts, home base, lanes              | `transporters` **lead**                                                   | `welcome_transporter` |
| 2   | Verification          | Document checklist per owner type          | Request documents                                           | **documents_pending**                                                     | `document_request`    |
| 3   | Verification          | Documents (agent upload or WhatsApp media) | Number, expiry per document                                 | `documents` pending                                                       | —                     |
| 4   | Verification          | Document viewer next to the entered data   | Approve / reject / request re-upload with reason, checklist | `verifications`; `documents.status`                                       | `document_rejected`   |
| 5   | Verification          | All mandatory documents approved           | Trucks (vehicle number, type, expiries), drivers (licence)  | **under_review → active**                                                 | `transporter_active`  |
| 6   | System (phase 3 cron) | Expiries in 30/15/7 days                   | —                                                           | tasks; expired insurance/permit blocks dispatch (`truck_is_dispatchable`) | `document_expiring`   |
| 7   | Ops manager           | Repeated issues                            | Suspend / blacklist with reason                             | **suspended / blacklisted** (`status_reason` required)                    | —                     |

```mermaid
flowchart LR
  lead[Lead] --> docs[Documents pending] --> rev[Under review]
  rev --> chk{All approved?}
  chk -- no --> reup[Re-upload requested] --> rev
  chk -- yes --> act[Active: can be offered loads]
  act --> exp{Document expired?} -- yes --> block[Truck not dispatchable]
  act --> sus[Suspended / blacklisted + reason]
```

### f. Complaint or dispute (either side)

| #   | Who                     | Sees                                                      | Enters                                              | State change                                                | Message out       |
| --- | ----------------------- | --------------------------------------------------------- | --------------------------------------------------- | ----------------------------------------------------------- | ----------------- |
| 1   | Any desk                | Caller's record and open bookings                         | Category, sub-category, priority, side, booking     | `tickets` **new**                                           | `ticket_ack`      |
| 2   | Owner                   | Ticket timeline: linked calls, messages, trip events, POD | Notes, @mentions                                    | **open / waiting_customer / waiting_internal**              | —                 |
| 3   | Team lead → ops manager | SLA breach or manual escalate (phase 8 matrix)            | Reassign / decide                                   | `ticket_events` escalation                                  | —                 |
| 4   | Team lead / finance     | Dispute evidence gathered from the booking                | Decision + amount impact (approval above threshold) | `tickets.amount_impact_paise`; finance adjustment (phase 9) | `ticket_resolved` |
| 5   | Owner                   | —                                                         | Resolution code                                     | **resolved → closed**                                       | `csat_request`    |

```mermaid
flowchart LR
  in([Complaint]) --> t[Ticket: category, priority, booking]
  t --> work[Owner works it: notes, calls]
  work --> sla{SLA breached?} -- yes --> esc[Escalate: lead → manager → admin]
  work --> money{Money impact?} -- yes --> dec[Decision + approval] --> adj[Finance adjustment]
  work --> res[Resolved + code] --> csat[CSAT] --> closed[Closed]
```

---

## 3. Booking state machine

Table-driven: `public.booking_states` and `public.booking_transitions`. `ops_transition_booking()`
is the only way a status changes. It checks the pair, the permission, the reason and the required
fields, refuses non-dispatchable trucks, records the reason in the audit log and sets the SLA timer.
A trigger refuses any other status change.

| State            | Desk     | SLA (placeholder) | Terminal |
| ---------------- | -------- | ----------------- | -------- |
| `confirmed`      | dispatch | 30 min            |          |
| `offered`        | dispatch | 30 min            |          |
| `accepted`       | dispatch | 60 min            |          |
| `assigned`       | trip     | — (pickup window) |          |
| `reached_pickup` | trip     | 3 h               |          |
| `loaded`         | trip     | 1 h               |          |
| `in_transit`     | trip     | — (ETA)           |          |
| `reached_drop`   | trip     | 3 h               |          |
| `unloaded`       | trip     | 48 h (POD)        |          |
| `pod_collected`  | trip     | 24 h (verify)     |          |
| `pod_verified`   | finance  | 24 h (invoice)    |          |
| `invoiced`       | finance  | — (payment terms) |          |
| `paid`           | finance  | 72 h (settle)     |          |
| `settled`        | finance  | 24 h              |          |
| `closed`         | any      | —                 | yes      |
| `cancelled`      | any      | —                 | yes      |
| `exception`      | trip     | 2 h               |          |

**Transitions (43)**

| From → to                                                                                 | Permission         | Owner roles (system)              | Required                                    | Reason |
| ----------------------------------------------------------------------------------------- | ------------------ | --------------------------------- | ------------------------------------------- | ------ |
| confirmed → offered                                                                       | `dispatch.create`  | dispatch, team lead, managers     |                                             |        |
| offered → accepted                                                                        | `dispatch.edit`    | dispatch, team lead, managers     | `transporter_id`                            |        |
| offered → confirmed                                                                       | `dispatch.edit`    | dispatch, team lead, managers     |                                             | yes    |
| accepted → assigned                                                                       | `dispatch.edit`    | dispatch, team lead, managers     | `truck_id`, `driver_id`, dispatchable truck |        |
| accepted → offered                                                                        | `dispatch.edit`    | dispatch, team lead, managers     |                                             | yes    |
| assigned → reached_pickup → loaded → in_transit → reached_drop → unloaded → pod_collected | `trips.edit`       | trip, team lead, managers         |                                             |        |
| pod_collected → pod_verified                                                              | `trips.approve`    | team lead, managers               |                                             |        |
| pod_verified → invoiced                                                                   | `finance.create`   | finance, managers                 |                                             |        |
| invoiced → paid                                                                           | `finance.edit`     | finance, managers                 |                                             |        |
| paid → settled                                                                            | `finance.approve`  | finance, super admin              |                                             |        |
| settled → closed                                                                          | `bookings.edit`    | shipper desk, team lead, managers |                                             |        |
| confirmed / offered / accepted → cancelled                                                | `bookings.edit`    | shipper desk, team lead, managers |                                             | yes    |
| assigned / reached_pickup / loaded / exception → cancelled                                | `bookings.approve` | team lead, managers               |                                             | yes    |
| confirmed … pod_collected → exception (10 states)                                         | `trips.edit`       | trip, team lead, managers         |                                             | yes    |
| exception → its origin state (10 rows)                                                    | `trips.approve`    | team lead, managers               | origin only                                 | yes    |

```mermaid
stateDiagram-v2
  [*] --> confirmed
  confirmed --> offered
  offered --> accepted
  offered --> confirmed: all declined (reason)
  accepted --> assigned
  accepted --> offered: backed out (reason)
  assigned --> reached_pickup
  reached_pickup --> loaded
  loaded --> in_transit
  in_transit --> reached_drop
  reached_drop --> unloaded
  unloaded --> pod_collected
  pod_collected --> pod_verified
  pod_verified --> invoiced
  invoiced --> paid
  paid --> settled
  settled --> closed
  closed --> [*]
  confirmed --> cancelled
  assigned --> cancelled: approval
  in_transit --> exception: reason
  exception --> in_transit: resume (approval)
  cancelled --> [*]
```

(The diagram shows one representative cancel and exception edge; the table above is complete.)

---

## 4. Roles and permissions

A permission is `module.action`; a role is a set of permissions (`roles`, `role_permissions`). The 9
desks are **system roles**, installed in every client account and not editable. Super admins create
**custom roles** (for example a night desk) with any subset. A staff manager can only assign roles
strictly weaker than their own unless they hold `roles.manage`.

Actions: **V** view · **C** create · **E** edit · **A** approve · **X** export · **P** see unmasked
phone · **M** manage.

| Module            | super admin | ops manager | team lead | shipper | dispatch | trip | verification | finance | qa auditor |
| ----------------- | ----------- | ----------- | --------- | ------- | -------- | ---- | ------------ | ------- | ---------- |
| leads             | VEP         | VEP         | VEP       | VEP     | —        | —    | —            | —       | V          |
| transporter_leads | VEP         | VEP         | VEP       | —       | —        | —    | VEP          | —       | V          |
| privacy_requests  | VEP         | VEP         | —         | —       | —        | —    | —            | —       | V          |
| enquiries         | VCEX        | VCEX        | VCE       | VCE     | —        | —    | —            | —       | V          |
| quotes            | VCEA        | VCEA        | VCEA      | VCE     | —        | —    | —            | —       | V          |
| bookings          | VCEAX       | VCEAX       | VCEA      | VCE     | V        | V    | —            | V       | V          |
| dispatch          | VCEA        | VCEA        | VCEA      | V       | VCE      | V    | —            | —       | V          |
| trips             | VCEA        | VCEA        | VCEA      | V       | V        | VCE  | —            | V       | V          |
| shippers          | VCEXP       | VCEXP       | VCEP      | VCEP    | V        | V    | —            | V       | V          |
| transporters      | VCEAXP      | VCEAXP      | VP        | —       | VP       | VP   | VCEP         | V       | V          |
| verification      | VCEA        | VCEA        | V         | —       | —        | —    | VCEA         | —       | V          |
| pricing           | VCEA        | VCEA        | V         | V       | V        | —    | —            | V       | V          |
| tickets           | VCEAX       | VCEAX       | VCEA      | VCE     | VC       | VCE  | VC           | VCE     | V          |
| interactions      | VCX         | VCX         | VC        | VC      | VC       | VC   | VC           | VC      | V          |
| tasks             | VCE         | VCE         | VCE       | VE      | VE       | VE   | VE           | VE      | V          |
| finance           | VCEAX       | VCEX        | —         | —       | —        | —    | —            | VCEAX   | V          |
| templates         | VCE         | VCE         | V         | V       | V        | V    | V            | V       | V          |
| reports           | VX          | VX          | V         | —       | —        | —    | —            | VX      | V          |
| staff             | VCEX        | VCEX        | V         | V       | V        | V    | V            | V       | V          |
| roles             | VM          | V           | V         | V       | V        | V    | V            | V       | V          |
| audit             | VX          | VX          | —         | —       | —        | —    | —            | —       | V          |
| settings          | VE          | V           | —         | —       | —        | —    | —            | —       | V          |

_Generated from `SYSTEM_ROLE_MATRIX` in `packages/types/src/ops.ts`, which mirrors
`app.system_role_matrix()`; a unit test pins the per-role counts to the database (80, 77, 46, 29,
18, 18, 20, 22, 22)._

**Notable choices**

- **Payout approval** (`finance.approve`) is finance and super admin only: ops managers can prepare
  but not approve. With maker-checker (approver ≠ preparer) a payout always needs two people.
- **QA** has `view` on every module and never `see_phone`, `export` or any write.
- **Purpose limitation (DPDP)**: shipper leads, transporter leads and privacy requests are separate
  modules, so the shipper desk never sees transporter applications and only managers and QA see
  deletion requests.
- **Exports** (`.export`) are separate permissions so they can be logged and limited (phase 2 adds
  the CSV export and its audit entry).

---

## 5. Data model

```mermaid
erDiagram
  client_accounts ||--o{ roles : has
  roles ||--o{ role_permissions : grants
  permissions ||--o{ role_permissions : in
  client_accounts ||--o{ staff : employs
  roles ||--o{ staff : assigned
  teams ||--o{ staff : groups
  shippers ||--o{ shipper_contacts : has
  shippers ||--o{ shipper_addresses : has
  shippers ||--o{ contract_rates : negotiated
  transporters ||--o{ transporter_contacts : has
  transporters ||--o{ trucks : owns
  transporters ||--o{ drivers : employs
  trucks ||--o{ truck_drivers : driven_by
  drivers ||--o{ truck_drivers : drives
  leads ||--o| enquiries : creates
  enquiries ||--o{ quotes : priced_as
  enquiries ||--o{ bookings : converts_to
  shippers ||--o{ bookings : books
  bookings ||--o{ booking_stops : stops
  bookings ||--o{ booking_offers : offered_to
  transporters ||--o{ booking_offers : receives
  bookings ||--o| trips : executed_as
  trips ||--o{ trip_events : timeline
  trips ||--o{ check_calls : follow_up
  bookings ||--o{ pods : proven_by
  bookings ||--o{ invoices : billed_in
  invoices ||--o{ invoice_lines : lines
  invoices ||--o{ receivables : owed
  transporters ||--o{ payables : owed
  payables }o--o{ payouts : paid_in
  bookings ||--o| commissions : earns
  bookings ||--o{ tickets : about
  tickets ||--o{ ticket_events : timeline
  bookings ||--o{ interactions : logged
  bookings ||--o{ ratings : rated
  booking_states ||--o{ booking_transitions : from_to
```

| Area               | Tables                                                                                                           | Permission module                               |
| ------------------ | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| Tenancy and access | `client_accounts`, `teams`, `staff`, `roles`, `permissions`, `role_permissions`                                  | `staff`, `roles`                                |
| Directory          | `shippers`, `shipper_contacts`, `shipper_addresses`                                                              | `shippers`                                      |
|                    | `transporters`, `transporter_contacts`, `trucks`, `drivers`, `truck_drivers`                                     | `transporters`                                  |
| KYC                | `documents`, `verifications`                                                                                     | `verification`                                  |
| Pricing            | `truck_types`, `rate_cards`, `lanes` (shared with the website), `contract_rates`                                 | `pricing`                                       |
| Demand             | `leads` (website inbox), `enquiries`, `quotes`                                                                   | `leads`, `enquiries`, `quotes`                  |
| Bookings           | `bookings`, `booking_stops`, `booking_offers`, `booking_states`, `booking_transitions`, `attachments`, `ratings` | `bookings`, `dispatch`                          |
| Trips              | `trips`, `trip_events`, `check_calls`, `pods`                                                                    | `trips`                                         |
| Engagement         | `interactions`, `tickets`, `ticket_events`, `tasks`, `message_templates`                                         | `interactions`, `tickets`, `tasks`, `templates` |
| Finance            | `invoices`, `invoice_lines`, `receivables`, `payables`, `payouts`, `commissions`                                 | `finance`                                       |
| Settings           | `holidays`, `settings`                                                                                           | `settings`                                      |
| Audit              | `audit.log` (append-only)                                                                                        | `audit`                                         |
| Internal           | `ref_counters`                                                                                                   | none                                            |

**Conventions on every ops table** (applied by `app.setup_ops_table`):

- `client_account_id`; child tables use composite foreign keys `(parent_id, client_account_id)`, so
  a row can never point into another tenant.
- `created_at/by`, `updated_at/by`, stamped by trigger (the client can't forge them).
- RLS on; select / insert / update need `<module>.view / .create / .edit`; **no deletes** for staff
  (records close by status).
- Audit trigger with sensitive columns (raw phones) redacted.
- Raw phone columns are not granted; `phone_masked` is generated; reveals go through
  `ops_reveal_phone()` / `ops_reveal_lead_contact()` with a reason.
- Money is integer **paise**; money columns change only with a reason.

**Human-friendly IDs**: `TB-EN-000123` enquiry, `TB-QT-` quote, `TB-BK-` booking, `TB-SH-` shipper,
`TB-TR-` transporter, `TB-TK-` ticket, `TB-IN-` invoice, `TB-PO-` payout. They are per account,
from `app.next_ref()`. Website leads keep their `LD-1042` numbers. Legal invoice numbering per
financial year is separate (`invoices.invoice_number`, phase 9).

**Validation in the database**: GSTIN with checksum (`app.is_valid_gstin`, same algorithm as
`@truckbuck/utils`), PAN, vehicle numbers including the BH series (`app.is_valid_vehicle_number`,
stored normalised), +91 mobile format, pincode.

**Website leads → enquiries**: a trigger creates an enquiry (source `website`) for each new shipper
lead. Transporter leads stay with verification, privacy requests with managers. A failure on the
console side never blocks a website submission. Existing leads were backfilled.

---

## 6. Seed data (sandbox account only)

`supabase/seed/ops_sandbox.sql`: one login per role (`e2e.<role>@truckbuck.test`), 200 website
leads (now also 140 enquiries).

`supabase/seed/ops_blueprint_sandbox.sql`:

- 3 truck types in use (lcv-14ft, mcv-20ft, container-32ft) and 2 contract rates.
- 10 shippers with contact and address (valid GSTINs).
- 15 transporters with contact, truck and driver: 12 active, 1 documents pending, 1 suspended,
  1 with expired insurance.
- 20 bookings covering all 17 states, with trips, trip events, check-calls, POD, invoices,
  receivables and payables where the state implies them.

---

## 7. Open decisions (client)

The schema is built so these are settings or rows, not code. Placeholders are in `settings` and
`booking_states.sla_minutes`.

| #   | Decision                                                                               | Placeholder now                                           | Needed by |
| --- | -------------------------------------------------------------------------------------- | --------------------------------------------------------- | --------- |
| 1   | Commission model: margin on fare, % of freight, or a flat fee per trip                 | `commissions.plan` (jsonb), margin computed               | Phase 4   |
| 2   | Payment terms: shipper credit days; transporter advance % and balance timing           | `payment_terms_days` per booking; `advance_pct` = 70      | Phase 4   |
| 3   | Offer timeout and escalation thresholds                                                | `offer_timeout_minutes` 30; `escalate_unassigned_hours` 4 | Phase 5   |
| 4   | SLA minutes per booking state (table in section 3)                                     | `booking_states.sla_minutes`                              | Phase 4   |
| 5   | Cancellation, detention and halting charges                                            | none                                                      | Phase 4   |
| 6   | Fare floor and the discount limit per role before team-lead approval                   | none                                                      | Phase 4   |
| 7   | GST for GTA services: forward charge vs RCM, SAC, place of supply. Confirm with a CA.  | CGST/SGST vs IGST columns only                            | Phase 9   |
| 8   | TDS on transporter payments (194C, declaration exemption). Confirm with a CA.          | `tds_paise` columns                                       | Phase 9   |
| 9   | Telephony, WhatsApp and SMS providers; BPO seat count and shift hours                  | `business_hours` 08:00–22:00 Mon–Sat                      | Phase 7   |
| 10  | Languages agents will support (en, hi, ta assumed)                                     | `preferred_language` in en / hi / ta                      | Phase 7   |
| 11  | Mandatory documents per transporter, truck and driver; who may approve KYC             | `documents.doc_type` list                                 | Phase 3   |
| 12  | Retention: enquiries never converted, call recordings, KYC documents, audit log (DPDP) | none (NFC-19)                                             | Phase 12  |
| 13  | Pilot shipper cluster and lanes                                                        | sandbox data only                                         | Go-live   |
