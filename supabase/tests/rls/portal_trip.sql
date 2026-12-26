-- FR8 parity phase 4 tests: trip page, papers, cancellation charge and help.
-- Two companies and one staff member. Proves: one company never reaches
-- another's trip, papers, files, links or help; staff are refused; no cost,
-- margin or transporter reaches a customer; the LR is issued at loading with
-- no prices; the cancellation charge the customer agrees to is the one
-- finance bills; e-way bill checks; help opens a ticket for the agent.
-- One transaction, rolled back. Needs the mobile project's mobile_profiles.

begin;

create temporary table portal_users (k text, user_id uuid, phone text) on commit drop;
insert into portal_users values
  ('a', '0000008a-0000-4000-a000-000000000001', '+919800000011'),
  ('b', '0000008a-0000-4000-a000-000000000002', '+919800000012'),
  ('staff', '0000008a-0000-4000-a000-000000000003', null);
grant select on portal_users to authenticated;
insert into auth.users (id, email, phone, aud, role, instance_id)
select user_id, case when k = 'staff' then 'trip-staff@portal.test' end, phone, 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from portal_users;
insert into public.mobile_profiles (user_id, phone_e164, full_name, roles, signup_source, status)
values ('0000008a-0000-4000-a000-000000000001', '+919800000011', 'Asha Kumar', array['shipper'], 'app', 'active'),
       ('0000008a-0000-4000-a000-000000000002', '+919800000012', 'Bala Raj', array['shipper'], 'app', 'active');
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
values ('0000008b-0000-4000-a000-000000000003', app.default_client_account_id(),
  '0000008a-0000-4000-a000-000000000003', 'trip-staff@portal.test', 'Priya Desk',
  (select id from public.roles r where r.client_account_id = app.default_client_account_id() and r.key = 'shipper_agent'));
insert into public.agent_presence (staff_id, client_account_id, status, since)
values ('0000008b-0000-4000-a000-000000000003', app.default_client_account_id(), 'available', now())
on conflict (staff_id) do update set status = 'available';
insert into public.service_areas (slug, name, state, lat, lng, radius_km, active, is_sample) values
  ('triptest-a', 'Triptest A', 'Tamil Nadu', 11, 77, 20, true, false),
  ('triptest-b', 'Triptest B', 'Tamil Nadu', 12, 78, 20, true, false);

create function pg_temp.as_user(p_k text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from portal_users where k = p_k),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.as_owner()
returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end $$;
create function pg_temp.fail(p_message text)
returns void language plpgsql as $$
begin
  raise exception using errcode = 'TB001', message = p_message;
end $$;
grant execute on function pg_temp.fail(text) to authenticated;

create function pg_temp.new_booking(p_user uuid)
returns text language sql as $$
  select public.portal_create_booking_as(p_user, jsonb_build_object('truck_type_slug', 'mcv-20ft',
    'from_slug', 'triptest-a', 'to_slug', 'triptest-b',
    'pickup_date', ((now() at time zone 'Asia/Kolkata')::date + 2)::text, 'pickup_slot', 'morning',
    'pickup_address', '12 Mill Road, Industrial Estate', 'drop_address', '4 Depot Street, Market Area',
    'material', 'Cotton bales', 'weight_tonnes', 3.5, 'payment_option', 'after_loading',
    'fare_paise', 2700000, 'gst_pct', 5, 'price_basis', 'estimate', 'price_is_sample', true,
    'rate_card_version', 'test'))
$$;

/** Puts a booking on a truck, as dispatch would, with a cost and margin a customer must never see. */
create function pg_temp.assign(p_ref text, p_status text default 'assigned')
returns uuid language plpgsql as $$
declare
  v_b public.bookings;
  v_tp uuid;
  v_truck uuid;
  v_driver uuid;
