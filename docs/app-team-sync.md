# Working with the mobile app team

What the app team has built on the shared Supabase project, how it fits the web, and what is still to be agreed.
Based on their handover note of 23 December 2026, checked against our code and the staging database the same day.
Their code (`XLevelsUp/Truck-Buck-App`) was not reviewed.

Answers marked **Fact** describe what is built. **Decided** means chosen on 23 December 2026 (section 7), though not built yet unless
it says so. **Proposed** is the web side's suggestion and is **not decided**.

## 1. What the app has

- Everything of theirs is named `mobile_*`, plus the private bucket `mobile-kyc` and the Edge Functions `send-whatsapp-otp`
  and `mobile-delete-account`. All of it is on staging only.
- Their 16 SQL files are applied by hand and are **not in our migration list**. Do not drop or change `mobile_*` objects, and
  tell them before changing `service_areas`, `truck_types`, `staff`, `portal_memberships` or `bookings`, which they read.
- Truck owner onboarding is built on their own tables (`mobile_transporters`, `mobile_trucks`, `mobile_drivers`,
  `mobile_kyc_documents`, `mobile_bank_accounts`), with server-only review functions and no review screen.
- Booking, offers, trips, tracking and POD are not built in the app. The note asks for functions that the portal already has.

## 2. Where the two sides clash

| #   | Clash                                                                                                                                                                  | Effect                                                                                                                                                 | Status                                                                            |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| 1   | An owner registered in the app exists only in `mobile_*` tables.                                                                                                       | Not in the console, cannot see or accept loads. `active` in the app does not mean verified in the console.                                             | Decided: move to the console's tables                                             |
| 2   | `send-whatsapp-otp` will be the project's Send SMS hook, so it handles **every** phone login, the portal's too. Their note says only that staff logins are unaffected. | Portal codes would arrive by WhatsApp while the portal says "SMS". People without WhatsApp could not sign in.                                          | Decided: WhatsApp first, then SMS. Do not switch on before the SMS fallback works |
| 3   | `mobile_deletion_target` checks `staff`, `portal_memberships` and `bookings.requested_by`, but not `transporter_portal_access`.                                        | A truck owner who uses the portal could have their login deleted, and the access row goes with it.                                                     | App team to add the check                                                         |
| 4   | The app lets one number be customer and truck owner. The portal refuses (`shipper_account`).                                                                           | The same person is allowed in one place and refused in the other.                                                                                      | Decided: allow both. The portal must change                                       |
| 5   | Turning on CAPTCHA for the portal applies to the whole Supabase project.                                                                                               | App logins fail unless the app sends a token.                                                                                                          | Agree before switching on                                                         |
| 6   | The app allows the same PAN on two accounts. The portal refuses a PAN already registered (`pan_taken`).                                                                | Moving app owners across will meet duplicates.                                                                                                         | Decision 6                                                                        |
| 7   | Portal migrations use `mobile_profiles` and `mobile_complete_sign_up`.                                                                                                 | On production, their profile and account files (`20261219120000`, `20261219130000`) must go in **before** `20261222090000_portal_shipper_booking.sql`. | In the launch checklist                                                           |

## 3. Answers to their decisions (section 8.1 of their note)

