# Launch and rollback checklist (portal and Phases 1 to 7)

Everything so far is on **staging only**. Nothing here runs on production without a separate go-ahead.

## 1. Decisions and data that must be in first

- [ ] Real lane rates. Until then every price stays marked sample.
- [ ] Payment, halting and cancellation terms. Today's amounts are samples (`sample: true` in the
      `trip_charges`, `customer_credit` and `portal_payments` settings).
- [ ] LR wording approved, and who issues it. The LR says "draft format" until then.
- [ ] How sign-in codes are sent: an SMS provider with DLT registration, or the app team's WhatsApp hook. The hook applies to
      the portal as well as the app ([app-team-sync.md](app-team-sync.md)).
- [ ] Legal name, GSTIN, support phone and WhatsApp number.
- [ ] Names of the pilot shippers and owners, added on the console's Pilot page with the pilot lanes, and the limit
      switched on before the portal opens.

## 2. Before launch day

- [ ] The `Database` workflow is green on GitHub: migrations, rules tests and the newest rollbacks on a throwaway database.
- [ ] The Phase 6 rollback has been dry-run there or on staging.
- [ ] Owner file test data removed from staging (see the Phase 6 status in [fr8-parity-plan.md](fr8-parity-plan.md)).
- [ ] The section 7 checklist in [SECURITY.md](../SECURITY.md) is done, including leaked-password protection.
- [ ] Load test repeated with the client's expected daily volumes.

## 3. Database (production)

1. [ ] Take a backup and note its time. Check it can be restored.
2. [ ] List the migrations already on production. Apply the missing files from `supabase/migrations`, oldest first, one at a time. Stop at the first error.
       The app team's profile and account files (`20261219120000`, `20261219130000`) must be in before
       `20261222090000_portal_shipper_booking.sql`. Agree the order with them. Adding a second role on the portal calls their
       `mobile_add_role`.
3. [ ] Do **not** load anything from `supabase/seed` or `supabase/tests`.
4. [ ] Check the Vault secrets `comms_cron_secret` and `comms_webhook_secret` exist, and are not the staging values.
5. [ ] Run the security advisor and compare with the notes in SECURITY.md.

## 4. Edge Functions (production)

Deploy each function with the same JWT setting as on staging. Providers have no default for KYC, e-way bill and FASTag:
unset means "not switched on", and staff carry on by hand. **Never set any of these to `mock` on production.**

| Secret                                             | Value                                   |
| -------------------------------------------------- | --------------------------------------- |
| `PORTAL_ORIGIN`, `OPS_CONSOLE_ORIGINS`             | The live portal and console addresses   |
| `PAYMENTS_TEST_MODE`                               | Not set                                 |
| `KYC_PROVIDER`, `EWAY_PROVIDER`, `FASTAG_PROVIDER` | Not set, until a real provider is built |
| `WHATSAPP_*`, `TELEPHONY_PROVIDER`                 | Real provider, once chosen              |
| `GOOGLE_MAPS_API_KEY`                              | The restricted server key               |

## 5. Portal and console

- [ ] Portal on its own address, with the production Supabase URL and **publishable** key. Never a secret key in a `VITE_` variable.
- [ ] `VITE_PORTAL_FAKE` is not set.
- [ ] Turnstile site key set for the live address.

## 6. Smoke test on production, with a real but internal company

- [ ] Sign in by SMS, book, confirm in the console, assign a truck, load, deliver, POD, invoice.
- [ ] A second company cannot open the first one's booking link.
- [ ] An owner registers, is verified, accepts a load and uploads a POD.
- [ ] The tracking link opens signed out, with no price or phone number.
- [ ] Cancel the test bookings with a clear reason.

## 7. If something goes wrong

Use the lightest step that stops the problem.

1. **Portal only:** in Vercel, promote the previous deployment. Data is untouched.
2. **One feature:** switch it off. FASTag: setting `fastag.enabled` to false. Load board: `load_board.auto_open` to false. KYC and e-way bill: remove the provider secret.
3. **A bad migration, soon after launch:** run its file from `supabase/rollbacks`, newest first, one at a time. Read it before running: rollbacks drop the feature's tables, so **data entered since launch in that feature is lost**. Some refuse to run while such data exists; that is deliberate.
4. **Data damage:** stop writes, then restore the backup from step 3.1. Everything since the backup is lost, so this is the last resort.

Write down who decides on 3 and 4 before launch day.

## 8. Daily during the pilot

- [ ] Failed messages and open exceptions in the console.
- [ ] Edge Function errors in the Supabase logs.
- [ ] Reports on the console's Pilot page sorted, with critical ones fixed the same day. The pilot is done when no critical bug is open.