begin
  select * into v_b from public.bookings where ref = p_ref and client_account_id = app.default_client_account_id();
  select id into v_tp from public.transporters where name = 'Triptest Carriers';
  if v_tp is null then
    -- Seeded active, as ops_set_transporter_status would leave it.
    perform set_config('app.transporter_status', 'on', true);
    insert into public.transporters (client_account_id, name, status)
    values (app.default_client_account_id(), 'Triptest Carriers', 'active') returning id into v_tp;
    perform set_config('app.transporter_status', 'off', true);
  end if;
  insert into public.trucks (client_account_id, transporter_id, vehicle_number, truck_type_slug,
    rc_expiry, insurance_expiry, permit_expiry, fitness_expiry)
  values (app.default_client_account_id(), v_tp, 'TN01AB' || lpad((random() * 9999)::int::text, 4, '0'), 'mcv-20ft',
    current_date + 365, current_date + 365, current_date + 365, current_date + 365)
  returning id into v_truck;
  insert into public.drivers (client_account_id, transporter_id, name, phone_e164)
  values (app.default_client_account_id(), v_tp, 'Murugan Selvam', '+9198765' || lpad((random() * 99999)::int::text, 5, '0')) returning id into v_driver;
  perform set_config('app.booking_transition', 'on', true);
  update public.bookings set status = p_status, transporter_id = v_tp, truck_id = v_truck, driver_id = v_driver,
    transporter_cost_paise = 1500000
  where id = v_b.id;
  perform set_config('app.booking_transition', 'off', true);
  insert into public.trips (client_account_id, booking_id, truck_id, driver_id, last_location_text, last_lat, last_lng,
    last_event_at, eta, reached_pickup_at)
  values (app.default_client_account_id(), v_b.id, v_truck, v_driver, 'Near Salem bypass', 11.6, 78.1, now(),
    now() + interval '6 hours', now() - interval '30 hours');
  return v_b.id;
end $$;

create temporary table trip_refs (k text, ref text, id uuid) on commit drop;
grant select on trip_refs to authenticated;

select set_config('app.reason', 'phase 4 test', true);

-- Setup: two companies, A's booking on a truck, B's own booking.
do $$
declare v_ref text;
begin
  perform pg_temp.as_user('a');
  perform public.portal_register_shipper('Asha Textiles', 'Coimbatore');
  perform pg_temp.as_user('b');
  perform public.portal_register_shipper('Bala Traders', 'Salem');
  perform pg_temp.as_owner();
  perform set_config('app.reason', 'phase 4 test', true);
  v_ref := pg_temp.new_booking('0000008a-0000-4000-a000-000000000001');
  insert into trip_refs values ('a1', v_ref, pg_temp.assign(v_ref));
  v_ref := pg_temp.new_booking('0000008a-0000-4000-a000-000000000001');
  insert into trip_refs values ('a2', v_ref, pg_temp.assign(v_ref));
  v_ref := pg_temp.new_booking('0000008a-0000-4000-a000-000000000002');
  insert into trip_refs values ('b1', v_ref, (select id from public.bookings where ref = v_ref
    and client_account_id = app.default_client_account_id()));
end $$;

-- 1. The trip page: what A sees, and that nothing internal is in it.
do $$
declare v jsonb;
begin
  perform pg_temp.as_user('a');
  v := public.portal_trip((select ref from trip_refs where k = 'a1'));
  if v -> 'trip' ->> 'driver' <> 'Murugan' or v -> 'trip' ->> 'vehicle_number' !~ '^TN01AB'
     or v -> 'trip' ->> 'last_location_text' <> 'Near Salem bypass' or v -> 'trip' ->> 'eta' is null then
    perform pg_temp.fail('trip page wrong: ' || v::text);
  end if;
  if v::text ~* '(cost|margin|transporter|Triptest Carriers|98765)' then
    perform pg_temp.fail('internal detail on the trip page: ' || v::text);
  end if;
  -- 30 h at pickup, 3 free: 27 h = 2 started days, sample rates 800 then 1,000 rupees.
  if (v -> 'trip' -> 'halting' ->> 'charge_paise')::bigint <> 180000
     or not (v -> 'trip' -> 'halting' ->> 'sample')::boolean then
    perform pg_temp.fail('halting wrong: ' || (v -> 'trip' -> 'halting')::text);
  end if;
  -- Assigned, never tracked: 25 km both ways at 18 rupees = 900, plus 1,800 halting, marked sample.
  if not (v -> 'cancel' ->> 'allowed')::boolean or (v -> 'cancel' ->> 'charge_paise')::bigint <> 270000
     or not (v -> 'cancel' ->> 'sample')::boolean or jsonb_array_length(v -> 'cancel' -> 'reasons') < 3 then
    perform pg_temp.fail('cancel quote wrong: ' || (v -> 'cancel')::text);
  end if;
  if v -> 'lr' <> 'null'::jsonb then
    perform pg_temp.fail('LR before loading');
  end if;
  -- B's request has no truck yet: no trip, free cancellation.
  perform pg_temp.as_user('b');
  v := public.portal_trip((select ref from trip_refs where k = 'b1'));
  if v -> 'trip' <> 'null'::jsonb or (v -> 'cancel' ->> 'charge_paise')::bigint <> 0 then
    perform pg_temp.fail('requested booking trip/cancel wrong: ' || v::text);
  end if;
  perform pg_temp.as_owner();
