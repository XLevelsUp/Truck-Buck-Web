# Ops Console: Phase 3 report (directory and KYC verification)

Client phase document: **Phase 3 — Directory and KYC verification**. Builds on
[phase-2.md](phase-2.md). Access rules: [SECURITY.md §1b](../../SECURITY.md#1b-ops-console-appsadmin).
Everything that needs a person (keys, providers, decisions) is in
[manual-inputs-and-follow-ups.md](manual-inputs-and-follow-ups.md).

## Decisions taken at the start

| Question                    | Decision                                                                                                             |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| WhatsApp re-upload requests | Queued now as outbound `interactions` rows (`delivery_status = 'queued'`); sent by the phase 7 hub.                  |
| Bank details                | Masked; a change needs approval by someone in finance other than the requester; mock penny-drop behind an interface. |
| Merge                       | Shippers and transporters now; trucks and drivers later.                                                             |

## Acceptance criteria

| Criterion                                                                                             | How it is met                                                                                                                                           | Checked by                                        |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| A transporter can't be offered a load unless active and the truck's documents are valid (DB-enforced) | Triggers on `booking_offers` (active only) and `bookings.truck_id` (dispatchable truck only). Status changes only through `ops_set_transporter_status`. | `ops_directory.sql` §1, §3, §4                    |
| An agent creates a shipper from a call in under 30 s                                                  | Three-field dialog (`c` on the shippers list, or from `Ctrl+K` when a phone number finds nobody). A known number opens the existing shipper.            | `phase3.spec.ts` (asserts under 30 s), unit tests |
| Files in a private bucket; signed URLs expire in 10 minutes; access logged                            | Bucket `kyc-documents` has no read policy. `document-url` signs for 600 s after `ops_document_access` writes a `REVEAL` audit row.                      | `ops_directory.sql` §2, `phase3.spec.ts`          |

## What was built

**Database** (5 migrations, each with a rollback in `supabase/rollbacks/`):

| Migration                                  | Contents                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261205090000_ops_documents`             | Document type catalogue (12 types: checklist, expiry rule, blocks dispatch). Document file details, review deadline (`verification_sla_hours`, 24 h). Private bucket. Audited file access. Review with maker-checker, checklist, expiry copy, re-upload outbox. Draft `document_reupload` WhatsApp templates (en, hi, ta). |
| `20261205090100_ops_network_rules`         | Transporter status guard and `ops_set_transporter_status`. Offer and truck guards. `trucks.blocked_reason`. Daily expiry job (pg_cron, 06:00 IST): reminders at 30 / 15 / 7 / 0 days as tasks, expired documents, blocked trucks. Verification tasks. Quick create. Transporter stats. Usual lanes.                        |
| `20261205090200_ops_bank_kyc_merge`        | Bank accounts (masked, request and finance approval), KYC check results, duplicate finder, merge.                                                                                                                                                                                                                          |
| `20261205090300_ops_expiry_from_documents` | Truck and licence expiry dates can no longer be typed in: they come only from approved documents.                                                                                                                                                                                                                          |
| `20261205090400_ops_merge_tickets`         | Merge also moves tickets (their party type is in `side`).                                                                                                                                                                                                                                                                  |

**Edge Functions:** `document-url` (signed URL after the audited permission check) and `kyc-check`
(GSTIN, PAN, RC, licence, penny-drop behind one provider interface; `mock` for now).

**Console** (`apps/admin`):

- **Shippers:** New shipper dialog (`c`), also offered from `Ctrl+K` when a phone number matches
  nobody (the number travels in navigation state, not the URL). Record tabs: Overview (details,
  contacts, addresses, usual lanes, documents, KYC checks), Bookings, Invoices and dues, Tickets,
  Interactions; History stays on the right. Duplicates link.
- **Transporters:** status moves by role (activation, suspension and blacklist ask for a reason),
  performance row (offers, acceptance, trips, on-time, trucks ready), trucks with dispatch block
  reason and their documents, add truck, drivers with their documents, add driver, company
  documents, GSTIN / PAN / RC / licence checks, bank details (request change, run bank check,
  finance approve or reject; the requester can't approve).
- **Verification desk** (`g v`): queue by status, soonest deadline first, overdue in red; `j` / `k`
  move, `o` shows the file (image with zoom and rotate, or PDF), side by side with what was
  entered; checklist per document type; approve with number and expiry, reject or request
  re-upload with a reason. Finance sees pending bank changes below.
- **Duplicates** (`/duplicates`): pairs by PAN, GSTIN or similar name; keep A or B, with a reason.
- Lists hide merged records; a merged record shows a link to the one kept.

## How to run and test

```powershell
npx -y pnpm@12.16.1 --filter @truckbuck/admin dev
```

```powershell
npx -y pnpm@12.16.1 --filter @truckbuck/admin test
```

```powershell
npx -y pnpm@12.16.1 --filter @truckbuck/admin exec playwright test
```

- Unit and component tests: 42 in `apps/admin` (9 new in `src/app/phase3.test.tsx`: phone and
  vehicle normalising, status moves by role, quick create, checklist before approval, re-upload
  reason, activation with a reason). Lint, typecheck and Prettier clean.
- RLS tests: `supabase/tests/rls/ops_directory.sql` (new) passes; `ops_blueprint.sql` and
  `ops_foundation.sql` updated for the status guard.
- E2E: `e2e/phase3.spec.ts` (quick create under 30 s; ops manager uploads a PAN, a verification
  agent opens it through the signed URL and approves it). Full suite: 11 of 11 pass against the
  sandbox account (needs `E2E_STAFF_PASSWORD`).
- Supabase advisors: only the expected warnings (22 permission-checked `ops_*` functions,
  leaked password protection off).

To try the desk by hand: sign in as `e2e.ops-manager@truckbuck.test`, open **Transport Co 13**
(documents pending), upload a PAN under Company documents; then sign in as
`e2e.verification-agent@truckbuck.test`, press `g v`, pick it, press `o`, tick the checklist and
approve.

## Seed data

Sandbox only. `supabase/seed/ops_blueprint_sandbox.sql` now sets the transporter status flag so
its active transporters load. Document types and the draft WhatsApp templates come with the
migrations. No real documents are seeded: the expiry job and dispatch blocks work from approved
documents, so sandbox trucks keep their old dates until those pass.

## Open TODOs

See [manual-inputs-and-follow-ups.md §3](manual-inputs-and-follow-ups.md#3-follow-ups-known-gaps-by-phase-that-should-close-them).
The main ones: real KYC and penny-drop providers, sending the WhatsApp outbox (phase 7),
orphan file sweep, trucks and drivers merge, and redeploying the live console.

## Decisions needed (client)

1. KYC and penny-drop provider.
2. Wording of the `document_reupload` WhatsApp message (en, hi, ta).
3. Document review deadline (24 h now).
4. The Phase 4 decisions listed in the follow-ups note (commission, payment terms, offer timeout,
   charges, GST, providers and seats, languages, pilot lanes).
