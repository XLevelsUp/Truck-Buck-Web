-- Phase 7 communication seed, SANDBOX account only (truckbuck-sandbox).
-- Idempotent.
--
-- Gives the sandbox its own (made-up) WhatsApp business number id, so a
-- stranger's message in apps/admin/e2e/phase7-inbox.spec.ts lands in the
-- sandbox inbox, not in the real account's.
--
-- Run (as the migration owner):  \i supabase/seed/ops_comms_sandbox.sql

insert into private.whatsapp_numbers (phone_number_id, client_account_id, label)
select 'e2e-sandbox', a.id, 'Sandbox: browser tests only'
from public.client_accounts a
where a.slug = 'truckbuck-sandbox' and a.is_sandbox
on conflict (phone_number_id) do nothing;
