-- Phase 8 F2: escalation.
--
--   1. A job every 5 minutes: warns the owner when most of the time is used,
--      then alerts team leads, ops managers and super admins as a ticket gets
--      later. Each step happens once per ticket (again after a reopen).
--   2. A missed first reply alerts the owner, or team leads when nobody owns it.
--   3. "Escalate now", with a reason.
--   4. Solved tickets close by themselves after a few days.
--
-- Rollback: supabase/rollbacks/20261217090100_ops_ticket_escalation.down.sql

select set_config('app.reason', 'Phase 8 escalation (migration)', true);

insert into public.settings (client_account_id, key, value, description)
select a.id, k.key, k.value, k.description from public.client_accounts a
cross join (values
  ('ticket_escalation', '{"warn_pct": 75, "manager_after": 240, "admin_after": 720}'::jsonb,
   'Warn the owner at this share of the time (percent). Team leads hear when it is late; ops managers and super admins this many business minutes later.'),
  ('ticket_autoclose_days', '3'::jsonb, 'Days after which a solved ticket closes by itself.')
) k (key, value, description)
on conflict (client_account_id, key) do nothing;

alter table public.tickets
  -- 0 none, 1 owner warned, 2 team leads, 3 ops managers, 4 super admins.
  add column escalation_level  smallint not null default 0 check (escalation_level between 0 and 4),
  add column reply_alerted_at  timestamptz;
grant select (escalation_level, reply_alerted_at) on public.tickets to authenticated;
create index tickets_open_due_idx on public.tickets (due_at) where status not in ('resolved', 'closed');

/** Alerts everyone of a level (2 team leads, 3 ops managers, 4 super admins); with nobody there, the next level up. */
create or replace function app.alert_ticket_level(p_ticket public.tickets, p_level integer, p_title text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  for v_level in p_level .. 4 loop
    insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
    select p_ticket.client_account_id, s.id, 'sla_breach', p_title, p_ticket.subject, '/tickets/' || p_ticket.id
    from public.staff s join public.roles r on r.id = s.role_id
    where s.client_account_id = p_ticket.client_account_id and s.active
      and r.key = (array['', 'team_lead', 'ops_manager', 'super_admin'])[v_level];
    if found then return; end if;
  end loop;
end;
$$;

/** Every 5 minutes. Safe to repeat: each step is stored on the ticket. */
create or replace function app.run_ticket_sweep()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets;
  v_rules jsonb;
  v_left integer;
  v_level integer;
  v_steps integer := 0;
  v_replies integer := 0;
  v_closed integer := 0;
begin
  -- The first reply was missed.
  perform set_config('app.reason', 'First reply is late', true);
  for v in
    select * from public.tickets t where t.status not in ('resolved', 'closed') and t.first_replied_at is null
      and t.reply_due_at < now() and t.reply_alerted_at is null
    for update skip locked
  loop
    update public.tickets set reply_alerted_at = now() where id = v.id;
    perform app.ticket_event(v, 'escalation', 'No first reply in time', jsonb_build_object('step', 'reply'));
    if v.owner_id is null then
      perform app.alert_ticket_level(v, 2, 'No reply yet on ' || v.ref);
    else
      insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
      values (v.client_account_id, v.owner_id, 'sla_breach', 'Reply to the customer: ' || v.ref, v.subject, '/tickets/' || v.id);
    end if;
    v_replies := v_replies + 1;
  end loop;

  -- The solution is close to late, or late.
  perform set_config('app.reason', 'Ticket escalation', true);
  for v in
    select * from public.tickets t where t.status not in ('resolved', 'closed') and t.due_at is not null and t.escalation_level < 4
    for update skip locked
  loop
    v_rules := app.setting_json(v.client_account_id, 'ticket_escalation', '{}');
    v_left := app.business_minutes(v.client_account_id, now(), v.due_at);
    v_level := case
      when v.due_at > now() then (v_left <= app.ticket_target(v.client_account_id, v.priority, 'solve')
        * (100 - coalesce((v_rules ->> 'warn_pct')::numeric, 75)) / 100)::integer
      when -v_left >= coalesce((v_rules ->> 'admin_after')::integer, 720) then 4
      when -v_left >= coalesce((v_rules ->> 'manager_after')::integer, 240) then 3
      else 2 end;
    continue when v_level <= v.escalation_level;
    update public.tickets set escalation_level = v_level where id = v.id;
    perform app.ticket_event(v, 'escalation', null, jsonb_build_object('step', 'solve', 'level', v_level));
    if v_level = 1 then
      insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
      select v.client_account_id, v.owner_id, 'sla_breach', 'Soon late: ' || v.ref, v.subject, '/tickets/' || v.id
      where v.owner_id is not null;
    else
      perform app.alert_ticket_level(v, v_level, 'Late ticket ' || v.ref);
    end if;
    v_steps := v_steps + 1;
  end loop;

  -- Solved long enough ago.
  perform set_config('app.reason', 'Closed after the waiting time', true);
  for v in
    select * from public.tickets t where t.status = 'resolved'
      and t.resolved_at < now() - make_interval(days => app.setting_num(t.client_account_id, 'ticket_autoclose_days', 3)::integer)
    for update skip locked
  loop
    update public.tickets set status = 'closed', closed_at = now() where id = v.id;
    perform app.ticket_event(v, 'status', null, jsonb_build_object('from', 'resolved', 'to', 'closed'));
    v_closed := v_closed + 1;
  end loop;
  return jsonb_build_object('replies', v_replies, 'steps', v_steps, 'closed', v_closed);
end;
$$;
revoke all on function app.alert_ticket_level(public.tickets, integer, text), app.run_ticket_sweep() from public, anon, authenticated;
select cron.schedule('ops-ticket-sweep', '*/5 * * * *', 'select app.run_ticket_sweep()');

/** Asks the next level for help now. Returns the level reached. */
create or replace function public.ops_escalate_ticket(p_id uuid, p_reason text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets := app.ticket_for_update(p_id, false);
  v_level integer := greatest(v.escalation_level + 1, 2);
begin
  if v.status in ('resolved', 'closed') then
    raise exception 'This ticket is %. Reopen it first', v.status using errcode = '23514', hint = 'invalid_state';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'Say what help you need' using errcode = 'P0001', hint = 'reason_required';
  end if;
  if v_level > 4 then
    raise exception 'Super admins already know about this ticket' using errcode = '23514', hint = 'invalid_state';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  update public.tickets set escalation_level = v_level where id = p_id;
  perform app.ticket_event(v, 'escalation', btrim(p_reason), jsonb_build_object('step', 'asked', 'level', v_level));
  perform app.alert_ticket_level(v, v_level, 'Help needed on ' || v.ref);
  return v_level;
end;
$$;
revoke all on function public.ops_escalate_ticket(uuid, text) from public, anon;
grant execute on function public.ops_escalate_ticket(uuid, text) to authenticated;

-- A reopened ticket starts again: fresh deadline, fresh alerts.
select app.patch_function('public.ops_move_ticket(uuid, text, text, text)', '    reopened_count = reopened_count +',
  E'    escalation_level = case when v_done and p_to = ''open'' then 0 else escalation_level end,\n    reopened_count = reopened_count +');
select app.patch_function('public.ops_tickets(uuid, text, text)', 't.is_late as late,', 't.is_late as late, t.escalation_level,');
