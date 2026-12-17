-- Phase 8 F1 tests: the business clock, who may open, take, work and solve a
-- ticket, pausing, priority changes, reopening, first replies, automatic
-- tickets from exceptions and account walls. One transaction, rolled back.

begin;
select set_config('app.reason', 'tickets test', true);

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('000002aa-0000-4000-a000-000000000001', 'tk-sandbox', 'Tickets sandbox', true);
create temporary table tk_users (user_id uuid, staff_id uuid, role_key text) on commit drop;
insert into tk_users values
  ('000002ab-0000-4000-a000-000000000001', '000002ac-0000-4000-a000-000000000001', 'shipper_agent'),
  ('000002ab-0000-4000-a000-000000000002', '000002ac-0000-4000-a000-000000000002', 'trip_agent'),
  ('000002ab-0000-4000-a000-000000000003', '000002ac-0000-4000-a000-000000000003', 'team_lead'),
  ('000002ab-0000-4000-a000-000000000004', '000002ac-0000-4000-a000-000000000004', 'dispatch_agent'),
  ('000002ab-0000-4000-a000-000000000005', '000002ac-0000-4000-a000-000000000005', 'qa_auditor');
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'tk-' || right(staff_id::text, 1) || '@tk.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from tk_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, '000002aa-0000-4000-a000-000000000001', u.user_id, 'tk-' || right(u.staff_id::text, 1) || '@tk.test', u.role_key,
  (select id from public.roles r where r.client_account_id = '000002aa-0000-4000-a000-000000000001' and r.key = u.role_key)
from tk_users u;
grant select on tk_users to authenticated;
insert into public.settings (client_account_id, key, value, description) values
  ('000002aa-0000-4000-a000-000000000001', 'business_hours', '{"start": "08:00", "end": "22:00", "days": [1, 2, 3, 4, 5, 6]}', 'test')
on conflict (client_account_id, key) do update set value = excluded.value;
insert into public.holidays (client_account_id, holiday_on, name) values ('000002aa-0000-4000-a000-000000000001', '2026-12-25', 'Christmas');
insert into public.shippers (id, client_account_id, name) values
  ('000002ad-0000-4000-a000-000000000001', '000002aa-0000-4000-a000-000000000001', 'Complainer');
select set_config('app.booking_transition', 'on', true);
insert into public.bookings (id, client_account_id, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise, status) values
  ('000002ae-0000-4000-a000-000000000001', '000002aa-0000-4000-a000-000000000001', '000002ad-0000-4000-a000-000000000001', 'lcv-14ft', now(), 1000000, 'in_transit');
select set_config('app.booking_transition', 'off', true);
select set_config('app.transporter_status', 'on', true);
insert into public.transporters (id, client_account_id, name, status) values
  ('000002af-0000-4000-a000-000000000001', '000002aa-0000-4000-a000-000000000001', 'Tk Transport', 'active');
select set_config('app.transporter_status', 'off', true);
insert into public.trucks (id, client_account_id, transporter_id, vehicle_number, truck_type_slug, rc_expiry, insurance_expiry, permit_expiry, fitness_expiry) values
  ('000002af-0000-4000-a000-000000000002', '000002aa-0000-4000-a000-000000000001', '000002af-0000-4000-a000-000000000001', 'TN01TK0001', 'lcv-14ft',
   current_date + 365, current_date + 365, current_date + 365, current_date + 365);
insert into public.drivers (id, client_account_id, transporter_id, name, phone_e164) values
  ('000002af-0000-4000-a000-000000000003', '000002aa-0000-4000-a000-000000000001', '000002af-0000-4000-a000-000000000001', 'Tk Driver', '+919000070099');
insert into public.trips (client_account_id, booking_id, truck_id, driver_id) values ('000002aa-0000-4000-a000-000000000001',
  '000002ae-0000-4000-a000-000000000001', '000002af-0000-4000-a000-000000000002', '000002af-0000-4000-a000-000000000003');

