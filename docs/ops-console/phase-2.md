# Ops Console: Phase 2 report (foundation)

Client phase document: **Phase 2 — Foundation**. Builds on the Phase 1 blueprint
([docs/ops-blueprint.md](../ops-blueprint.md)) and the earlier login, audit and search work
([phase-1.md](phase-1.md)). Access rules: [SECURITY.md §1b](../../SECURITY.md#1b-ops-console-appsadmin).

## Decisions taken at the start

| Question          | Decision                                                                           |
| ----------------- | ---------------------------------------------------------------------------------- |
| Search speed test | 10k shippers + 10k contacts on the shared DB, inside a rolled-back transaction.    |
| Staff invites     | Supabase Edge Function `staff-invite`; the service-role key stays on the server.   |
| Who may sign in   | Allowed email domains plus named exceptions per account, enforced in the database. |

## What was built

**Database** (4 migrations, each with a rollback in `supabase/rollbacks/`):

| Migration                                   | Contents                                                                                                                                                                                                                                                                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `20261204090000_ops_staff_access`           | Account settings with defaults (idle timeout, email domains and exceptions, IP allowlist, company and GST profile). Email-domain and IP checks. Staff languages, skills, shift. `staff_sessions`, `ops_record_session`, `ops_force_logout` (revokes tokens). IP and user agent in the audit log. |
| `20261204090100_ops_presence_notifications` | Agent status (`agent_presence`, `ops_set_status`). Notifications created on assignment, delivered by Realtime. Saved views (owner only). `ops_log_export`: permission check, 5000-row cap, `EXPORT` audit row.                                                                                   |
| `20261204090200_ops_search_index`           | One `search_index` kept current by triggers over leads, enquiries, shippers, contacts, transporters, trucks, drivers, bookings, tickets. `ops_global_search` returns grouped results with a target path, ref, status and masked subtitle.                                                        |
| `20261204090300_ops_history_and_settings`   | Record history for any ops table (`ops_audit_feed` + generalised `can_read_row`). `ops_save_setting` and `ops_save_holiday`, reason required.                                                                                                                                                    |

**Edge Function** `supabase/functions/staff-invite`: checks `staff.create` with the caller's token,
then sends the Supabase invite. Redirects only to `OPS_CONSOLE_ORIGINS`.

**Console** (`apps/admin`):

- Shell: collapsible module sidebar (16 modules, `g` + key shortcuts), New booking (`n`), status
  select, notification bell (live), IST clock, theme toggle, idle sign-out with a 1-minute warning.
- Global search (`Ctrl+K` or `/`): results grouped by type; phone, name, GSTIN, booking ref, vehicle.
- Generic list and record pages: filters kept in the URL, `f` focuses the filter, saved views,
  density toggle, CSV export (logged, formula-safe, Excel BOM), record history panel.
- Live screens: Enquiries, Bookings (state moves with reasons and required fields), Shippers,
  Transporters, Tickets. Dispatch, Trips, Verification, Finance, Reports show "coming in phase N".
- Staff: languages, skills, shift; send invite; sessions list; sign out everywhere (with a reason).
- Roles: permission grid; system roles read-only; custom roles with a reason for changes.
- Settings: company, sign-in and security, operations values, holidays; every save needs a reason.
- Audit log: exports now read "Exported N rows".

## How to run and test

```powershell
npx -y pnpm@12.16.1 --filter @truckbuck/admin dev
```

```powershell
npx -y pnpm@12.16.1 -r test
```

```powershell
npx -y pnpm@12.16.1 --filter @truckbuck/admin exec playwright test
```

- Unit and component tests: 33 in `apps/admin`, all packages green; lint, typecheck and Prettier clean.
- RLS tests: `supabase/tests/rls/ops_phase1.sql`, `ops_blueprint.sql`, `ops_foundation.sql`
  (run with `pnpm test:rls`, needs `SUPABASE_DB_URL`). All pass.
- E2E: `e2e/phase2.spec.ts` (ops manager sets status, searches, opens a shipper and its history,
  exports bookings; QA sees the export; trip agent has no export or audit log) plus phase 1 and
  smoke: 9 of 9 pass against the sandbox account (needs `E2E_STAFF_PASSWORD`).
- Search speed: 3–12 ms per query in the database with 10k shippers and 10k contacts.

## Seed data

Sandbox account only (`truckbuck-sandbox`, fake numbers): `supabase/seed/ops_sandbox.sql` (one
`e2e.<role>@truckbuck.test` login per role, leads) and `supabase/seed/ops_blueprint_sandbox.sql`
(shippers, transporters, trucks, drivers, 20 bookings across every state, trips, finance).
`ops_sandbox_remove.sql` removes it all.

## Open TODOs

- Message templates editor arrives with the communication hub (phase 7).
- Holidays are stored; SLA timers that pause on them come in phase 8.
- Saved view names use the browser prompt; replace with a small dialog.
- Supabase Auth: turn on leaked password protection (Auth settings).
- Redeploy the live console: the search response shape changed.

## Decisions needed (client)

1. The real `allowed_email_domains` and named exceptions for the TruckBuck account.
2. Whether to turn on an office IP allowlist, and the addresses.
3. Idle timeout: keep 30 minutes or change it.
4. Operations values marked provisional in Settings (first-contact SLA, offer timeout, escalation
   hours, check-call interval, advance %).