| #   | Topic                   | Answer                                                                                                                                                                                                                                                                                                                                    |
| --- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Reference tables        | **Fact:** already closed. On staging all seven are readable by staff only.                                                                                                                                                                                                                                                                |
| 2   | Sample data             | **Fact:** `20261123130100_sample_seed.sql` adds truck types, rates, cities and lanes marked `is_sample`, plus FAQs. No people or bookings. The site hides sample rows on production unless `ALLOW_SAMPLE_DATA` is set. Real data must replace them before launch.                                                                         |
| 3   | Identity link           | **Fact:** the web never links by phone or GSTIN alone. Team members get an invite. Staff give a number access to an existing truck owner, and the person joins after signing in. A customer whose phone is already known gets a new record flagged for merging. **Proposed:** the app follows the same rule, so no automatic phone match. |
| 4   | Where app owners live   | **Decided:** in the console's tables, through the existing `portal_owner_*` functions. No second review screen. Gaps are in section 5.                                                                                                                                                                                                    |
| 5   | Self sign-up            | **Fact:** `portal_register_shipper` makes an active customer. `portal_register_transporter` makes an owner in `documents_pending`. **Proposed:** the app uses both.                                                                                                                                                                       |
| 6   | Duplicates              | **Proposed:** flag for staff, as they suggest. **Fact:** the portal already refuses a known PAN or GSTIN and asks the person to call.                                                                                                                                                                                                     |
| 7   | WhatsApp opt-in         | **Fact:** nothing reads `mobile_consents` today. New customer and owner contacts start as not opted in. Drivers start as **opted in** by default. **Proposed:** feed `whatsapp_updates` into the contact, and review the driver default.                                                                                                  |
| 8   | Languages               | **Fact:** te, kn and ml users already fall back to English when they register. **Proposed:** keep that for now.                                                                                                                                                                                                                           |
| 9   | Account deletion        | **Decided:** keep business records, remove the login and personal data. How long to keep them needs the client's legal advice.                                                                                                                                                                                                            |
| 10  | App actions on our data | **Fact:** the functions exist for booking, accepting, assigning, signed LR and POD. They run as the signed-in user. **Proposed:** the app calls them, with no request tables.                                                                                                                                                             |
| 11  | Offers                  | **Decided, and built:** owners accept or decline without staff, and the first to accept wins. No counter-offers, as on FR8. Load board acceptances use channel `app`.                                                                                                                                                                     |
| 12  | Bookings                | **Fact:** no `enquiries` row is needed. `portal-booking` prices on the server and makes a `requested` booking that staff confirm within 30 minutes. Nothing auto-confirms.                                                                                                                                                                |
| 13  | Money                   | **Fact:** customer functions never return owner cost or margin, and owner functions never return the customer's fare. **The owner half must be reviewed:** a hiring charge (section 7) shows the owner the freight it is taken from.                                                                                                      |
| 14  | Push                    | **Fact:** a queue and a sender exist for browsers only. **Proposed:** the app team builds the native sender on the same queue, after we add a place for app tokens.                                                                                                                                                                       |

## 4. Answers to the changes they asked for (section 8.2)

| #   | Asked for                                       | Answer                                                                                                                      |
| --- | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| 1   | Trailer, Bulker and Tipper truck types          | **Decided:** FR8's list only. The 40 ft trailer is added. Bulker and Tipper are not offered, so the app should remove them. |
| 2   | `tds_declaration` document type                 | Not there yet. To be added with the move of app owners.                                                                     |
| 3   | `referral_code` on owners                       | **Decided:** add the field and save the code. No rewards.                                                                   |
| 4   | Which `client_account_id`                       | `truckbuck`. The server functions set it; the app must not send it.                                                         |
| 5   | Folder rule for `kyc-documents`                 | The app does not choose the path. It asks `trip-documents` (`owner_paper_upload`) for a signed upload.                      |
| 6   | `transporters.preferred_truck_types`            | `truck_types.slug` values, such as `lcv-14ft`.                                                                              |
| 7   | `app` as an enquiry source                      | Not needed if the app books through `portal-booking`.                                                                       |
| 8   | Safe functions for offers, assignment and trips | Built for owners. **Not built for drivers.**                                                                                |

## 5. Work this leaves on the web side

Nothing here has been started.

- **Move app owners to the console:** add the TDS paper and referral code; decide how a removed truck or
  driver is handled, since the portal only makes them inactive; plan a one-time move of existing app owners and their photos.
- **Two roles on one number:** remove the `shipper_account` refusal and add a role switch to the portal.
- **Drivers:** sign-in link to `drivers`, trip list, trip steps, location and POD. `app.ingest_trip_ping` already accepts
  `driver_app` locations, but only from the server.
- **Alerts:** store app tokens and let the queue include people without a browser registered.
- **Sign-in wording:** change "SMS" on the portal if the WhatsApp hook is switched on.
- **Driver consent:** review `drivers.whatsapp_opt_in`, which defaults to true.
- **Account deletion:** name who handles requests and who holds `MOBILE_ADMIN_TOKEN`. Keep the token out of chat and git.

## 6. Answers to other points in their note

- "TEST Owner Files" was made by the web team for a file upload test, by hand. No test on our side writes to `mobile_*` tables on
  staging and keeps the rows. The login is blocked and its data is still there.
- App users without an email are handled: staff are matched by email, and an empty email matches nobody.
- We do not plan to copy their migrations into this repository. The test database uses a small stand-in,
  `supabase/tests/stubs/mobile_profiles.sql`; keep it in step when they change `mobile_profiles`.

## 7. Decisions taken on 23 December 2026

> **Partly replaced on 26 December 2026** by [client-requirements-2026-12-26.md](client-requirements-2026-12-26.md). What changes for the app:
>
> - **Payment:** the full fare online and upfront, not 90/10 or on delivery.
> - **Income:** an open 5% commission on the full fare. Truckers see the fare, the commission and what they receive.
> - **Referral:** ₹10 of withdrawable cash per verified driver, not "save only". Truckers therefore get a wallet; the customer wallet stays refunds only.
> - **Papers:** Aadhaar is required for truckers, and PAN or GST for customers.
> - **Login codes:** still WhatsApp then SMS, with textbee.in as the SMS provider.
>
> None of this is built. The table below is kept as the record of 23 December.

