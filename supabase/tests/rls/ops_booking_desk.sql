-- Phase 4 booking desk tests: server-priced quotes, fare floor by role,
-- maker-checker fare approvals, multi-truck bookings, confirmation, enquiry
-- round robin and claim rules, cancel with charge, timeline. One
-- transaction, rolled back.

begin;

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('0000004a-0000-4000-a000-000000000001', 'desk-a', 'Desk A', true);

create temporary table desk_users (user_id uuid, staff_id uuid, role_key text) on commit drop;
insert into desk_users values
  ('0000004b-0000-4000-a000-000000000001', '0000004c-0000-4000-a000-000000000001', 'shipper_agent'),
  ('0000004b-0000-4000-a000-000000000002', '0000004c-0000-4000-a000-000000000002', 'shipper_agent'),
  ('0000004b-0000-4000-a000-000000000003', '0000004c-0000-4000-a000-000000000003', 'team_lead'),
  ('0000004b-0000-4000-a000-000000000004', '0000004c-0000-4000-a000-000000000004', 'dispatch_agent');
grant select on desk_users to authenticated;

insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'desk-' || right(staff_id::text, 1) || '@desk.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000'
from desk_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, '0000004a-0000-4000-a000-000000000001', u.user_id, 'desk-' || right(u.staff_id::text, 1) || '@desk.test',
  u.role_key, (select id from public.roles r where r.client_account_id = '0000004a-0000-4000-a000-000000000001' and r.key = u.role_key)
from desk_users u;
-- Agent 1 is Available, agent 2 is on a break.
insert into public.agent_presence (staff_id, client_account_id, status) values
  ('0000004c-0000-4000-a000-000000000001', '0000004a-0000-4000-a000-000000000001', 'available'),
  ('0000004c-0000-4000-a000-000000000002', '0000004a-0000-4000-a000-000000000001', 'break');