end $$;

-- 2. Another company and staff are refused everywhere; no direct table reads.
do $$
declare
  v_a1 text := (select ref from trip_refs where k = 'a1');
  n bigint;
begin
  perform pg_temp.as_user('b');
  begin perform public.portal_trip(v_a1); perform pg_temp.fail('B read A''s trip');
  exception when no_data_found then null; end;
  begin perform public.portal_share_link(v_a1); perform pg_temp.fail('B shared A''s trip');
  exception when no_data_found then null; end;
  begin perform public.portal_open_help(v_a1, 'pod', 'Where is my POD please'); perform pg_temp.fail('B asked help on A');
  exception when no_data_found then null; end;
  begin perform public.portal_document_file(v_a1, 'eway_bill'); perform pg_temp.fail('B opened A''s file');
  exception when no_data_found then null; end;
  begin perform public.portal_lr_document(v_a1); perform pg_temp.fail('B read A''s LR');
  exception when no_data_found then null; end;
  begin perform public.portal_eway_upload_path(v_a1, 'application/pdf'); perform pg_temp.fail('B upload path on A');
  exception when no_data_found then null; end;
  begin perform public.portal_save_eway_bill(v_a1, '123456789012'); perform pg_temp.fail('B saved A''s e-way bill');
  exception when no_data_found then null; end;
  begin perform public.portal_cancel_booking(v_a1, 'not mine', 270000); perform pg_temp.fail('B cancelled A');
  exception when no_data_found then null; end;
  -- Customers cannot use the console functions.
  begin perform public.ops_trip_papers((select id from trip_refs where k = 'a1')); perform pg_temp.fail('customer ops_trip_papers');
  exception when insufficient_privilege then null; end;
  begin perform public.ops_cancellation_quote((select id from trip_refs where k = 'a1')); perform pg_temp.fail('customer ops quote');
  exception when insufficient_privilege then null; end;
  select count(*) into n from public.lorry_receipts;
  if n <> 0 then perform pg_temp.fail('customer read lorry_receipts'); end if;
  select count(*) into n from public.trips;
  if n <> 0 then perform pg_temp.fail('customer read trips'); end if;
  select count(*) into n from public.tickets;
  if n <> 0 then perform pg_temp.fail('customer read tickets'); end if;

  perform pg_temp.as_user('staff');
  begin perform public.portal_trip(v_a1); perform pg_temp.fail('staff used portal_trip');
  exception when insufficient_privilege then null; end;
  perform pg_temp.as_owner();
end $$;

-- 3. Share link and help.
do $$
declare
  v_a1 text := (select ref from trip_refs where k = 'a1');
  v jsonb;
  v_t public.tickets;
