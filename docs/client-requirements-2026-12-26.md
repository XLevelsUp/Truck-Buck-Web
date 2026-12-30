# Client requirements, 26 December 2026

From a meeting with the client, passed on in writing the same day. "Built today" was checked against this repository, not against the
running apps. **Nothing in this document is built because of it yet**; the work is Phase 10 in
[fr8-parity-plan.md](fr8-parity-plan.md). Where this differs from the decisions of 23 December
([app-team-sync.md, section 7](app-team-sync.md#7-decisions-taken-on-23-december-2026)), this newer document wins.

Still in force: database changes on staging only, prices marked sample until the rate sheet is ready, and FR8's flows but not its
text, logos or design.

## 1. What the client asked for

| Topic                | Requirement                                                                                                                                                                                                                          | Built today                                                                                                                        | What changes                                                                                                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Customer payment     | Full fare online, upfront, through HDFC's payment gateway                                                                                                                                                                            | 90% after loading and the rest after the invoice, or all on delivery. Test mode only                                               | **Changed.** One full payment. The other options go                                                                                                                                                                 |
| TruckBuck's income   | **Updated later the same day:** an open 5% commission on the full fare, with no minimum and nothing hidden. On ₹25,000 the customer pays ₹25,000, the load is posted at ₹25,000, TruckBuck keeps ₹1,250 and the trucker gets ₹23,750 | Truckers are offered 88% of the fare (`target_cost_pct`), and never see the full fare                                              | **Changed.** 5% in place of the 88%, and truckers see the fare, the commission and what they receive. Replaces the first version (at least ₹1,000 up to ₹20,000, 5% above) and settles the "hiring charge" question |
| Completion incentive | 1% of the full fare to the trucker, out of TruckBuck's commission                                                                                                                                                                    | Nothing                                                                                                                            | **New**                                                                                                                                                                                                             |
| Referral bonus       | ₹10 for each referred driver who logs in and is verified, as wallet cash they can withdraw                                                                                                                                           | The code is saved when a truck owner signs up. Nobody is given a code, there is no reward, and drivers cannot log in to the portal | **Changed** from "save only". Needs driver login, own codes, a trucker wallet and withdrawals                                                                                                                       |
| Coins                | None                                                                                                                                                                                                                                 | None                                                                                                                               | Nothing                                                                                                                                                                                                             |
| Login codes          | WhatsApp from the client's Business number, SMS through textbee.in as backup                                                                                                                                                         | The portal asks for SMS. The app team has a WhatsApp sender with no SMS backup                                                     | Provider now named. Shared work with the app team                                                                                                                                                                   |
| Prices               | XLU prepares a rate sheet from market rates, per lane and truck type                                                                                                                                                                 | Sample rates                                                                                                                       | Load the sheet, then remove the sample marks                                                                                                                                                                        |
| Trucker papers       | RC, driving licence, Aadhaar, PAN and a bank passbook upload                                                                                                                                                                         | RC, licence, PAN and bank proof are required. Aadhaar can be uploaded but is optional                                              | Aadhaar becomes required. Nothing for the passbook: the portal already requires a "Cancelled cheque or passbook" upload                                                                                             |
| Customer papers      | PAN or GST, one of them required                                                                                                                                                                                                     | GSTIN is optional and PAN is not asked for                                                                                         | **New** check at sign-up                                                                                                                                                                                            |
| Everything else      | As FR8: truck types, cancellation, halting, e-way bill after loading, payout timing, invoices, languages                                                                                                                             | Truck types and the cancellation and halting method are built, with sample amounts                                                 | See the questions below                                                                                                                                                                                             |
| Launch               | All India, target February 2027. More than 5 staff panel users. Logo and colours are ready                                                                                                                                           | Service cities are sample data                                                                                                     | Real cities, staff accounts and brand files                                                                                                                                                                         |

## 2. Questions to settle

**These block building the part they belong to**

1. _Settled:_ the commission is 5%, so a ₹25,000 load pays the trucker ₹23,750.
2. _Settled:_ there is no ₹1,000 minimum.
3. _Settled:_ truckers see the full fare, so the 1% incentive reveals nothing. After the incentive TruckBuck keeps 4%: ₹1,000 on ₹25,000.
4. **When is "upfront"?** Suggested: after staff confirm the booking and before truckers see the load, with a full refund if no truck is found.
5. **Referral:** who earns the ₹10 (drivers, truck owners or both), and is there a smallest amount for withdrawal?
6. **Cancellation and halting amounts.** "Same as FR8" covers the method, which is built. FR8's own amounts are not ours to copy under the
   standing rule, so the client should send or approve TruckBuck's. Ours stay marked sample.

**For the CA, before real money moves**

7. TruckBuck is not GST-registered yet, but quotes and online payments **add GST to the fare today** (12% in the sample rate cards). What may be
   charged and what paper may be issued before registration? This must be settled before the first real payment, not only before invoices.
8. Does e-way bill creation work without a GSTIN, or is a separate transporter enrolment needed?
9. TDS on trucker payouts, the incentive and the referral bonus, and GST on the 5% commission.
10. Holding customers' full fares until the trip is done, and holding withdrawable cash for truckers: legal advice is needed on both.

**Papers**

11. Truck insurance, permit and fitness are required today before a truck can take a load, but are not in the client's list. Suggested: keep them.
    The account number and IFSC are also still needed, alongside the passbook, to pay anyone.

## 3. Needed from the client

- HDFC merchant account. Not applied for yet; ask HDFC whether it needs GST registration first.
- GST registration, and the legal company details.
- Access to the WhatsApp Business number, and an approved login code template.
- A textbee.in account. As we understand it, it sends from a SIM in an Android phone. Check daily limits, DLT rules and what happens when the phone is
  off before relying on it for logins. Not verified here.
- Support phone number and email.
- Logo and colour files, and the names and roles of the staff users.

## 4. Needed from XLU

- The lane rate sheet: from, to, truck type, rate and the date it was checked. Use market sources, not FR8's published rates.