Chosen by the project owner in a multiple choice round, with FR8 as the default. Where FR8's amounts are not ours to copy, the
client still has to send TruckBuck's own.

| Topic                    | Decision                                                                                       | What it changes                                                                                                 |
| ------------------------ | ---------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| App truck owners         | Stored in the console's tables                                                                 | Section 5                                                                                                       |
| Two roles on one number  | Allowed                                                                                        | Portal change                                                                                                   |
| Truck list               | FR8's only: 20/22/24 ft, 32 ft SXL and MXL, 19 ft open, 10/12/14/16 tyre, 40 ft trailer        | Replace our eight sample types. Hide refrigerated, mini, pickup and LCV without deleting them. New sample rates |
| TruckBuck's income       | Hiring charge taken from the owner's freight, as on FR8                                        | Payables, payouts, owner screens and rate display. Replaces the margin model                                    |
| Payment terms            | 90% after loading and 10% after POD, or 100% on delivery. No credit                            | The portal's sample setting is already 90%. Credit terms in the console need switching off                      |
| Cancellation and halting | FR8's method: km travelled by truck class plus halting by day, free before a truck is accepted | Replaces the slabs by stage. Amounts stay sample                                                                |
| Booking                  | Online and through staff. Staff confirm online bookings                                        | None: already built                                                                                             |
| Wallet                   | Refunds only                                                                                   | Remove "Add money" from the portal                                                                              |
| Login codes              | WhatsApp first, then SMS                                                                       | App team's hook needs an SMS fallback, and the client an SMS provider with DLT registration                     |
| Owner counter-offers     | No                                                                                             | None: already built                                                                                             |
| Referral code            | Save only                                                                                      | New field                                                                                                       |
| Account deletion         | Keep business records, remove login and personal data                                          | Deletion flow, with the app team                                                                                |

**Status.** The truck list, both roles on one number, cancellation and halting, the refunds-only wallet, no credit and the
referral code were applied to **staging** on 23 December 2026 (`20270104090000_fr8_alignment.sql`), not to production. The hiring charge,
the SMS fallback and account deletion are not built.

**What the app team needs to know**

- `truck_types` gets nine new rows, and six become `active = false`: `mini-truck`, `pickup-8ft`, `lcv-14ft`, `lcv-17ft`,
  `open-body-22ft` and `reefer-20ft`. `mobile_transporter_save_truck` and `mobile_review_truck_size` already
  refuse hidden types, so the app must offer active ones only. The one truck saved from the app on staging has a hidden type, and
  saving it again will be refused until its type is changed.
- Referral codes differ: the app removes spaces and uses capitals, the portal keeps the code as typed. Agree on one.
- The portal adds the second role through their `mobile_add_role`, so it must be on production before the portal opens.
- A person who books for a company does not see or get that company's loads on the portal's load board. The app should do the same.

**Still open**

- When the customer pays and who earns the referral bonus: questions 4 and 5 in the 26 December document.
- TruckBuck's own halting and cancellation amounts, and real lane rates for the new trucks.
- How long business records are kept (legal), and who issues the LR (CA and lawyer).
- Native alerts, WhatsApp opt-in, duplicates and the driver functions (section 3, items marked Proposed).

## 8. Served cities change (29 December 2026)

**Applied to staging** on 29 December 2026 (`20270105090000_served_cities.sql`), after the app team was told. Not on production.

The project owner confirmed on 29 December that all 43 main cities in `mobile_places` (`featured`) are served now. The web kept
only 12 of them in `service_areas`, so this brings the two lists together. No `mobile_*` table or function is changed.

| Change                                                                                                                                                         | What it means for the app                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `service_areas` gets 31 more cities, with centre points and a service radius. Names and states are the same as in `mobile_places`.                             | Functions that read it (`mobile_service_cities`, `mobile_transporter_save_account`, `mobile_transporters_place`, `mobile_load_area`) see 43 cities |
| Hyderabad, Mumbai, Pune and Vijayawada are no longer marked sample.                                                                                            | Any filter on `is_sample` now lets them through                                                                                                    |
| New column `service_areas.aliases`: other names people type, such as Bangalore or Trichy.                                                                      | Safe to ignore, or use it in the app's search                                                                                                      |
| Known names are saved in the official spelling on `transporters`, `trucks`, `booking_stops`, `shipper_addresses`, `quotes` and `contract_rates`, by a trigger. | Writing "Bangalore" to these tables reads back as "Bengaluru". Other city names are saved as sent                                                  |

**Please check:** that no app screen breaks when 43 cities come back instead of 12, and that nothing compares the city it sent with
the city it reads back.
