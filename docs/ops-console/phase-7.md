# Ops Console: Phase 7 report (communication hub)

Client phase document: **Phase 7 — Communication hub**. Builds on [phase-6.md](phase-6.md).
Access rules: [SECURITY.md §1b](../../SECURITY.md#1b-ops-console-appsadmin). Everything that needs a
person is in [manual-inputs-and-follow-ups.md](manual-inputs-and-follow-ups.md).

**State on 16 December 2026:** the database changes and Edge Functions are in **staging and
production**. The live console (ops.truckbuck.in) still needs its redeploy before agents see any of it.
No real provider is connected: WhatsApp, SMS and calls all run on mocks that send and dial nothing.

## Decisions taken at the start

| Question               | Decision                                                                                                                                                                                                                                |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Providers              | Every channel sits behind one interface in `supabase/functions/_shared/comms/`. Mocks by default; WhatsApp also has a Meta Cloud API adapter, used once its keys are set. SMS and telephony stay mock until the client picks providers. |
| Mock and real accounts | The mock marks sandbox messages as sent so flows can be tested. For a real account the message is **held** with "no provider is connected yet", never shown as sent.                                                                    |
| Consent                | WhatsApp only to contacts who agreed. Drivers are opted in by default (client to confirm). Without consent: SMS if the rule and an approved text allow it, otherwise held with the reason.                                              |
| Old queue              | Messages queued in Phases 3 to 6, before sending existed, were cancelled, not sent late.                                                                                                                                                |
| Calling permission     | Placing calls uses `interactions.create`. Listening to recordings has its own permission, `interactions.listen`.                                                                                                                        |

## What was built

| Feature      | What an agent can do                                                                                                                                                                                                               | Migration                          |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| F1 Outbox    | Every offer, quote, confirmation and trip update is sent by a job each minute, or at once with **Send now**. A Messages panel shows status and reason; Send again and Cancel need a reason. Three tries, then a task for the desk. | `20261209090000`                   |
| F2 Replies   | ACCEPT or DECLINE on WhatsApp answers the offer through the same rules as an agent (first accept wins). A driver's reply moves the trip. Anything unclear waits for a person. Delivered and read statuses come back.               | `20261209090100`                   |
| F3 Inbox     | `/inbox`: mine, unassigned and all; take, assign, link to a booking, reply, attach, close. Free text only within 24 hours of their last message, templates after that (checked in the database).                                   | `20261209090200`                   |
| F4 Templates | `/settings/templates`: every message in three languages for WhatsApp and SMS, with a preview. The person who edits a text cannot approve it.                                                                                       | `20261209090300`                   |
| F5 Calls     | **Call** buttons instead of numbers, a call bar, a pop-up for incoming calls with who is calling, and a required outcome before the next call. `/calls` lists them; recordings open only with permission and leave an audit row.   | `20261209090400`                   |
| F6 Rules     | `/settings/notifications`: each automatic message on or off, WhatsApp, SMS or both, and whether it may go at night. Quiet hours 21:00 to 08:00 IST. One SMS copy when WhatsApp fails for good.                                     | `20261209090500`, `20261209090600` |

**Edge Functions:** `comms-send`, `whatsapp-webhook`, `telephony-call`, `telephony-webhook`, and
`document-url` (now also message attachments and call recordings).

**Scheduled job:** `ops-comms-send`, every minute.

**Private buckets:** `inbound-media`, `outbound-media`, `call-recordings`.

## Notification defaults (provisional)

- **WhatsApp, else SMS:** load offer, driver assigned, driver changed, truck assigned, truck changed,
  tracking link, delay notice. SMS drafts exist for these in English, Hindi and Tamil.
- **WhatsApp only:** everything else.
- **Sent at night too:** load offer, load taken, the driver messages, quote, truck changed, tracking
  link. The rest wait until 08:00.
- Replies written in the inbox ignore these rules.

## How to run and test

```powershell
npx -y pnpm@12.16.1 --filter @truckbuck/admin test
```

- Unit and component tests: 103 in `apps/admin`.
- SQL tests in `supabase/tests/rls/`: `ops_comms.sql`, `ops_comms_inbox.sql`, `ops_templates.sql`,
  `ops_telephony.sql`, `ops_notification_rules.sql`.
- Browser tests: `phase7.spec.ts`, `phase7-inbound.spec.ts`, `phase7-inbox.spec.ts`,
  `phase7-calls.spec.ts`. They need `E2E_STAFF_PASSWORD`; the last three also need
  `E2E_WEBHOOK_SECRET` (staging's Vault secret `comms_webhook_secret`).

**Results on 16 December 2026**

- Passed: unit and component tests, types, lint, colour check, build; on staging, the inbox,
  template, telephony and notification-rule SQL tests. `ops_comms.sql` last ran with F1 and F2;
  after F6, a copy of each past sandbox message type was queued through the new rules instead.
- The rollbacks for F5, F6 and the mock fix ran cleanly on staging inside an undone transaction.
- Supabase advisors on staging: only the expected kinds of warning.
- Browser tests: all 13 Phase 7 tests pass against staging. They found one bug: the browser
  blocked **Call** and **Send now**, because `telephony-call` and `comms-send` did not allow the
  console's `x-request-id` header. Both are fixed and redeployed on staging.
- Looked at in light and dark at 1366×768: inbox, templates, rules, settings, calls, call bar and
  outcome dialog. The top bar cut off "Sign out" at that width; fixed.
- **Not checked:** the F4 rollback, sending an attachment, and playing a recording.

**Production rollout, 16 December 2026**

- Seven migrations applied and five Edge Functions deployed. Tables, columns, grants, policies,
  triggers, templates and rules match staging exactly; functions differ only in comments.
- The 39 messages queued in Phases 3 to 6 (all in the sandbox account) were cancelled. Nothing is queued.
- `ops-comms-send` runs every minute without errors, and the sender accepts the job's secret.
  Unsigned webhook posts and signed-out requests get 401, a wrong cron secret 403.
- In an undone transaction, a real account's message "sent" by the mock ended as held, with the reason.
- The Vault secrets `comms_cron_secret` and `comms_webhook_secret` were generated inside the
  database and are not recorded anywhere else.
- No calling numbers are set in production. Leave them empty until a telephony provider is connected.

## Notes

- Staging's recorded text for `ops_telephony` differs slightly from the repository file: two
  functions were corrected on staging after it was applied, and the file holds the corrected version.
- The Meta adapter has never sent a real message. Check it on staging first, with
  `WHATSAPP_PROVIDER=meta` and `COMMS_ALLOWLIST` set to your own number.
- Inbound calls reach the agent the provider names. Choosing an agent by language (IVR) is the
  provider's set-up, so it waits for the provider.

## Decisions needed (client)

1. Telephony and SMS providers, and DLT registration for SMS.
2. Wording of all templates, then Meta and DLT approval.
3. Are drivers opted in to WhatsApp by default?
4. The notification defaults and quiet hours above.
5. The call outcome list (`call_dispositions`), the inbox reply target (15 minutes), and how long
   recordings are kept.
