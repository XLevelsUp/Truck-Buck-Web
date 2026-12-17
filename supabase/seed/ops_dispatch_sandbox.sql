-- Phase 5 dispatch seed, SANDBOX account only (truckbuck-sandbox). Run after
-- ops_blueprint_sandbox.sql. Idempotent.
--
-- Gives two sandbox transporters a declared lane out of Erode, so an
-- Erode pickup (what the E2E desk books) has three candidates: Transport Co 12
-- (Coimbatore, within the home radius) plus Co 3 and Co 9 (declared lane).
-- apps/admin/e2e/phase5.spec.ts needs at least two for the concurrent accept.
--
-- Run (as the migration owner):  \i supabase/seed/ops_dispatch_sandbox.sql

select set_config('app.reason', 'Sandbox seed: declared lanes for dispatch tests', true);

update public.transporters t
set service_lanes = '[{"from": "Erode", "to": "*"}]'::jsonb
from public.client_accounts a
where a.id = t.client_account_id
  and a.slug = 'truckbuck-sandbox'
  and a.is_sandbox
  and t.name in ('Transport Co 3', 'Transport Co 9')
  and t.service_lanes is distinct from '[{"from": "Erode", "to": "*"}]'::jsonb;
