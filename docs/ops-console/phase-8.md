# Ops Console: Phase 8 report (tickets, disputes, escalations)

Client phase document: **Phase 8 — Tickets, disputes and escalations**. Builds on
[phase-7.md](phase-7.md) and [phase-9.md](phase-9.md), which came first.
Access rules: [SECURITY.md §1b](../../SECURITY.md#1b-ops-console-appsadmin). Day-to-day steps:
[sops/tickets.md](../sops/tickets.md).

**State on 18 December 2026:** built and tested on **staging** only. Production has neither Phase 9
nor Phase 8; Phase 9 has to go there first.

## Decisions taken at the start

| Question              | Decision                                                                                                                      |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Deadlines             | First reply / solved: urgent 15 min / 4 h, high 30 min / 8 h, normal 2 h / 24 h, low 4 h / 48 h                               |
| Which hours count     | Business hours only (08:00 to 22:00, Monday to Saturday), holidays skipped. 24 hours is therefore almost two working days.    |
| Who approves money    | Team lead up to ₹5,000, ops manager up to ₹50,000, super admin above. Never the person who proposed it. Always with a reason. |
| Scores from customers | WhatsApp asks for 1 to 5 when a ticket is solved, and asks the shipper once after delivery                                    |
| Automatic tickets     | Accident and damage or shortage exceptions only                                                                               |

## What was built

| Feature        | What people can do                                                                                                                                                                                                                                            | Migration        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| F1 Ticket desk | Open a ticket from a booking, shipper, transporter, call or chat; take it, hand it over, note, alert a colleague, solve with a code, reopen within 7 days. The clock stops while waiting for the customer. One timeline with trip events, calls and messages. | `20261217090000` |
| F2 Escalation  | A job every 5 minutes warns the owner at 75% of the time, alerts team leads when late, ops managers 4 business hours later and super admins 8 hours after that. "Escalate now" with a reason. Solved tickets close after 3 days.                              | `20261217090100` |
| F3 Disputes    | Propose a credit for the shipper or a deduction from the transporter; a second person approves within their limit; finance applies it as an invoice line, a credit note or a payout deduction. A ticket cannot close while approved money is not applied.     | `20261217090200` |
| F4 Scores      | Customers answer 1 to 5 on WhatsApp, or an agent types in what they said on a call. 1 and 2 alert team leads. Three or more trip scores become the transporter's rating, which dispatch matching already uses. A 30-day summary sits on top of `/tickets`.    | `20261217090300` |

Console code is in `apps/admin/src/tickets/` and `apps/admin/src/finance/dispute-money.tsx`.

## How it works

- **Only functions write.** Nobody can insert or edit a ticket, timeline entry, dispute amount or
  score directly.
- **When a reply counts as a score.** The message is only a number from 1 to 5, and it either quotes
  our question or exactly one question is open from the last 7 days and no colleague has written to
  them since. Everything else goes to the inbox.
- **Who is asked.** Shippers and transporters who know about the ticket. Drivers are not: for them 1
  to 5 are the trip steps.
- **Finance keeps its own second person.** An approved credit on an issued invoice still needs the
  normal credit note approval.

## Settings

| Key                                        | Now                                                |
| ------------------------------------------ | -------------------------------------------------- |
| `ticket_sla`                               | The deadlines above, in business minutes           |
| `ticket_escalation`                        | 75%, 240 and 720 business minutes                  |
| `ticket_autoclose_days`                    | 3                                                  |
| `dispute_approval_limits`                  | 5,000 and 50,000 rupees in paise; super admin none |
| `business_hours` and the holidays calendar | Already there; now used for ticket deadlines       |

## Tests

SQL tests in `supabase/tests/rls/`: `ops_tickets.sql`, `ops_ticket_escalation.sql`,
`ops_disputes.sql`, `ops_ratings.sql`. Browser tests: `phase8-tickets` and `phase8-disputes`
(`.spec.ts`; scores are part of the second). Each run leaves two closed test tickets in the sandbox.

**Results on 18 December 2026 (staging)**

- Passed: all four SQL tests; 128 unit and component tests; types, lint, dependency and colour
  checks; build; both browser tests.
- One dispute from a damage report to the end, then undone: opened by itself, escalated, ₹1,000
  credited on the invoice, solved, scored on WhatsApp, closed by itself. The journal balanced.
- Shared functions changed, so older tests ran again and passed: `ops_invoices.sql`, the exception and
  POD parts of `ops_trip_control.sql`, the message and reply parts of `ops_comms.sql`, and 22 browser
  tests from Phases 5, 6, 7 and 9.
- Looked at in light and dark at 1366×768: the ticket list and a ticket. Not the dispute list in
  Finance or the score panel on a booking.
- Supabase advisors: only the expected kinds of warning.

**Not checked**

- 9 older browser tests were skipped because `E2E_WEBHOOK_SECRET` or `E2E_MARKETING_URL` is not set:
  WhatsApp replies, inbox, calls and the public tracking page.
- `ops_receivables.sql`, `ops_payouts.sql`, `ops_finance_ledger.sql` and `ops_finance_close.sql` were
  not run again.
- **The rollbacks have not been run in full.** Undoing the F4 changes to shared functions works; steps
  that drop tables and columns need a person to confirm them.
- No real WhatsApp message has been sent; the message provider is still a mock.

## Not in this phase

A ticket page for customers, tickets by email, routing by skill or workload (Phase 10), charts
(Phase 11), insurance claims.

## Needed before real use

1. Phase 9 in production, then Phase 8.
2. Approval of the new message templates in English, Hindi and Tamil: `ticket_ack`,
   `ticket_resolved`, `trip_rating_request`.
3. A check that the business hours and the holiday calendar are right, because deadlines follow them.
