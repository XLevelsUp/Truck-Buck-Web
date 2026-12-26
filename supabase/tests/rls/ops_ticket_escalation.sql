-- Phase 8 F2 tests: every escalation step once, missed first replies, asking for
-- help, a fresh start after reopening, and closing by itself. Rolled back.

begin;
select set_config('app.reason', 'escalation test', true);
insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('000003aa-0000-4000-a000-000000000001', 'es-sandbox', 'Escalation sandbox', true);
create temporary table es_users (user_id uuid, staff_id uuid, role_key text) on commit drop;
insert into es_users values
  ('000003ab-0000-4000-a000-000000000001', '000003ac-0000-4000-a000-000000000001', 'shipper_agent'),
  ('000003ab-0000-4000-a000-000000000002', '000003ac-0000-4000-a000-000000000002', 'team_lead'),
  ('000003ab-0000-4000-a000-000000000004', '000003ac-0000-4000-a000-000000000004', 'super_admin'),
  ('000003ab-0000-4000-a000-000000000005', '000003ac-0000-4000-a000-000000000005', 'dispatch_agent');
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'es-' || right(staff_id::text, 1) || '@es.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from es_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, '000003aa-0000-4000-a000-000000000001', u.user_id, 'es-' || right(u.staff_id::text, 1) || '@es.test', u.role_key,
  (select id from public.roles r where r.client_account_id = '000003aa-0000-4000-a000-000000000001' and r.key = u.role_key)
from es_users u;
grant select on es_users to authenticated;
-- Always open, so the test passes at any hour.
insert into public.settings (client_account_id, key, value, description) values
  ('000003aa-0000-4000-a000-000000000001', 'business_hours', '{"start": "08:00", "end": "22:00", "days": []}', 'test')
on conflict (client_account_id, key) do update set value = excluded.value;

create function pg_temp.es_as(p_staff text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from es_users where staff_id = ('000003ac-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.es_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
/** Alerts a person got with this title. */
create function pg_temp.es_got(p_staff text, p_title text) returns bigint language sql as $$
  select count(*) from public.notifications where recipient_id = ('000003ac-0000-4000-a000-00000000000' || p_staff)::uuid and title like p_title || '%'
$$;

create temporary table es (id uuid) on commit drop;
grant all on es to authenticated;
select pg_temp.es_as('1');
insert into es select (public.ops_create_ticket('{"client_account_id": "000003aa-0000-4000-a000-000000000001", "category": "delay", "side": "internal",
  "subject": "Where is the truck", "take": true}') ->> 'id')::uuid;
reset role;

-- 1. Nothing is due yet; then each step once.
do $$
declare v uuid := (select id from es);
begin
  perform app.run_ticket_sweep();
  assert (select escalation_level = 0 and reply_alerted_at is null from public.tickets where id = v), 'nothing yet';
  update public.tickets set reply_due_at = now() - interval '1 minute' where id = v;
  perform app.run_ticket_sweep(); perform app.run_ticket_sweep();
  assert pg_temp.es_got('1', 'Reply to the customer') = 1 and pg_temp.es_got('2', 'No reply yet') = 0, 'the owner hears once about the reply';
  -- Normal priority: 24 hours; 6 hours left is 75 percent used.
  update public.tickets set due_at = now() + interval '7 hours' where id = v;
  perform app.run_ticket_sweep();
  assert pg_temp.es_got('1', 'Soon late') = 0, 'not at 71 percent';
  update public.tickets set due_at = now() + interval '6 hours' where id = v;
  perform app.run_ticket_sweep(); perform app.run_ticket_sweep();
  assert pg_temp.es_got('1', 'Soon late') = 1 and pg_temp.es_got('2', 'Late ticket') = 0, 'the owner is warned once';
  update public.tickets set due_at = now() - interval '1 minute' where id = v;
  perform app.run_ticket_sweep(); perform app.run_ticket_sweep();
  assert pg_temp.es_got('2', 'Late ticket') = 1 and pg_temp.es_got('4', 'Late ticket') = 0, 'team leads once';
  update public.tickets set due_at = now() - interval '4 hours' where id = v;
  perform app.run_ticket_sweep();
  assert (select escalation_level from public.tickets where id = v) = 3 and pg_temp.es_got('4', 'Late ticket') = 1, 'no ops manager here: the super admin hears instead';
  update public.tickets set due_at = now() - interval '12 hours' where id = v;
  perform app.run_ticket_sweep(); perform app.run_ticket_sweep();
  assert (select escalation_level from public.tickets where id = v) = 4 and pg_temp.es_got('4', 'Late ticket') = 2, 'super admins once';
  assert (select count(*) from public.ticket_events where ticket_id = v and kind = 'escalation') = 5, 'five steps on the timeline';
end $$;

-- 2. Waiting for the customer stops it; reopening starts fresh; closing by itself.
select pg_temp.es_as('1');
do $$
declare v uuid := (select id from es);
begin
  assert pg_temp.es_err(format('select public.ops_escalate_ticket(%L, ''Please help me'')', v)) like '%already know%', 'nobody above super admins';
  perform public.ops_move_ticket(v, 'resolved', 'Truck arrived', 'fixed');
  perform public.ops_move_ticket(v, 'open', 'Wrong truck arrived');
  assert (public.ops_ticket(v) ->> 'escalation_level')::int = 0, 'fresh alerts after reopening';
  assert pg_temp.es_err(format('select public.ops_escalate_ticket(%L, ''no'')', v)) like '%what help%', 'a reason';
  assert public.ops_escalate_ticket(v, 'Transporter does not answer') = 2, 'team leads first';
  assert pg_temp.es_err('select app.run_ticket_sweep()') like '%permission denied%', 'staff cannot run the job';
end $$;
select pg_temp.es_as('5');
do $$ begin assert pg_temp.es_err(format('select public.ops_escalate_ticket(%L, ''Please help me'')', (select id from es))) like '%cannot change it%', 'dispatch cannot escalate'; end $$;
reset role;
do $$
declare v uuid := (select id from es);
begin
  assert pg_temp.es_got('2', 'Help needed') = 1, 'the lead is asked';
  update public.tickets set due_at = null, paused_left = 10, status = 'waiting_customer' where id = v;
  perform app.run_ticket_sweep();
  assert (select escalation_level from public.tickets where id = v) = 2, 'no steps while we wait for the customer';
  update public.tickets set status = 'resolved', resolution_code = 'fixed', resolved_at = now() - interval '2 days' where id = v;
  perform app.run_ticket_sweep();
  assert (select status from public.tickets where id = v) = 'resolved', 'not closed after 2 days';
  update public.tickets set resolved_at = now() - interval '4 days' where id = v;
  perform app.run_ticket_sweep();
  assert (select status = 'closed' and closed_at is not null from public.tickets where id = v), 'closed after 3 days';
end $$;
-- 3. Nobody owns it: team leads hear about the reply.
insert into public.tickets (client_account_id, category, side, subject, reply_due_at, due_at)
values ('000003aa-0000-4000-a000-000000000001', 'other', 'internal', 'Nobody took this', now() - interval '1 minute', now() + interval '20 hours');
do $$ begin perform app.run_ticket_sweep(); assert pg_temp.es_got('2', 'No reply yet') = 1, 'team leads hear about unowned tickets'; end $$;
select 'escalation: all passed' as result;
rollback;
