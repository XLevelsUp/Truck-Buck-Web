-- Phase 8 F4 tests: who is asked, which replies count and which must not,
-- typed scores, low-score alerts and the transporter's rating.
-- One transaction, rolled back.

begin;
select set_config('app.reason', 'ratings test', true);
insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('000005aa-0000-4000-a000-000000000001', 'rt-sandbox', 'Rating sandbox', true);
create temporary table rt_users (user_id uuid, staff_id uuid, role_key text) on commit drop;
insert into rt_users values
  ('000005ab-0000-4000-a000-000000000001', '000005ac-0000-4000-a000-000000000001', 'shipper_agent'),
  ('000005ab-0000-4000-a000-000000000002', '000005ac-0000-4000-a000-000000000002', 'team_lead'),
  ('000005ab-0000-4000-a000-000000000003', '000005ac-0000-4000-a000-000000000003', 'dispatch_agent');
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'rt-' || right(staff_id::text, 1) || '@rt.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from rt_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, '000005aa-0000-4000-a000-000000000001', u.user_id, 'rt-' || right(u.staff_id::text, 1) || '@rt.test', u.role_key,
  (select id from public.roles r where r.client_account_id = '000005aa-0000-4000-a000-000000000001' and r.key = u.role_key)
from rt_users u;
grant select on rt_users to authenticated;
insert into private.whatsapp_numbers values ('pn-rating', '000005aa-0000-4000-a000-000000000001', 'test');
insert into public.shippers (id, client_account_id, name) values
  ('000005ad-0000-4000-a000-000000000001', '000005aa-0000-4000-a000-000000000001', 'Rating Mills');
insert into public.shipper_contacts (client_account_id, shipper_id, name, phone_e164, whatsapp_opt_in, is_primary, preferred_language) values
  ('000005aa-0000-4000-a000-000000000001', '000005ad-0000-4000-a000-000000000001', 'Priya', '+919000090001', true, true, 'en');
select set_config('app.transporter_status', 'on', true);
insert into public.transporters (id, client_account_id, name, status) values
  ('000005af-0000-4000-a000-000000000001', '000005aa-0000-4000-a000-000000000001', 'Rt Transport', 'active');
select set_config('app.transporter_status', 'off', true);
select set_config('app.booking_transition', 'on', true);
insert into public.bookings (id, client_account_id, shipper_id, transporter_id, truck_type_slug, pickup_window_start, shipper_fare_paise, transporter_cost_paise, status)
select ('000005ae-0000-4000-a000-00000000000' || n)::uuid, '000005aa-0000-4000-a000-000000000001', '000005ad-0000-4000-a000-000000000001',
  '000005af-0000-4000-a000-000000000001', 'lcv-14ft', now(), 10000000, 8000000, case when n = 4 then 'in_transit' else 'pod_verified' end from generate_series(1, 4) n;
select set_config('app.booking_transition', 'off', true);