create function pg_temp.tk_as(p_staff text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from tk_users where staff_id = ('000002ac-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.tk_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;

-- 1. The business clock.
do $$
declare a constant uuid := '000002aa-0000-4000-a000-000000000001';
begin
  -- Thursday 17 December 2026, 21:30 + 60 minutes: 30 today, 30 on Friday from 08:00.
  assert app.add_business_minutes(a, '2026-12-17 21:30+05:30', 60) = '2026-12-18 08:30+05:30', 'over the night';
  -- Saturday 21:00 + 2 hours: an hour on Saturday, Sunday closed, an hour on Monday.
  assert app.add_business_minutes(a, '2026-12-19 21:00+05:30', 120) = '2026-12-21 09:00+05:30', 'over Sunday';
  -- Thursday 24th 21:00 + 2 hours: the 25th is a holiday.
  assert app.add_business_minutes(a, '2026-12-24 21:00+05:30', 120) = '2026-12-26 09:00+05:30', 'over a holiday';
  assert app.add_business_minutes(a, '2026-12-20 12:00+05:30', 15) = '2026-12-21 08:15+05:30', 'opened on Sunday';
  assert app.add_business_minutes(a, '2026-12-17 05:00+05:30', 15) = '2026-12-17 08:15+05:30', 'opened before hours';
  assert app.business_minutes(a, '2026-12-19 21:00+05:30', '2026-12-21 09:00+05:30') = 120, 'minutes over Sunday';
  assert app.business_minutes(a, '2026-12-21 09:00+05:30', '2026-12-19 21:00+05:30') = -120, 'late minutes are negative';
  update public.settings set value = '{"start": "08:00", "end": "22:00", "days": []}' where client_account_id = a and key = 'business_hours';
  assert app.add_business_minutes(a, '2026-12-20 12:00+05:30', 15) = '2026-12-20 12:15+05:30', 'no working days means always open';
  -- Always open for the rest of the test, so it passes at any hour.
end $$;

-- 2. Opening.
select pg_temp.tk_as('5');
do $$
begin
  assert pg_temp.tk_err($q$select public.ops_create_ticket('{"client_account_id": "000002aa-0000-4000-a000-000000000001", "category": "other", "side": "internal", "subject": "Hello"}')$q$)
    like '%cannot open%', 'QA only looks';
  assert pg_temp.tk_err($q$insert into public.tickets (client_account_id, category, side, subject) values ('000002aa-0000-4000-a000-000000000001', 'other', 'internal', 'Direct')$q$)
    like '%permission denied%', 'no direct insert';
  assert pg_temp.tk_err('update public.tickets set priority = ''low''') like '%permission denied%', 'no direct update';
  assert pg_temp.tk_err('insert into public.ticket_events (client_account_id, ticket_id, kind) select client_account_id, id, ''note'' from public.tickets') like '%permission denied%', 'no direct event';
  assert public.ops_tickets('000002aa-0000-4000-a000-000000000001') -> 'rows' = '[]', 'QA may look';
end $$;
reset role;
create temporary table tk (n integer, id uuid) on commit drop;
grant all on tk to authenticated;
select pg_temp.tk_as('4');
insert into tk select 1, (public.ops_create_ticket('{"client_account_id": "000002aa-0000-4000-a000-000000000001", "category": "damage_shortage", "priority": "high",
  "side": "shipper", "booking_id": "000002ae-0000-4000-a000-000000000001", "subject": "Two bags short", "take": true}') ->> 'id')::uuid;
do $$
declare t jsonb := public.ops_ticket((select id from tk where n = 1));
begin
  assert t ->> 'owner_id' is null and t ->> 'status' = 'new', 'dispatch cannot own a ticket';
  assert t ->> 'party' = 'Complainer', 'the person comes from the booking';
  assert (t ->> 'reply_due_at')::timestamptz = now() + interval '30 minutes' and (t ->> 'due_at')::timestamptz = now() + interval '8 hours', 'high priority deadlines';
  assert pg_temp.tk_err(format('select public.ops_assign_ticket(%L, %L)', (select id from tk where n = 1), '000002ac-0000-4000-a000-000000000004')) is not null, 'dispatch cannot take it';
  perform public.ops_ticket_note((select id from tk where n = 1), 'Counted twice at the dock', false, array['000002ac-0000-4000-a000-000000000001'::uuid]);
  assert pg_temp.tk_err($q$select public.ops_create_ticket('{"client_account_id": "000002aa-0000-4000-a000-000000000001", "category": "other", "side": "shipper", "subject": "Wrong", "party_id": "000002ac-0000-4000-a000-000000000001"}')$q$)
    like '%not found%', 'an unknown person is refused';
end $$;
reset role;
do $$
begin
  assert (select count(*) from public.interactions where ticket_id = (select id from tk where n = 1) and disposition = 'template:ticket_ack:') = 1, 'one message to the shipper';
  assert (select app.message_variables(i) ->> 'subject' from public.interactions i where ticket_id = (select id from tk where n = 1)) = 'Two bags short', 'the message knows the subject';
  assert exists (select 1 from public.notifications where recipient_id = '000002ac-0000-4000-a000-000000000001' and kind = 'mention'), 'the mention alerts';
end $$;

-- 3. Taking, working, pausing.
select pg_temp.tk_as('1');
do $$
declare v uuid := (select id from tk where n = 1); t jsonb;
begin
  assert pg_temp.tk_err(format('select public.ops_move_ticket(%L, ''resolved'', ''All good now'', ''fixed'')', v)) like '%Take the ticket first%', 'own it before solving it';
  perform public.ops_assign_ticket(v, '000002ac-0000-4000-a000-000000000001');
  perform public.ops_move_ticket(v, 'waiting_customer');
  t := public.ops_ticket(v);
  assert t ->> 'due_at' is null and (t ->> 'paused_left')::int = 480, 'the clock stops with 8 hours left';
  assert pg_temp.tk_err(format('select public.ops_update_ticket(%L, ''{"priority": "urgent"}'')', v)) like '%reason%', 'a new priority needs a reason';
  perform public.ops_update_ticket(v, '{"priority": "urgent"}', 'Factory stopped');
  assert (public.ops_ticket(v) ->> 'paused_left')::int = 240, 'four hours less for urgent';
  perform public.ops_move_ticket(v, 'open');
  t := public.ops_ticket(v);
  assert (t ->> 'due_at')::timestamptz = now() + interval '4 hours' and t ->> 'paused_left' is null, 'the clock goes on';
  assert (t ->> 'reply_due_at')::timestamptz = now() + interval '15 minutes', 'the reply deadline follows too';
  assert (public.ops_tickets('000002aa-0000-4000-a000-000000000001', 'mine') #>> '{counts,mine}') = '1', 'it is in my list';
end $$;
select pg_temp.tk_as('2');
do $$
declare v uuid := (select id from tk where n = 1);
begin
  assert pg_temp.tk_err(format('select public.ops_move_ticket(%L, ''waiting_internal'')', v)) like '%Someone else has this ticket%', 'not yours';
  assert pg_temp.tk_err(format('select public.ops_assign_ticket(%L, %L, ''Give to lead'')', v, '000002ac-0000-4000-a000-000000000003')) like '%owner or a team lead%', 'not yours to hand over';
  assert pg_temp.tk_err(format('select public.ops_assign_ticket(%L, %L)', v, '000002ac-0000-4000-a000-000000000002')) like '%reason%', 'taking over needs a reason';
end $$;

-- 4. First reply, solving, reopening.
reset role;
insert into public.interactions (client_account_id, channel, direction, party_type, party_id, staff_id, message_body, delivery_status)
values ('000002aa-0000-4000-a000-000000000001', 'whatsapp', 'outbound', 'shipper', '000002ad-0000-4000-a000-000000000001',
  '000002ac-0000-4000-a000-000000000002', 'Unrelated chat from someone else', 'queued');
do $$ begin assert (select first_replied_at from public.tickets where id = (select id from tk where n = 1)) is null, 'someone else''s chat is not the reply'; end $$;
insert into public.interactions (client_account_id, channel, direction, party_type, party_id, staff_id, message_body, delivery_status)
values ('000002aa-0000-4000-a000-000000000001', 'whatsapp', 'outbound', 'shipper', '000002ad-0000-4000-a000-000000000001',
  '000002ac-0000-4000-a000-000000000001', 'We are checking with the hub', 'queued');
do $$ begin assert (select first_replied_at from public.tickets where id = (select id from tk where n = 1)) is not null, 'the owner''s chat is the reply'; end $$;
select pg_temp.tk_as('1');
do $$
declare v uuid := (select id from tk where n = 1); t jsonb;
begin
  assert pg_temp.tk_err(format('select public.ops_move_ticket(%L, ''resolved'', ''All good now'', ''nonsense'')', v)) like '%Choose how it ended%', 'a known code';
  assert pg_temp.tk_err(format('select public.ops_move_ticket(%L, ''resolved'', null, ''fixed'')', v)) like '%how it was solved%', 'a note';
  assert pg_temp.tk_err(format('select public.ops_move_ticket(%L, ''closed'')', v)) like '%cannot go to%', 'solve before closing';
  perform public.ops_move_ticket(v, 'resolved', 'Bags found at the hub', 'fixed');
  assert pg_temp.tk_err(format('select public.ops_move_ticket(%L, ''open'')', v)) like '%why%', 'reopening needs a reason';
  perform public.ops_move_ticket(v, 'open', 'Still one bag short');
  t := public.ops_ticket(v);
  assert t ->> 'resolution_code' is null and (t ->> 'reopened_count')::int = 1 and (t ->> 'due_at')::timestamptz = now() + interval '4 hours', 'reopened with a fresh deadline';
  perform public.ops_move_ticket(v, 'resolved', 'Last bag delivered', 'fixed');
end $$;
reset role;
update public.tickets set resolved_at = now() - interval '8 days' where id = (select id from tk where n = 1);
select pg_temp.tk_as('3');
do $$ begin assert pg_temp.tk_err(format('select public.ops_move_ticket(%L, ''open'', ''Too late really'')', (select id from tk where n = 1))) like '%too long ago%', 'not after 7 days'; end $$;

-- 5. Exceptions open tickets. A trip agent raises them: nobody is alerted to their own action.
select pg_temp.tk_as('2');
reset role;
do $$
declare b constant uuid := '000002ae-0000-4000-a000-000000000001'; x uuid; y uuid; z uuid; d uuid; before bigint;
begin
  select count(*) into before from public.interactions where disposition like 'template:ticket_ack%' and client_account_id = '000002aa-0000-4000-a000-000000000001';
  x := app.raise_exception(b, 'damage_shortage', 'high', 'Wet cartons', null, false);
  assert (select t.category = 'damage_shortage' and t.priority = 'high' and t.owner_id is null and t.description = 'Wet cartons'
    from public.tickets t join public.trip_exceptions e on e.ticket_id = t.id where e.id = x), 'damage opens a ticket';
  z := app.raise_exception(b, 'damage_shortage', 'high', 'More wet cartons', null, false);
  assert (select ticket_id from public.trip_exceptions where id = z) = (select ticket_id from public.trip_exceptions where id = x), 'the second damage joins the open ticket';
  d := app.raise_exception(b, 'delay', 'medium', 'Traffic', null, false);
  assert (select ticket_id from public.trip_exceptions where id = d) is null, 'a delay does not';
  y := app.raise_exception(b, 'accident', 'critical', 'Hit a divider', null, false);
  assert (select t.priority from public.tickets t join public.trip_exceptions e on e.ticket_id = t.id where e.id = y) = 'urgent', 'an accident is urgent';
  assert exists (select 1 from public.notifications where recipient_id = '000002ac-0000-4000-a000-000000000003' and title like 'Urgent ticket%'), 'team leads hear of it';
  assert before = (select count(*) from public.interactions where disposition like 'template:ticket_ack%' and client_account_id = '000002aa-0000-4000-a000-000000000001'), 'the customer gets no automatic message';
end $$;

-- 6. Another account sees nothing.
select pg_temp.tk_as('1');
do $$
declare other uuid := (select id from public.client_accounts where id <> '000002aa-0000-4000-a000-000000000001' limit 1);
begin
  assert other is null, 'other accounts are hidden';
  assert pg_temp.tk_err($q$select public.ops_tickets('00000000-0000-0000-0000-000000000001')$q$) like '%cannot see%', 'no list of another account';
  assert pg_temp.tk_err($q$select public.ops_ticket('00000000-0000-0000-0000-000000000001')$q$) like '%not found%', 'no unknown ticket';
  assert jsonb_array_length(public.ops_ticket((select id from public.tickets where sub_category = 'damage_shortage')) -> 'timeline') >= 3, 'trip events are on the timeline';
end $$;
reset role;
select 'tickets: all passed' as result;
rollback;
