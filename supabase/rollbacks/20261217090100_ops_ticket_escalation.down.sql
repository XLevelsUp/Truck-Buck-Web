-- Rollback for 20261217090100_ops_ticket_escalation.sql (Phase 8 F2).
-- Tickets stay; only their escalation step is lost. Alerts already sent stay.

select set_config('app.reason', 'Rollback of ops_ticket_escalation', true);
select cron.unschedule('ops-ticket-sweep');
select app.patch_function('public.ops_tickets(uuid, text, text)', 't.is_late as late, t.escalation_level,', 't.is_late as late,');
select app.patch_function('public.ops_move_ticket(uuid, text, text, text)',
  E'    escalation_level = case when v_done and p_to = ''open'' then 0 else escalation_level end,\n', '');
drop function if exists public.ops_escalate_ticket(uuid, text);
drop function if exists app.run_ticket_sweep();
drop function if exists app.alert_ticket_level(public.tickets, integer, text);
drop index if exists public.tickets_open_due_idx;
alter table public.tickets drop column escalation_level, drop column reply_alerted_at;
delete from public.settings where key in ('ticket_escalation', 'ticket_autoclose_days');
