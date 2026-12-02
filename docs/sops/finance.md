# SOP: Finance

**Goal:** every delivered booking is invoiced within a day of POD verification, receivables are
chased on time, and every payout has two people on it.

## Daily

1. Invoice queue: bookings in POD verified. Check the ledger (fare, extras, deductions, GST), then
   issue the invoice. Tax rules to be confirmed with the CA.
2. Receivables: ageing 0–15, 16–30, 31–60, 60+. Record payments (mode, reference, date, TDS).
3. Payables: advance on loading, balance after POD. Prepare payouts (maker).
4. Approve payouts prepared by someone else (checker); record UTR when paid.

## Never

- approve a payout you prepared (the database refuses it anyway);
- change a bank account and pay out on the same day;
- edit an amount without a reason.

## Escalate to the ops manager when

- a shipper is past credit terms (consider credit hold);
- a dispute changes an amount (needs a decision record);
- a payout fails or bounces.
