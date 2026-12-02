-- Reverses 20261202090300_ops_leads_access.sql.
drop function if exists public.ops_audit_feed(uuid, text, text, integer, bigint);
drop function if exists app.can_read_row(uuid, text, text);
drop function if exists public.ops_reveal_lead_contact(uuid, text);
drop function if exists public.ops_update_lead(uuid, text, uuid, boolean, text);
drop policy if exists "staff work leads by purpose" on public.leads;
drop policy if exists "staff read leads by purpose" on public.leads;
revoke all on public.leads from authenticated;
drop trigger if exists leads_guard on public.leads;
drop function if exists app.leads_guard();
drop function if exists app.lead_status_needs_reason(text, text);
drop function if exists app.can_work_lead(uuid, text);
drop function if exists app.can_read_lead(uuid, text);
drop function if exists app.lead_reader_roles(text);