begin
  perform pg_temp.as_user('a');
  v := public.portal_share_link(v_a1);
  if v ->> 'url' !~ '/track/[A-Za-z0-9_-]{20,}$' then
    perform pg_temp.fail('share link wrong: ' || v::text);
  end if;
  begin perform public.portal_share_link((select ref from trip_refs where k = 'b1'));
    perform pg_temp.fail('A shared B''s booking');
  exception when no_data_found then null; end;

  begin perform public.portal_open_help(v_a1, 'refund', 'Something about money'); perform pg_temp.fail('bad topic');
  exception when invalid_parameter_value then null; end;
  v := public.portal_open_help(v_a1, 'pod', 'Please send the POD copy');
  if v ->> 'ref' is null or v ->> 'due_at' is null or v ->> 'reply_due_at' is null then
    perform pg_temp.fail('help ticket wrong: ' || v::text);
  end if;
  perform public.portal_open_help(v_a1, 'payment', 'When is the balance due');
  perform public.portal_open_help(v_a1, 'delivery', 'Will it arrive today');
  begin perform public.portal_open_help(v_a1, 'pod', 'One more question here'); perform pg_temp.fail('4th open help');
  exception when program_limit_exceeded then null; end;
  if jsonb_array_length(public.portal_trip(v_a1) -> 'help') <> 3 then
    perform pg_temp.fail('help list wrong');
  end if;
  perform pg_temp.as_owner();
  select * into v_t from public.tickets where booking_id = (select id from trip_refs where k = 'a1')
    and sub_category = 'pod';
  if v_t.source <> 'portal' or v_t.side <> 'shipper' or v_t.category <> 'document_issue'
     or v_t.owner_id is distinct from (select owner_staff_id from public.bookings where id = v_t.booking_id) then
    perform pg_temp.fail('ticket fields wrong');
  end if;
end $$;

-- 4. E-way bill, then the LR at loading.
do $$
declare
  v_a1 text := (select ref from trip_refs where k = 'a1');
  v_id uuid := (select id from trip_refs where k = 'a1');
  v jsonb;
  v_path text;
  v_lr public.lorry_receipts;
begin
  perform pg_temp.as_user('a');
  begin perform public.portal_save_eway_bill(v_a1, '12345'); perform pg_temp.fail('short e-way number');
  exception when invalid_parameter_value then null; end;
  v_path := public.portal_eway_upload_path(v_a1, 'application/pdf');
  if v_path !~ ('^' || app.default_client_account_id() || '/' || v_id || '/ewb/[0-9a-f-]{36}\.pdf$') then
    perform pg_temp.fail('upload path wrong: ' || v_path);
  end if;
  begin perform public.portal_eway_upload_path(v_a1, 'text/html'); perform pg_temp.fail('html upload');
  exception when invalid_parameter_value then null; end;
  -- A path that was never uploaded is refused.
  begin perform public.portal_save_eway_bill(v_a1, '1234 5678 9012', null, v_path); perform pg_temp.fail('missing file');
  exception when check_violation then null; end;
  v := public.portal_save_eway_bill(v_a1, '1234 5678 9012', (now() at time zone 'Asia/Kolkata')::date + 3);
  if v -> 'eway_bill' ->> 'number' <> '123456789012' then
    perform pg_temp.fail('e-way bill not saved: ' || v::text);
  end if;
  begin perform public.portal_lr_document(v_a1); perform pg_temp.fail('LR before loading');
  exception when no_data_found then null; end;
  perform pg_temp.as_owner();

  perform set_config('app.booking_transition', 'on', true);
  update public.bookings set status = 'loaded' where id = v_id;
  perform set_config('app.booking_transition', 'off', true);
  select * into v_lr from public.lorry_receipts where booking_id = v_id;
  if v_lr.lr_number !~ '^TB-LR-[0-9]{6}$' or v_lr.details ->> 'eway_bill_number' <> '123456789012'
     or v_lr.details -> 'consignor' ->> 'name' <> 'Asha Textiles' then
    perform pg_temp.fail('LR wrong: ' || row_to_json(v_lr)::text);
  end if;
  if v_lr.details::text ~* '(paise|fare|cost|margin|Triptest Carriers)' then
    perform pg_temp.fail('price or transporter on the LR');
  end if;
  -- Loading again issues no second LR.
  perform app.issue_lr(v_id);
  if (select count(*) from public.lorry_receipts where booking_id = v_id) <> 1 then
    perform pg_temp.fail('second LR');
  end if;

  perform pg_temp.as_user('a');
  v := public.portal_lr_document(v_a1);
  if v ->> 'number' <> v_lr.lr_number or v ->> 'path' !~ '/lr/TB-LR-[0-9]{6}\.pdf$' then
    perform pg_temp.fail('portal LR wrong: ' || v::text);
  end if;
  if public.portal_trip(v_a1) -> 'lr' ->> 'number' <> v_lr.lr_number then
    perform pg_temp.fail('LR missing on the trip page');
  end if;
  -- Loaded: no online cancellation.
  begin perform public.portal_cancel_booking(v_a1, 'Our plan changed', 0); perform pg_temp.fail('cancel after loading');
  exception when check_violation then null; end;
  perform pg_temp.as_user('staff');
  v := public.ops_trip_papers(v_id);
  if v -> 'lr' ->> 'number' <> v_lr.lr_number or (v ->> 'can_issue_lr')::boolean then
    perform pg_temp.fail('ops papers wrong: ' || v::text);
  end if;
  perform pg_temp.as_owner();
