# Ops Console: Phase 1 report (foundation)

> **Numbering changed.** The client's _Phase-by-Phase Build Prompts_ now define the phases. This
> report covers foundation work that maps to their **Phase 2** (login, audit log, shell, search),
> built before their **Phase 1 blueprint** ([docs/ops-blueprint.md](../ops-blueprint.md)). Roles
> later moved from a fixed list to permissions stored as data (see the blueprint).

**Phase goal.** Staff sign in and get one of 9 roles in a client account. Every write is checked
by the database (RLS) and recorded in an append-only audit log; status overrides and role changes
need a reason. A dense, keyboard-first shell for a 1366×768 BPO desktop, light and dark, with
global search by phone, lead number or name under 300 ms. Website leads are the first entity the
console works.

Access model and per-role matrix: [SECURITY.md §1b](../../SECURITY.md#1b-ops-console-appsadmin).

## Phase plan

| #   | Phase                                                                                                                          | Status   |
| --- | ------------------------------------------------------------------------------------------------------------------------------ | -------- |
| 1   | Foundation: auth, roles, RLS, audit log, app shell, global search, shortcuts, PII masking                                      | **done** |
| 2   | Shipper desk: leads into enquiries, shippers and contacts, quote (`@truckbuck/pricing`), booking in < 90 s                     | next     |
| 3   | Transporter network and verification: transporters, trucks, drivers, KYC documents (private storage), GSTIN/PAN/vehicle checks |          |
| 4   | Dispatch: offer to transporters, accept, assign truck and driver, realtime                                                     |          |
| 5   | Trip tracking: milestones, driver follow-up queue, exceptions, POD                                                             |          |
| 6   | Integration adapters: click-to-call, WhatsApp, SMS, call logs for QA                                                           |          |
| 7   | Finance: invoices (GST), receivables, payables, commission, settlement                                                         |          |
| 8   | QA and audit: call review, scorecards, ratings, close-out                                                                      |          |
| 9   | DPDP and operations: retention jobs, export/delete on request, reports, team-lead dashboards                                   |          |

## What was built

**Database** (applied to `piomhjqpszgovxsqpuyo`; each migration has a rollback in
`supabase/rollbacks/`):

| Migration                                   | Adds                                                                                                                                                        |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261202090000_ops_tenancy_and_staff`      | `staff_role` enum (9 roles); `client_accounts` (seeded with `truckbuck`), `teams`, `staff`; schema `app` with role helpers; standard-column stamping.       |
| `20261202090100_ops_audit_log`              | `audit.log` (append-only), capture trigger with PII redaction, reason enforcement, `ops_me()`, `ops_save_staff()`.                                          |
| `20261202090200_ops_leads_standard_columns` | `leads`: `client_account_id`, `ref` (LD-number), `created_by`, `updated_at/by`, `assigned_to`, `phone_masked`, `email_masked`; audit and stamping triggers. |
| `20261202090300_ops_leads_access`           | Purpose-limited RLS on `leads`, column grants (no raw phone/email), status-override guard, `ops_update_lead`, `ops_reveal_lead_contact`, `ops_audit_feed`.  |
| `20261202090400_ops_global_search`          | `pg_trgm` indexes on phone, name and company; `ops_global_search()`.                                                                                        |
| `20261202090500_ops_search_role_once`       | Faster search: the role is resolved once per call; free text is ordered newest first.                                                                       |

The website's write path (`site_submit_lead`, `site_annotate_lead`) is unchanged; new website
leads land in the `truckbuck` account automatically.

**Ops Console** (`apps/admin`, Vite + React Router):

- Sign-in: Google Workspace, optional email code, password for development and E2E only.
  "No access yet" for signed-in users who aren't provisioned staff.
- Shell: 12rem sidebar filtered by role, 44px top bar with Ctrl+K search, account switcher,
  sandbox badge, IST clock, theme toggle (system, light, dark).
- Command palette (cmdk): leads by phone (full or last digits), `LD-1042`, name or company;
  navigation and console actions.
- Leads: dense list (50 a page, filters in the URL), lead detail with status change, owner,
  "assign to me", contact reveal (reason required, number hidden again after 60 s) and history.
- Staff: directory; add, edit, change role or deactivate (reason required) for super admins and
  ops managers.
- Audit log: whole-account feed for super admins, ops managers and QA.
- Keyboard: `Ctrl+K` or `/` search, `?` help, `g d / g l / g s / g a` go to, `j / k / Enter` in
  lists, `s / m / r / Esc` on a lead. One table (`src/hotkeys/hotkeys.ts`) drives the handlers and
  the help dialog.
- Data access goes through one interface (`src/data/console-api.ts`) with a Supabase
  implementation, so unit tests use a fake and a later backend swap touches one file.

**Shared code:** `@truckbuck/types/ops` (roles, lead statuses and types, purpose rules,
`leadStatusNeedsReason`, capabilities) mirrors the database rules for the UI;
`@truckbuck/types/database` holds the generated Supabase types.

## How to run and test

```powershell
npx -y pnpm@12.16.1 dev:admin
```

Opens on <http://localhost:5173>. `apps/admin/.env.local` needs the Supabase URL and publishable
key (see `.env.example`); set `VITE_AUTH_PASSWORD=true` to use the sandbox logins locally.

| Check                    | Command                                                                               | Needs                                     |
| ------------------------ | ------------------------------------------------------------------------------------- | ----------------------------------------- |
| Unit tests (rules, UI)   | `npx -y pnpm@12.16.1 test`                                                            | nothing                                   |
| RLS tests per role       | `npx -y pnpm@12.16.1 test:rls`                                                        | `SUPABASE_DB_URL` (direct connection)     |
| Playwright, phase 1 flow | `npx -y pnpm@12.16.1 --filter @truckbuck/admin build` then `... exec playwright test` | `apps/admin/.env.e2e.local`, sandbox seed |

The phase-1 Playwright flow: a shipper agent finds a lead by phone with Ctrl+K, changes its
status and assigns it by keyboard, reveals the number with a reason; QA then sees the reveal and
the reason in the audit log and cannot change the lead; a dispatch agent sees no leads. In CI the
flow is skipped unless the `E2E_STAFF_PASSWORD` secret is set; the smoke tests always run.

**Results at hand-over:** lint, typecheck and unit tests pass across the repo (24 admin, 15
types); the RLS test file passes against the project; 6/6 Playwright tests pass at 1366×768.

**Search speed.** Round trip from the development machine to the project (ap-south-1): about
180 ms. In the database,
with 100,000 extra leads loaded in a rolled-back transaction: phone 2–5 ms, LD-number < 1 ms,
name or company ≤ 15 ms, a word matching every row 6 ms.

## Seed data

`supabase/seed/ops_sandbox.sql` (applied): account `truckbuck-sandbox` (`is_sandbox`), teams
"Shipper desk" and "Operations", one login per role (`e2e.<role>@truckbuck.test`, for example
`e2e.shipper-agent@truckbuck.test`), and 200 fake leads (`is_test`, numbers `+91 900002xxxx`).
The shared password is in `apps/admin/.env.e2e.local` (gitignored). Remove everything with
`supabase/seed/ops_sandbox_remove.sql`.

No real staff exist yet in the `truckbuck` account.

## Open items

- **Google sign-in** is not configured in Supabase Auth yet (Dashboard → Authentication →
  Providers → Google, with the console's URL as a redirect). Until then only the sandbox password
  logins work.
- **First real super admin** has to be inserted once by SQL (`insert into public.staff ...`), after
  which the Staff screen covers everyone else.
- **Realtime** is not used yet: lists refresh on focus and after each change. Phase 4 adds it for
  dispatch.
- **Reveal rate limits:** reveals are audited but not capped per agent or per hour.
- **Audit log and DPDP:** the log keeps no raw phone or email, but names and other lead fields
  stay in before/after values. Erasure requests (phase 9) need a scrub procedure for the log.
- **Load-test bloat:** the search load test left about 140 MB of empty space in `leads` and
  `audit.log`. Optional: run `vacuum full public.leads; vacuum full audit.log;` in the SQL Editor.
  Future load tests run on a Supabase branch or a local database, not the shared project.
- **Migration history:** the database recorded the search change as two migrations
  (`ops_search_role_once`, `ops_search_newest_first`); the repo has the final version as one file.
- `@tanstack/react-table` is on 8.21 (v9 is out; upgrade deliberately). The table and command
  palette live in `apps/admin`, not `@truckbuck/ui`; move them when a second app needs them.

## Decisions for you

1. **Staff domain and email codes.** Is `truckbuck.in` the Google Workspace domain? Should BPO
   agents without Workspace accounts sign in with email codes (`VITE_AUTH_EMAIL_OTP=true`)?
2. **Lead retention** (with NFC-19): how long to keep enquiries that never convert, and how long to
   keep audit entries.
3. **Reveal policy:** should reveals be capped (for example 30 an hour per agent) until
   click-to-call lands in phase 6?
4. **Phase 2 scope:** confirm that leads become enquiries in the console and that the website's
   WhatsApp, email and Sheet alerts stay on until the console's lead queue is in daily use.
