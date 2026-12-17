# Ops Console: Phase 9 report (finance)

Client phase document: **Phase 9 — Finance**. Builds on [phase-7.md](phase-7.md).
Access rules: [SECURITY.md §1b](../../SECURITY.md#1b-ops-console-appsadmin). Day-to-day steps:
[sops/finance.md](../sops/finance.md).

**State on 17 December 2026:** built and tested on **staging** only. Production has none of it. Until
the CA's confirmation is recorded, a real account cannot issue an invoice or approve a payout.

## Decisions taken at the start

| Question            | Decision                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------- |
| What we invoice     | The full freight. Margin is fare minus transporter cost.                                          |
| Tax rules           | Settings. The sandbox uses provisional values; real accounts stay locked until the CA confirms.   |
| Transporter balance | Payable once the POD is verified, whether or not the shipper has paid.                            |
| Paying transporters | A second person approves, finance uploads a bank file, then records the UTR. No money moves here. |

## What was built

| Feature        | What finance can do                                                                                                                                                                                                                                                      | Migration        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------- |
| F1 Ledger      | Double-entry journal that only functions write and nobody edits. Advance and balance appear by themselves from the trip. A Money panel on each booking. Tax rules with a two-person CA confirmation that lapses when a rule changes.                                     | `20261216090000` |
| F2 Invoices    | Queue of verified PODs with a 24-hour target; extras and deductions; CGST and SGST, IGST or reverse charge; numbers without gaps per financial year; PDF; credit notes with a second approver.                                                                           | `20261216090100` |
| F3 Receivables | Ageing; one payment over many invoices with TDS; money on account; bounced payments; statements; daily reminders at 09:30 IST; write-offs with a second approver. Booking for a shipper on hold or over the limit needs `bookings.approve` and a reason.                 | `20261216090200` |
| F4 Payouts     | TDS by PAN type, limits and the small-fleet declaration; one payout per transporter; blocked without a bank account or within 24 hours of a change; second approver; bank file; UTRs one by one or pasted; failed payments put the loads back; deductions with a reason. | `20261216090300` |
| F5 Month end   | Overview of what needs doing; margin by booking, shipper, transporter and lane; checklist and two-person month lock, reopened only by a super admin; Tally vouchers (XML), GST sales register, TDS register.                                                             | `20261216090400` |

Console code is in `apps/admin/src/finance/`; `/finance` has the tabs Overview, Invoices, Receivables,
Payouts, Month end and Tax rules.

## How it works

- **Booking state follows the money.** Nobody sets invoiced, paid or settled by hand. A booking settles
  when the shipper has paid and the transporter has been paid, in either order.
- **Two people** on CA confirmation, credit notes, write-offs, payouts and month locks
  (`finance.approve`; ops managers do not have it).
- **TDS.** Nothing while each load is within ₹30,000 and the year within ₹1,00,000. A load over the
  first limit is liable by itself. Once the year passes the second, everything is, including what was
  paid earlier without TDS. No PAN means 20%.
- **Bank file.** The only place full account numbers leave the database: approvers only, approved
  payouts only, logged each time, not stored. A payout already in a file is left out of the next
  one, so it is not paid twice. "File again" makes a new file for one payout.
- **Reminders** go 3 days before the due date, on it, and 7 and 15 days after; the last also makes a task.

## Changes from the plan

- The bank file is a database function (`ops_payout_file`), not an Edge Function. Same checks and log,
  one part fewer to deploy.
- The ageing export sits on the Receivables tab.

## Settings

| Key                         | Now                           | Who decides                    |
| --------------------------- | ----------------------------- | ------------------------------ |
| `gst_rules`, `gst_details`  | 5% forward, SAC 996511 (test) | CA                             |
| `tds_rules`                 | 1% / 2% / 20% (provisional)   | CA                             |
| `invoice_series`            | `TB` and `TBC`                | Finance                        |
| `payment_reminder_days`     | -3, 0, 7, 15                  | Finance                        |
| `payout_bank_cooloff_hours` | 24                            | Finance                        |
| `payout_file_columns`       | A generic layout              | Your bank's bulk upload format |
| `tally_ledgers`             | Common names                  | Accountant                     |

## Tests

SQL tests in `supabase/tests/rls/`: `ops_finance_ledger.sql`, `ops_invoices.sql`,
`ops_receivables.sql`, `ops_payouts.sql`, `ops_finance_close.sql`. Browser tests:
`phase9-invoices`, `phase9-receivables`, `phase9-payouts` and `phase9-month-end` (`.spec.ts`); they need
`E2E_STAFF_PASSWORD` and leave the sandbox as they found it, apart from reversed records.

**Results on 17 December 2026 (staging)**

- Passed: all five SQL tests and `ops_blueprint.sql`; 117 unit and component tests; types, lint,
  dependency and colour checks; build; 9 of 9 browser tests.
- One sandbox booking taken from verified POD to settled through the console's own functions, then
  undone: receivable and payable end at zero, and the saved margin equals fare minus cost.
- Looked at in light and dark at 1366×768: Overview, Receivables, Payouts and Month end.
- Supabase advisors: only the expected kinds of warning.

**Not checked**

- **The rollbacks have not been run in full.** Undoing the changes to shared functions works; the
  steps that drop tables and columns need a person to confirm them.
- The Tally file is well formed and balanced, but has not been imported into Tally.
- The bank file has not been tried on a bank's site.

## Notes

- Staging records F2, F3 and F4 as several migrations, because small fixes followed. The repository has
  one file each with the same content.
- In Tally, "Sales" vouchers carry no item details; GST returns should come from the GST register.
- The sandbox seed gives Transport Co 8 and 12 a PAN and a made-up bank account, so payouts can be tested.

## Not in this phase

E-invoicing (IRN) and e-way bills, automatic bank payments, bank statement import, GST filing, and
money disputes from tickets (Phase 8).

## Needed before real invoices

1. From the CA: GST mode, rate and SAC; TDS rates, limits and section. The sample rate card quotes 12%
   GST, which may be out of date for transport; quotes may need correcting too.
2. TruckBuck's GSTIN, legal name and address.
3. The bank's bulk payment format and the ledger names used in Tally.
4. Who the second approver is, the detention rate, and approval of the new message templates
   (`invoice_sent`, `payment_reminder`, `payment_receipt`, `payout_advice`).