end $$;

-- 5. The charge the customer agrees to is the one finance bills.
do $$
declare
  v_a2 text := (select ref from trip_refs where k = 'a2');
  v_id uuid := (select id from trip_refs where k = 'a2');
  v jsonb;
begin
  perform pg_temp.as_user('staff');
  if (public.ops_cancellation_quote(v_id) ->> 'charge_paise')::bigint <> 270000 then
    perform pg_temp.fail('console quote differs from the portal');
  end if;
  perform pg_temp.as_user('a');
  begin perform public.portal_cancel_booking(v_a2, 'Our plan changed'); perform pg_temp.fail('cancel without the charge');
  exception when check_violation then null; end;
  begin perform public.portal_cancel_booking(v_a2, 'Our plan changed', 100); perform pg_temp.fail('cancel with a wrong charge');
  exception when check_violation then null; end;
  v := public.portal_cancel_booking(v_a2, 'Our plan changed', 270000);
  if v ->> 'status' <> 'cancelled' or (v ->> 'cancellation_charge_paise')::bigint <> 270000 then
    perform pg_temp.fail('cancel failed: ' || v::text);
  end if;
  perform pg_temp.as_owner();
  if (select cancellation_charge_paise from public.bookings where id = v_id) <> 270000 then
    perform pg_temp.fail('billed charge differs');
  end if;
  if (select t.status from public.trucks t join public.bookings b on b.truck_id = t.id where b.id = v_id) = 'on_trip' then
    perform pg_temp.fail('truck not released');
  end if;
  if (select ended_at from public.trips where booking_id = v_id) is null then
    perform pg_temp.fail('trip not ended');
  end if;
  -- Free while it waits: B's request.
  perform pg_temp.as_user('b');
  v := public.portal_cancel_booking((select ref from trip_refs where k = 'b1'), 'Booked by mistake');
  if v ->> 'status' <> 'cancelled' or coalesce((v ->> 'cancellation_charge_paise')::bigint, 0) <> 0 then
    perform pg_temp.fail('free cancel failed: ' || v::text);
  end if;
  perform pg_temp.as_owner();
end $$;

-- 6. Console cancel with no charge given uses the standard one. After a truck is
-- assigned it needs bookings.approve: a shipper agent is refused, a team lead may.
do $$
declare v_ref text; v_id uuid;
begin
  v_ref := pg_temp.new_booking('0000008a-0000-4000-a000-000000000001');
  v_id := pg_temp.assign(v_ref);
  perform pg_temp.as_user('staff');
  begin perform public.ops_cancel_booking(v_id, 'Customer called to cancel');
    perform pg_temp.fail('shipper agent cancelled an assigned booking');
  exception when insufficient_privilege then null; end;
  perform pg_temp.as_owner();
  update public.staff set role_id = (select id from public.roles r
    where r.client_account_id = app.default_client_account_id() and r.key = 'team_lead')
  where id = '0000008b-0000-4000-a000-000000000003';
  perform pg_temp.as_user('staff');
  perform public.ops_cancel_booking(v_id, 'Customer called to cancel');
  perform pg_temp.as_owner();
  if (select cancellation_charge_paise from public.bookings where id = v_id) <> 270000 then
    perform pg_temp.fail('console cancel did not use the standard charge');
  end if;
end $$;

select 'all portal trip tests passed' as result;
rollback;
