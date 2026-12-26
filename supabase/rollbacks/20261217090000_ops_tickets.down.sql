-- Rollback for 20261217090000_ops_tickets.sql (Phase 8 F1).
-- Tickets and their events stay; deadlines, descriptions and solving notes are
-- lost. Refuses to run once a real account has tickets.

select set_config('app.reason', 'Rollback of ops_tickets', true);

do $$
begin
  if exists (select 1 from public.tickets t join public.client_accounts a on a.id = t.client_account_id where not a.is_sandbox) then
    raise exception 'A real account has tickets; do not roll back';
  end if;
end $$;

select app.patch_function('app.template_known_variables(text)',
  E'    when ''ticket_ack'' then array[''name'', ''ticket'', ''subject'']\n', '');
select app.patch_function('app.message_variables(public.interactions)', $x$    when 'ticket_ack' then
      return (select jsonb_build_object('name', coalesce(app.ticket_party_name(k.side, k.party_id), 'there'), 'ticket', k.ref, 'subject', k.subject)
        from public.tickets k where k.id = p_row.ticket_id);
$x$, '');
select app.patch_function('public.ops_trip_detail(uuid)',
  ' ''ticket_id'', x.ticket_id, ''ticket_ref'', (select k.ref from public.tickets k where k.id = x.ticket_id),', '');
select app.patch_function('app.raise_exception(uuid, text, text, text, uuid, boolean)', E'  perform app.ticket_for_exception(v_id);\n', '');
delete from public.notification_rules where template_key = 'ticket_ack';
delete from public.message_templates where key = 'ticket_ack';
delete from public.settings where key in ('ticket_sla', 'ticket_reopen_days', 'ticket_resolution_codes');

drop trigger if exists call_sessions_first_reply on public.call_sessions;
drop trigger if exists interactions_first_reply on public.interactions;
drop function if exists public.ops_ticket(uuid);
drop function if exists public.ops_tickets(uuid, text, text);
drop function if exists public.ops_move_ticket(uuid, text, text, text);
drop function if exists public.ops_ticket_note(uuid, text, boolean, uuid[]);
drop function if exists public.ops_update_ticket(uuid, jsonb, text);
drop function if exists public.ops_assign_ticket(uuid, uuid, text);
drop function if exists public.ops_create_ticket(jsonb);
drop function if exists app.ticket_for_exception(uuid);
drop function if exists app.calls_first_reply();
drop function if exists app.interactions_first_reply();
drop function if exists app.ticket_first_reply(uuid, text, uuid, uuid, uuid);
drop function if exists app.open_ticket(uuid, text, text, text, text, uuid, uuid, text, text, text, uuid);
drop function if exists app.ticket_for_update(uuid, boolean);
drop function if exists app.queue_ticket_message(public.tickets, text, uuid);
drop function if exists app.ticket_party_name(text, uuid);
drop function if exists app.notify_role(uuid, text, text, text, text, text);
drop function if exists app.ticket_event(public.tickets, text, text, jsonb, boolean);
drop function if exists app.ticket_target(uuid, text, text);
drop function if exists app.business_minutes(uuid, timestamptz, timestamptz);
drop function if exists app.add_business_minutes(uuid, timestamptz, integer);
drop function if exists app.business_day(uuid, date);

alter table public.trip_exceptions drop constraint if exists trip_exceptions_ticket_fk;
drop index if exists public.interactions_ticket_idx;
drop index if exists public.tickets_owner_idx;
drop index if exists public.tickets_party_idx;
drop index if exists public.tickets_booking_idx;
alter table public.tickets
  drop column description, drop column source, drop column reply_due_at, drop column first_replied_at, drop column paused_left,
  drop column resolution_note, drop column resolved_at, drop column resolved_by, drop column closed_at, drop column reopened_count;
grant insert (client_account_id, category, sub_category, priority, side, party_id, booking_id, subject, owner_id, team_id, status,
  due_at, resolution_code, amount_impact_paise) on public.tickets to authenticated;
grant update (category, sub_category, priority, side, party_id, booking_id, subject, owner_id, team_id, status, due_at,
  resolution_code, amount_impact_paise) on public.tickets to authenticated;
grant insert (client_account_id, ticket_id, kind, body, payload, is_internal) on public.ticket_events to authenticated;
grant update (ticket_id, kind, body, payload, is_internal) on public.ticket_events to authenticated;