create function pg_temp.desk_as(p_staff text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from desk_users where staff_id = ('0000004c-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated',
    'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;

insert into public.shippers (id, client_account_id, name) values
  ('0000004d-0000-4000-a000-000000000001', '0000004a-0000-4000-a000-000000000001', 'Desk Mills');

-- A quote as the fare-quote function saves it: suggested Rs 20,000.
create temporary table desk_ids (k text primary key, id uuid) on commit drop;
grant all on desk_ids to authenticated;
insert into desk_ids
select 'quote', public.ops_save_quote_as('0000004b-0000-4000-a000-000000000001', jsonb_build_object(
  'client_account_id', '0000004a-0000-4000-a000-000000000001',
  'shipper_id', '0000004d-0000-4000-a000-000000000001',
  'truck_type_slug', 'lcv-14ft', 'suggested_fare_paise', 2000000, 'gst_pct', 5,
  'distance_km', 180, 'distance_source', 'approximate', 'from_city', 'Erode', 'to_city', 'Chennai',
  'rate_card_version', 'test'));
reset role;

-- ---------------------------------------------------------------------------
-- 1. Quotes are server-priced; fare floor by role.
-- ---------------------------------------------------------------------------
do $$
declare
  v_quote uuid := (select id from desk_ids where k = 'quote');
  v_base jsonb;
  v_ids uuid[];
begin
  assert (select created_by from public.quotes where id = v_quote) = '0000004b-0000-4000-a000-000000000001',
    'quote saved as the agent';

  perform pg_temp.desk_as('1');
  begin
    insert into public.quotes (client_account_id, shipper_fare_paise) values ('0000004a-0000-4000-a000-000000000001', 100);
    raise exception using errcode = 'TB001', message = 'staff cannot insert quotes directly';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.quotes set suggested_fare_paise = 100 where id = v_quote;
    raise exception using errcode = 'TB001', message = 'staff cannot edit quote amounts';
  exception when insufficient_privilege then null;
  end;
  -- Staff read the server price and route (the desk, approvals and board show them).
  assert (select from_city || suggested_fare_paise::text from public.quotes where id = v_quote) = 'Erode2000000',
    'staff read the quote price columns';
  assert app.fare_floor_paise('0000004a-0000-4000-a000-000000000001', 2000000) = 1900000, 'shipper desk floor is 5% below';

  v_base := jsonb_build_object(
    'client_account_id', '0000004a-0000-4000-a000-000000000001', 'quote_id', v_quote,
    'shipper_id', '0000004d-0000-4000-a000-000000000001', 'truck_type_slug', 'lcv-14ft',
    'pickup_window_start', now() + interval '1 day',
    'pickup', jsonb_build_object('address', 'Gate 2, SIPCOT', 'city', 'Erode'),
    'drop', jsonb_build_object('address', 'Ambattur Estate', 'city', 'Chennai'),
    'payment_terms_days', 30, 'confirmed_via', 'call', 'confirmation_ref', 'REC-1');

  begin
    perform public.ops_create_booking(v_base || '{"shipper_fare_paise": 1800000}');
    raise exception using errcode = 'TB001', message = 'fare below the floor was saved';
  exception when raise_exception then
    if sqlerrm not like 'Fare is below your limit%' then raise; end if;
  end;
  begin
    perform public.ops_create_booking((v_base - 'confirmed_via') || '{"shipper_fare_paise": 2000000}');
    raise exception using errcode = 'TB001', message = 'booking without confirmation was saved';
  exception when not_null_violation then null;
  end;
  begin
    perform public.ops_create_booking(v_base || '{"shipper_fare_paise": 2000000, "truck_type_slug": "mini-truck"}');
    raise exception using errcode = 'TB001', message = 'changed truck type kept the old price';
  exception when check_violation then null;
  end;

  -- 2. Maker-checker approval below the floor.
  insert into desk_ids select 'approval', public.ops_request_fare_approval(v_quote, 1800000, 'Repeat shipper, lane rate');
  begin
    perform public.ops_decide_fare_approval((select id from desk_ids where k = 'approval'), true);
    raise exception using errcode = 'TB001', message = 'agent approved a fare';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  assert exists (select 1 from public.notifications where recipient_id = '0000004c-0000-4000-a000-000000000003'
    and kind = 'approval'), 'team lead notified';
  assert not exists (select 1 from public.notifications where recipient_id = '0000004c-0000-4000-a000-000000000001'
    and kind = 'approval'), 'requester not notified of their own request';

  perform pg_temp.desk_as('3');
  perform public.ops_decide_fare_approval((select id from desk_ids where k = 'approval'), true, 'OK for this lane');
  execute 'reset role';

  -- 3. Multi-truck booking at the approved fare.
  perform pg_temp.desk_as('1');
  v_ids := public.ops_create_booking(v_base || '{"shipper_fare_paise": 1800000, "quantity": 3}');
  execute 'reset role';
  assert array_length(v_ids, 1) = 3, 'three bookings';
  assert (select count(*) from public.bookings where parent_booking_id = v_ids[1]) = 2, 'two linked to the first';
  assert (select count(*) from public.booking_stops where booking_id = any (v_ids)) = 6, 'two stops each';
  assert (select status from public.quotes where id = v_quote) = 'accepted', 'quote accepted';
  assert (select transporter_target_paise from public.quotes where id = v_quote) = 1584000, 'target 88% of fare';
  assert (select confirmed_via || ':' || confirmation_ref from public.bookings where id = v_ids[1]) = 'call:REC-1',
    'confirmation recorded';
  assert (select max(payment_terms_days) from public.bookings where id = any (v_ids)) = 0, 'no credit days unless credit is on';
  insert into desk_ids values ('booking', v_ids[1]);
end $$;

-- ---------------------------------------------------------------------------
-- 4. Enquiries: round robin, claim and release.
-- ---------------------------------------------------------------------------
do $$
declare
  v_enq uuid;
begin
  perform pg_temp.desk_as('4');
  begin
    insert into public.enquiries (client_account_id, source, contact_name) values
      ('0000004a-0000-4000-a000-000000000001', 'manual', 'Not my desk');
    raise exception using errcode = 'TB001', message = 'dispatch created an enquiry';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  perform pg_temp.desk_as('2');
  insert into public.enquiries (client_account_id, source, contact_name, phone_e164, pickup_text, drop_text)
  values ('0000004a-0000-4000-a000-000000000001', 'call', 'Caller', '+919000091111', 'Erode', 'Chennai')
  returning id into v_enq;
  execute 'reset role';
  assert (select assigned_to from public.enquiries where id = v_enq) = '0000004c-0000-4000-a000-000000000001',
    'assigned to the available agent, not the one on break';
  assert (select first_contact_due_at - created_at from public.enquiries where id = v_enq) = interval '15 minutes',
    'first-contact deadline';

  perform pg_temp.desk_as('2');
  begin
    perform public.ops_claim_enquiry(v_enq, true);
    raise exception using errcode = 'TB001', message = 'agent took another agent''s enquiry';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  perform pg_temp.desk_as('3');
  perform public.ops_claim_enquiry(v_enq, true);
  execute 'reset role';
  assert (select assigned_to from public.enquiries where id = v_enq) = '0000004c-0000-4000-a000-000000000003',
    'team lead can take it';
  perform pg_temp.desk_as('3');
  perform public.ops_claim_enquiry(v_enq, false);
  execute 'reset role';
  assert (select assigned_to from public.enquiries where id = v_enq) is null, 'released to the queue';
end $$;

-- ---------------------------------------------------------------------------
-- 5. Timeline, cancel with charge.
-- ---------------------------------------------------------------------------
do $$
declare
  v_booking uuid := (select id from desk_ids where k = 'booking');
begin
  perform pg_temp.desk_as('1');
  assert (select count(*) from public.ops_booking_timeline(v_booking) where kind = 'quote') >= 1, 'timeline has the quote';
  assert (select count(*) from public.ops_booking_timeline(v_booking) where kind = 'approval') = 1, 'timeline has the approval';
  assert (select count(*) from public.ops_booking_timeline(v_booking) where kind = 'status') = 1, 'timeline has the creation';
  assert (select count(*) from public.ops_booking_timeline(v_booking) where kind = 'call') = 1, 'timeline has the confirming call';

  begin
    perform public.ops_cancel_booking(v_booking, 'no', 0);
    raise exception using errcode = 'TB001', message = 'cancelled without a reason';
  exception when raise_exception then
    if sqlerrm not like 'A reason is required%' then raise; end if;
  end;
  perform public.ops_cancel_booking(v_booking, 'Shipper postponed the order', 150000);
  execute 'reset role';
  assert (select status || ':' || cancellation_charge_paise from public.bookings where id = v_booking) = 'cancelled:150000',
    'cancelled with charge';
  perform pg_temp.desk_as('1');
  assert (select confirmed_via from public.bookings where id = v_booking) = 'call', 'staff read the confirmation';
  execute 'reset role';
end $$;

rollback;