create function pg_temp.rt_as(p_staff text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from rt_users where staff_id = ('000005ac-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.rt_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
/** The shipper writes; returns where it went. */
create function pg_temp.rt_says(p_text text, p_quote text default null) returns text language sql as $$
  select public.svc_ingest_whatsapp('mock', 'pn-rating', '919000090001', 'wamid.rt-' || gen_random_uuid(), p_text, null, p_quote, now()) ->> 'routed'
$$;

do $$
declare
  a constant uuid := '000005aa-0000-4000-a000-000000000001';
  s constant uuid := '000005ad-0000-4000-a000-000000000001';
  b constant text := '000005ae-0000-4000-a000-00000000000';
  t uuid; quiet uuid; v jsonb;
begin
  perform set_config('app.reason', 'ratings test', true);
  -- 1. Who is asked about a ticket.
  perform pg_temp.rt_as('1');
  quiet := (public.ops_create_ticket(jsonb_build_object('client_account_id', a, 'category', 'other', 'side', 'shipper', 'party_id', s, 'subject', 'They do not know', 'take', true, 'notify', false)) ->> 'id')::uuid;
  perform public.ops_move_ticket(quiet, 'resolved', 'Nothing to tell', 'fixed');
  t := (public.ops_create_ticket(jsonb_build_object('client_account_id', a, 'category', 'delay', 'side', 'shipper', 'party_id', s, 'subject', 'Late truck', 'take', true, 'notify', true)) ->> 'id')::uuid;
  perform public.ops_move_ticket(t, 'resolved', 'Truck arrived', 'fixed');
  execute 'reset role';
  assert not exists (select 1 from public.interactions where ticket_id = quiet), 'no message about a ticket they never heard of';
  assert (select count(*) from public.interactions where ticket_id = t and template_key = 'ticket_resolved') = 1, 'asked once';

  -- 2. Replies.
  assert pg_temp.rt_says('4') = 'inbox', 'not before the question is sent';
  update public.interactions set delivery_status = 'sent', provider = 'mock', provider_ref = 'wamid.ask-1', occurred_at = now() - interval '1 hour'
  where ticket_id = t and template_key = 'ticket_resolved';
  assert pg_temp.rt_says('4 trucks please') = 'inbox' and pg_temp.rt_says('6') = 'inbox' and pg_temp.rt_says('45') = 'inbox', 'only 1 to 5 alone';
  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, staff_id, message_body, delivery_status, occurred_at)
  values (a, 'whatsapp', 'outbound', 'shipper', s, '000005ac-0000-4000-a000-000000000001', 'How many bags were wet?', 'queued', now() - interval '30 minutes');
  assert pg_temp.rt_says('3') = 'inbox', 'the number answers our agent, not the score';
  assert pg_temp.rt_says(' 2/5 ', 'wamid.ask-1') = 'score', 'quoting our question always counts';
  assert (select score = 2 and score_source = 'whatsapp' from public.tickets where id = t), 'on the ticket';
  assert exists (select 1 from public.notifications where recipient_id = '000005ac-0000-4000-a000-000000000002' and title like 'Low score: 2 of 5%'), 'team leads hear of a 2';
  assert pg_temp.rt_says('5', 'wamid.ask-1') = 'inbox', 'one answer per question';
  assert (select score from public.tickets where id = t) = 2, 'unchanged';
  delete from public.interactions where message_body = 'How many bags were wet?';

  -- 3. Trips: asked once, two open questions are not guessed.
  perform app.ask_trip_score((b || '1')::uuid, null);
  perform app.ask_trip_score((b || '1')::uuid, null);
  perform app.ask_trip_score((b || '2')::uuid, null);
  assert (select count(*) from public.interactions where client_account_id = a and template_key = 'trip_rating_request') = 2, 'once per trip';
  update public.interactions set delivery_status = 'read', provider = 'mock', provider_ref = 'wamid.trip-' || right(booking_id::text, 1), occurred_at = now() - interval '1 hour'
  where client_account_id = a and template_key = 'trip_rating_request';
  assert pg_temp.rt_says('5') = 'inbox', 'two questions open: a person decides';
  assert pg_temp.rt_says('5', 'wamid.trip-1') = 'score', 'the quoted trip';
  assert pg_temp.rt_says('4') = 'score', 'now only one is open';
  assert (select booking_id from public.interactions where client_account_id = a and disposition = 'routed:score' and summary = '4') = (b || '2')::uuid, 'the message is on the right trip';
  assert (select rating from public.transporters where id = '000005af-0000-4000-a000-000000000001') is null, 'no rating from two trips';

  -- 4. Typed in by an agent.
  perform pg_temp.rt_as('3');
  assert pg_temp.rt_err(format('select public.ops_record_score(null, %L, 5)', b || '3')) like '%cannot record%', 'dispatch does not score';
  perform pg_temp.rt_as('1');
  assert pg_temp.rt_err(format('insert into public.ratings (client_account_id, booking_id, rater_type, ratee_type, score) values (%L, %L, ''shipper'', ''transporter'', 5)', a, b || '3')) like '%permission denied%', 'no direct score';
  assert pg_temp.rt_err(format('select public.ops_record_score(null, %L, 5)', b || '4')) like '%not delivered%', 'after delivery only';
  assert pg_temp.rt_err(format('select public.ops_record_score(null, %L, 6)', b || '3')) like '%1 to 5%', '1 to 5';
  perform public.ops_record_score(null, (b || '3')::uuid, 1, 'Driver was rude');
  assert pg_temp.rt_err(format('select public.ops_record_score(%L, null, 5, ''They changed it'')', t)) like '%Only a team lead%', 'an agent cannot replace it';
  perform pg_temp.rt_as('2');
  assert pg_temp.rt_err(format('select public.ops_record_score(%L, null, 5)', t)) like '%why%', 'a reason to replace';
  perform public.ops_record_score(t, null, 5, 'Called back, happy now');
  v := public.ops_tickets(a) -> 'summary';
  assert (v ->> 'solved')::int = 2 and (v ->> 'on_time')::int = 2 and (v ->> 'ticket_score')::numeric = 5 and (v ->> 'trip_score')::numeric = 3.3, 'the last 30 days, got ' || v::text;
  execute 'reset role';
  assert (select rating from public.transporters where id = '000005af-0000-4000-a000-000000000001') = 3.33, 'the average of three';

  -- 5. Asked again after a reopen, and only for a week.
  perform pg_temp.rt_as('1');
  perform public.ops_move_ticket(t, 'open', 'It is late again');
  perform public.ops_move_ticket(t, 'resolved', 'Truck arrived now', 'fixed');
  execute 'reset role';
  assert (select count(*) from public.interactions where ticket_id = t and template_key = 'ticket_resolved') = 2, 'asked again';
  update public.tickets set scored_at = now() - interval '10 days' where id = t;
  update public.interactions set delivery_status = 'sent', occurred_at = now() - interval '8 days' where ticket_id = t and template_key = 'ticket_resolved';
  assert pg_temp.rt_says('1') = 'inbox', 'a week later it is just a number';
  assert position('ask_trip_score' in pg_get_functiondef('public.ops_verify_pod(uuid, boolean, text)'::regprocedure)) > 0, 'a verified POD asks';
end $$;
select 'ratings: all passed' as result;
rollback;
