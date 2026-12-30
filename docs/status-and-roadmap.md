# TruckBuck web: status and roadmap

Where the project stands and what comes next. Last updated: 18 December 2026.

Detailed reports live elsewhere; this page links to them rather than repeating them:

- Marketing site plan: [blueprint.md](blueprint.md)
- Ops Console design: [ops-blueprint.md](ops-blueprint.md), phase reports in [ops-console/](ops-console/)
- Everything that needs a person (keys, providers, settings, decisions):
  [ops-console/manual-inputs-and-follow-ups.md](ops-console/manual-inputs-and-follow-ups.md)
- Access rules: [SECURITY.md](../SECURITY.md)

> Newer than this page: the [FR8 plan](fr8-parity-plan.md) and the client's
> [requirements of 26 December 2026](client-requirements-2026-12-26.md) (Phase 10, launch target February 2027).

## 1. In one paragraph

The public marketing site is built and live. The Ops Console (the BPO agents' system of record)
has **7 of the client's 12 phases live in the production database**: blueprint, foundation, directory
and KYC, booking desk, dispatch, the trip control tower (9 December) and the communication hub
(16 December, with mock providers only). With those, an agent can take a call, book a load with a server-priced quote, get a vetted transporter
to accept it, follow the trip by check-calls and close it with a verified POD. **Next is the
go-live gate**: one real shipper booking handled from call to POD inside the console. Every external provider (KYC, WhatsApp, SMS,
telephony, maps) is still a mock or missing a key, so no real message leaves the console yet.

## 2. What has been done

### 2.1 Workspace and shared packages

| Area     | What exists                                                                                                               |
| -------- | ------------------------------------------------------------------------------------------------------------------------- |
| Monorepo | pnpm + Turborepo; shared TypeScript and ESLint presets ([ADR 0001](adr/0001-monorepo-tooling.md))                         |
| Packages | `@truckbuck/ui` (token-driven design system, brand assets, the buck logo), `types`, `utils`, `api-client`, pricing engine |
| Quality  | Vitest unit tests, Playwright E2E, GitHub Actions CI, commitlint, lint-staged hooks                                       |

### 2.2 Marketing site (`apps/marketing`, truckbuck.in)

Next.js site, finished in its own 9-phase plan ([blueprint.md §9](blueprint.md#9-phase-plan-owners-referenced-above)):

- Homepage, shipper and transporter pages, Hindi and Tamil translations.
- Trust, safety, company and support pages.
- Technical SEO and generated city and lane pages.
- Lead forms with rate limits and Turnstile, a fare estimate, Web Vitals, analytics.
- Staging on the `staging` branch as a Vercel Preview, never indexed ([staging.md](staging.md)).

### 2.3 Ops Console (`apps/admin`, ops.truckbuck.in)

Vite + React + TanStack Query, on Supabase. Built against the client's _Phase-by-Phase Build
Prompts_. All phases keep the same rules: every write audited with who, when, before, after and
reason; access enforced by RLS in the database; the service-role key only on the server; phone
numbers masked; keyboard-first; 1366×768 in light and dark; IST and Indian formats; unit, RLS and
E2E tests per phase.

| Client phase                           | Status                   | What an agent can do now                                                                                                                                                                                                                                                      | Report                                                               |
| -------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1. Ops blueprint, roles, data model    | **Done**                 | (Design) Roles as permission data, the full table set for all 12 phases, booking state machine                                                                                                                                                                                | [ops-blueprint.md](ops-blueprint.md)                                 |
| 2. Foundation                          | **Done**                 | Sign in (domain and IP rules, idle timeout), staff invites, roles grid, audit history on every record, global search under 300 ms, saved views, logged CSV export, settings and holidays, live notifications, presence                                                        | [phase-1](ops-console/phase-1.md), [phase-2](ops-console/phase-2.md) |
| 3. Directory and KYC verification      | **Done**                 | Shippers, transporters, trucks, drivers; document upload to a private bucket with audited 10-minute links; review with checklist and maker-checker; expiry reminders and auto-blocking; bank changes with finance approval; duplicate finder and merge                        | [phase-3](ops-console/phase-3.md)                                    |
| 4. Booking desk                        | **Done**                 | Book a repeat shipper in under 60 s while on the call; fare priced on the server from the rate card; below-floor fares need an approval; quote PDF; full booking timeline                                                                                                     | [phase-4](ops-console/phase-4.md)                                    |
| 5. Dispatch and matching               | **Done**                 | Dispatch queue; ranked candidates with an 8-part score; offer to one or many; record accept, decline or counter; counters above margin need a lead's approval; first accept wins; assign and change truck and driver; offers expire and cascade every minute                  | [phase-5](ops-console/phase-5.md)                                    |
| 6. Trip control tower, exceptions, POD | **Done**                 | Trip board with overdue lane and delay risk, map (OpenStreetMap), my check-calls queue; check-calls created every 5 min by rule; one-form call outcome; exceptions with playbook, owner and SLA; detention timers; POD upload with maker-checker verify; public tracking link | [phase-6](ops-console/phase-6.md)                                    |
| 7. Communication hub                   | **Done, mock providers** | Messages really leave the queue; WhatsApp replies accept offers and move trips; shared inbox; template manager; calls with a required outcome; SMS fallback, quiet hours and rules per message. All on mock providers                                                         | [phase-7](ops-console/phase-7.md)                                    |
| 9. Finance                             | **Done on staging**      | Invoice on verified POD with GST and a PDF; credit notes; payments, ageing, reminders and credit control; payouts with TDS, a second approver and a bank file; margin, month lock, Tally and tax registers. Real accounts stay locked until the CA confirms the tax rules     | [phase-9](ops-console/phase-9.md)                                    |
| 8. Tickets, disputes, escalations      | **Done on staging**      | Tickets with business-hour deadlines from bookings, calls, chats and serious exceptions; automatic escalation; dispute money with approval limits that finance applies; customer scores that feed transporter ratings ([report](ops-console/phase-8.md))                      |
| 10–12                                  | Not started              | —                                                                                                                                                                                                                                                                             |                                                                      |

Edge Functions in use: `staff-invite`, `document-url`, `kyc-check` (mock provider), `fare-quote`,
`quote-pdf`; on staging also `comms-send`, `whatsapp-webhook`, `telephony-call`, `telephony-webhook`.
Scheduled jobs: message sender (every minute, staging), dispatch sweep (every minute), trip sweep (every 5 minutes), ticket sweep (every 5 minutes, staging), document expiry (daily 06:00 IST),
marketing cache prune (daily 03:00 IST).

### 2.4 Environments

| Environment | Supabase project                    | Notes                                                                                                                                                                                   |
| ----------- | ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Production  | `piomhjqpszgovxsqpuyo`              | All migrations applied except Phases 9 and 8 (`20261216*`, `20261217*`). Also holds the sandbox data the E2E tests use, so it has been acting as dev too.                               |
| Staging     | `dixpimxxwbuvvsfurofj` (new, 8 Dec) | A copy of production: same 41 migrations, data, storage files and edge functions. Scheduled jobs turned on. Claude reaches it through the `supabase-staging` MCP server in `.mcp.json`. |

Git: `staging` is pushed and is 8 commits ahead of `main`. Vercel serves the marketing site's
staging from that branch. The live console at ops.truckbuck.in is still the Phase 2 build: phases
3–7 are **not deployed** there yet.

## 3. Open items before go-live

The full list with owners is in
[manual-inputs-and-follow-ups.md](ops-console/manual-inputs-and-follow-ups.md). The ones that
block a real pilot:

**Client decisions (asked before Phase 4, still open):** commission model; shipper credit and
transporter advance terms; cancellation, detention and halting charges; GST treatment for GTA
services (confirmed by a CA); telephony, WhatsApp and SMS providers with seat count and shift
hours; day-one languages; pilot shipper cluster and lanes; what a spot / market truck must show
before it can be dispatched.

**Keys and providers:** KYC and penny-drop provider; WhatsApp Business number and approved
templates (all drafts today, in en, hi, ta); Google Maps server key (distance is straight line ×
1.3 until then); `OPS_CONSOLE_ORIGINS` listing every console URL; leaked-password protection in
Supabase Auth.

**Data:** real documents approved for every active truck; transporter lanes (`service_lanes`) for
the pilot transporters; real staff email domains and office IPs; confirmed values for the
provisional settings (offer timeout, batch size, margin, SLAs).

**Environment:**

1. Point the staging console and the marketing site's Preview env at the staging project (its URL
   and publishable key), and set its Edge Function secrets, which a copy does not bring over.
2. From now on, apply each new migration to staging first, then production.
3. Move E2E sandbox data and test runs to staging, so production holds only real records.
4. Redeploy ops.truckbuck.in with phases 3–7 (the database already has them).

## 4. The phases ahead

The client's plan: **phases 1–6 are the minimum to take live bookings**. After Phase 6, run the
go-live gate, then order phases 7–12 by what hurts most in the pilot. Recommended order and
what each needs:

| Order | Phase                                      | Goal                                                                            | Main pieces                                                                                                                                                                                                                                                                                                              | Waiting on                                                |
| ----- | ------------------------------------------ | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| 1     | **6. Trip control tower, exceptions, POD** | Every active trip followed to proof of delivery, mostly by agent check-calls    | Live board by trip state with delay risk; map for trips with a location; check-call tasks created by pg_cron; one-click call outcome; driver WhatsApp quick replies (parsed later in 7); exceptions with severity, owner, SLA and playbook; detention timer; POD upload and verification; tokenised public tracking link | Detention rules (decision); Maps key for the map view     |
| —     | **Go-live gate**                           | One real shipper booking handled from call to POD inside the console            | Redeploy the console; pilot data loaded; staff accounts; run on staging first                                                                                                                                                                                                                                            | Pilot shipper and lanes                                   |
| 2     | **7. Communication hub**                   | Calls and WhatsApp inside the console; customer numbers never on agents' phones | Click-to-call and inbound screen-pop (telephony adapter); IVR by language; mandatory call disposition; shared WhatsApp inbox; template manager; **send everything queued since Phase 3**; WhatsApp replies accept or decline offers; SMS fallback; notification rules                                                    | Telephony, WhatsApp and SMS providers; approved templates |
| 3     | **9. Finance**                             | A balanced ledger per booking: receivable − payable = margin                    | GST invoices after POD with series per financial year; receivables ageing, credit limits, reminders, payments; transporter advance and balance with maker-checker payouts and UTR; TDS; commission plans; Tally export; month-end lock                                                                                   | Commission model, payment terms, GST treatment (CA)       |
| 4     | **8. Tickets, disputes, escalations**      | Every complaint tracked to resolution within SLA                                | Tickets from calls, WhatsApp and exceptions; SLA policies honouring business hours and holidays; escalation matrix; money disputes that post finance adjustments; CSAT and trip ratings                                                                                                                                  | SLA targets; dispute approval threshold                   |
| 5     | **10. BPO workforce**                      | Agents never hunt for work; leads see the floor live                            | One "My work" queue with next-item; routing by skill, language and capacity; shift handover; team-lead live wall; per-agent metrics; QA sampling and scorecards; training sandbox; knowledge base (SOPs in [sops/](sops/))                                                                                               | Seat count, shift hours, QA scorecard                     |
| 6     | **11. Reports and dashboards**             | Every number drills down to its rows, loaded in under 2 s on a year of data     | Role-aware home dashboards; funnel, lane, transporter, shipper, ops, finance and workforce reports; materialised views refreshed by pg_cron; `docs/metrics.md`                                                                                                                                                           | KPI definitions agreed                                    |
| 7     | **12. Hardening, pilot, training**         | Two-week pilot with no P1 bugs in the last five days; client sign-off           | RLS test matrix and IDOR checks; DPDP retention, export and delete; PITR and a restore drill; Sentry and alerts; idempotent webhooks with replay; load test (50 agents); UAT scripts; Excel import; training decks; RUNBOOK and ARCHITECTURE docs                                                                        | Pilot cluster, agents, training language                  |

Why this order: Phase 7 comes first after the gate because offers, quotes, assignment notices and
document requests are all queued but unsent since Phases 3–5, so the pilot leans on manual calls
until it lands. Finance (9) comes before tickets (8) because the pilot runs alongside the current
Excel process and invoices are the first thing it needs to stop doing by hand; disputes in 8 also
post into the finance ledger. Phases 10–12 scale and harden what the pilot proves.

### Smaller items to slot in

These don't need a phase of their own:

- Shipper-transporter rules screen (preferred or blocked, on the shipper page); today rules are added in SQL.
- Spot / market truck fallback, once the client decides what such a truck must show.
- Merge for trucks and drivers; truck type as a picker on the transporter page.
- Rate limit on `fare-quote`; nightly sweep for orphan files in storage.
- Quote PDF fonts for Hindi and Tamil names (embed Noto).
- Real KYC and penny-drop adapters when the provider is chosen.
