-- Phase 6 trip control tests: board and roles, check-call sweep (one open per
-- trip, idempotent), trip updates through one function, detention, overdue
-- escalation, exceptions (blocking, resume needs trips.approve), driver not
-- reachable, POD (files, maker-checker, reject and resubmit), truck freed on
-- unload and on cancel, tracking links (hash only, public view leaks nothing),
-- driver WhatsApp replies. One transaction, rolled back.

begin;

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('0000006a-0000-4000-a000-000000000001', 'trips-a', 'Trips A', true);

create temporary table trp_users (user_id uuid, staff_id uuid, role_key text) on commit drop;
insert into trp_users values
  ('0000006b-0000-4000-a000-000000000001', '0000006c-0000-4000-a000-000000000001', 'trip_agent'),
  ('0000006b-0000-4000-a000-000000000002', '0000006c-0000-4000-a000-000000000002', 'trip_agent'),
  ('0000006b-0000-4000-a000-000000000003', '0000006c-0000-4000-a000-000000000003', 'team_lead'),
  ('0000006b-0000-4000-a000-000000000004', '0000006c-0000-4000-a000-000000000004', 'shipper_agent'),
  ('0000006b-0000-4000-a000-000000000005', '0000006c-0000-4000-a000-000000000005', 'dispatch_agent'),
  ('0000006b-0000-4000-a000-000000000006', '0000006c-0000-4000-a000-000000000006', 'team_lead');
grant select on trp_users to authenticated;

insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'trp-' || right(staff_id::text, 1) || '@trips.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000'
from trp_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, '0000006a-0000-4000-a000-000000000001', u.user_id, 'trp-' || right(u.staff_id::text, 1) || '@trips.test',
  u.role_key || ' ' || right(u.staff_id::text, 1),
  (select id from public.roles r where r.client_account_id = '0000006a-0000-4000-a000-000000000001' and r.key = u.role_key)
from trp_users u;

create function pg_temp.trp_as(p_staff text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from trp_users where staff_id = ('0000006c-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated',
    'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;

create temporary table trp_ids (k text primary key, id uuid) on commit drop;
grant all on trp_ids to authenticated;

select set_config('app.reason', 'trip test data', true);
select set_config('app.transporter_status', 'on', true);
insert into public.shippers (id, client_account_id, name, preferred_language) values
  ('0000006d-0000-4000-a000-000000000001', '0000006a-0000-4000-a000-000000000001', 'Trip Mills', 'ta');
insert into public.transporters (id, client_account_id, name, home_city, status, service_lanes) values
  ('0000006e-0000-4000-a000-000000000001', '0000006a-0000-4000-a000-000000000001', 'Erode Roadways', 'Erode', 'active', '[]');
select set_config('app.transporter_status', 'off', true);
insert into public.trucks (id, client_account_id, transporter_id, vehicle_number, truck_type_slug, status,
  rc_expiry, insurance_expiry, permit_expiry, fitness_expiry) values
  ('0000006f-0000-4000-a000-000000000011', '0000006a-0000-4000-a000-000000000001', '0000006e-0000-4000-a000-000000000001',
   'TN33AB6011', 'lcv-14ft', 'available', current_date + 365, current_date + 365, current_date + 365, current_date + 365),
  ('0000006f-0000-4000-a000-000000000012', '0000006a-0000-4000-a000-000000000001', '0000006e-0000-4000-a000-000000000001',
   'TN33AB6012', 'lcv-14ft', 'available', current_date + 365, current_date + 365, current_date + 365, current_date + 365);
insert into public.drivers (id, client_account_id, transporter_id, name, phone_e164, licence_expiry, languages, status) values
  ('00000070-0000-4000-a000-000000000011', '0000006a-0000-4000-a000-000000000001', '0000006e-0000-4000-a000-000000000001',
   'Murugan Selvam', '+919000060011', current_date + 365, array['ta'], 'active'),
  ('00000070-0000-4000-a000-000000000012', '0000006a-0000-4000-a000-000000000001', '0000006e-0000-4000-a000-000000000001',
   'Ravi Kumar', '+919000060012', current_date + 365, array['hi'], 'active');

insert into trp_ids
select 'quote', public.ops_save_quote_as('0000006b-0000-4000-a000-000000000004', jsonb_build_object(
  'client_account_id', '0000006a-0000-4000-a000-000000000001',
  'shipper_id', '0000006d-0000-4000-a000-000000000001',
  'truck_type_slug', 'lcv-14ft', 'suggested_fare_paise', 2000000, 'gst_pct', 5,
  'distance_km', 400, 'distance_source', 'approximate', 'from_city', 'Erode', 'to_city', 'Chennai',
  'rate_card_version', 'test'));
reset role;

-- Two bookings, offered, accepted and assigned (b1: truck 11 + Murugan, b2: truck 12 + Ravi).
do $$
declare
  v_ids uuid[];
  v_o uuid;
  i integer;
begin
  perform pg_temp.trp_as('4');
  v_ids := public.ops_create_booking(jsonb_build_object(
    'client_account_id', '0000006a-0000-4000-a000-000000000001', 'quote_id', (select id from trp_ids where k = 'quote'),
    'shipper_id', '0000006d-0000-4000-a000-000000000001', 'truck_type_slug', 'lcv-14ft',
    'pickup_window_start', now() + interval '3 hours', 'shipper_fare_paise', 2000000, 'quantity', 2, 'packages', 40,
    'pickup', jsonb_build_object('address', 'Gate 2, SIPCOT', 'city', 'Erode'),
    'drop', jsonb_build_object('address', 'Ambattur Estate', 'city', 'Chennai'),
    'confirmed_via', 'call', 'confirmation_ref', 'REC-T1'));
  execute 'reset role';
  insert into trp_ids values ('b1', v_ids[1]), ('b2', v_ids[2]);

  perform pg_temp.trp_as('5');
  for i in 1..2 loop
    perform public.ops_offer_booking(v_ids[i], array['0000006e-0000-4000-a000-000000000001'::uuid], 1700000);
    select id into v_o from public.ops_booking_offers(v_ids[i]) limit 1;
    perform public.ops_record_offer_response(v_o, 'accepted');
  end loop;
  perform public.ops_assign_truck(v_ids[1], '0000006f-0000-4000-a000-000000000011', '00000070-0000-4000-a000-000000000011');
  perform public.ops_assign_truck(v_ids[2], '0000006f-0000-4000-a000-000000000012', '00000070-0000-4000-a000-000000000012');
  execute 'reset role';
  assert (select count(*) from public.trips where booking_id = any (v_ids)) = 2, 'two trips';
end $$;

-- ---------------------------------------------------------------------------
-- 1. Board, roles and the check-call sweep.
-- ---------------------------------------------------------------------------
do $$
declare
  v_b1 uuid := (select id from trp_ids where k = 'b1');
  v_trip uuid := (select id from public.trips where booking_id = (select id from trp_ids where k = 'b1'));
begin
  assert app.detention_minutes(now() - interval '4 hours', null, 3) = 60, 'detention: 4 h at the stop, 3 free = 60 min';
  assert app.detention_minutes(now() - interval '2 hours', null, 3) = 0, 'detention: inside free time = 0';
  assert app.detention_minutes(null, null, 3) = 0, 'detention: never arrived = 0';

  perform app.run_trip_sweep();
  perform app.run_trip_sweep();
  assert (select count(*) from public.check_calls cc join public.trips tr on tr.id = cc.trip_id
    where tr.client_account_id = '0000006a-0000-4000-a000-000000000001' and cc.done_at is null) = 2,
    'sweep twice: one open check-call per trip';
  assert (select rule from public.check_calls where trip_id = v_trip and done_at is null) = 'before_pickup',
    'first check-call is before pickup';
  assert (select due_at from public.check_calls where trip_id = v_trip and done_at is null)
    = (select pickup_window_start - interval '1 hour' from public.bookings where id = v_b1), 'due an hour before pickup';

  perform pg_temp.trp_as('1');
  assert (select count(*) from public.ops_trip_board('0000006a-0000-4000-a000-000000000001')) = 2, 'board shows both trips';
  assert (select driver_phone_masked from public.ops_trip_board('0000006a-0000-4000-a000-000000000001')
    where booking_id = v_b1) like '+91 ••••••%', 'driver phone masked on the board';
  begin
    insert into public.trip_events (client_account_id, trip_id, kind) values
      ('0000006a-0000-4000-a000-000000000001', v_trip, 'note');
    raise exception using errcode = 'TB001', message = 'staff inserted a trip event directly';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.check_calls set done_at = now(), outcome = 'reached' where trip_id = v_trip;
    raise exception using errcode = 'TB001', message = 'staff updated a check-call directly';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  -- Dispatch agents see trips but can't update them; shipper agents can't either.
  perform pg_temp.trp_as('5');
  assert (select count(*) from public.ops_trip_board('0000006a-0000-4000-a000-000000000001')) = 2, 'dispatch sees the board';
  begin
    perform public.ops_update_trip(v_b1, '{"state_to": "reached_pickup"}');
    raise exception using errcode = 'TB001', message = 'dispatch agent updated a trip';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
end $$;

-- ---------------------------------------------------------------------------
-- 2. Trip updates, detention, overdue.
-- ---------------------------------------------------------------------------
do $$
declare
  v_b1 uuid := (select id from trp_ids where k = 'b1');
  v_trip uuid := (select id from public.trips where booking_id = (select id from trp_ids where k = 'b1'));
  v_cc uuid;
begin
  perform pg_temp.trp_as('1');
  perform public.ops_claim_trip(v_b1);
  v_cc := (select id from public.check_calls where trip_id = v_trip and done_at is null);
  assert (select assigned_to from public.check_calls where id = v_cc) = '0000006c-0000-4000-a000-000000000001',
    'claiming a trip brings its check-call';
  begin
    perform public.ops_update_trip(v_b1, '{"state_to": "in_transit"}');
    raise exception using errcode = 'TB001', message = 'skipped a trip state';
  exception when check_violation then null;
  end;
  perform public.ops_update_trip(v_b1, jsonb_build_object('check_call_id', v_cc, 'outcome', 'reached',
    'state_to', 'reached_pickup', 'location_text', 'SIPCOT gate', 'lat', 11.34, 'lng', 77.72));
  execute 'reset role';

  assert (select status from public.bookings where id = v_b1) = 'reached_pickup', 'reached pickup';
  assert (select done_at is not null and outcome = 'reached' from public.check_calls where id = v_cc), 'check-call answered';
  assert (select reached_pickup_at is not null and last_source = 'call' and last_location_text = 'SIPCOT gate'
    from public.trips where id = v_trip), 'milestone, source and location on the trip';
  assert exists (select 1 from public.trip_events where trip_id = v_trip and kind = 'status' and state = 'reached_pickup'),
    'status event';
  assert exists (select 1 from public.interactions where booking_id = v_b1 and delivery_status in ('queued', 'held')
    and disposition = 'template:trip_reached_pickup:ta'), 'shipper told in their language (queued)';

  -- Four hours at pickup: one hour of detention.
  perform set_config('app.reason', 'test: arrived earlier', true);
  update public.trips set reached_pickup_at = now() - interval '4 hours' where id = v_trip;
  perform app.run_trip_sweep();
  assert exists (select 1 from public.trip_events where trip_id = v_trip and kind = 'detention'
    and payload ->> 'at' = 'pickup'), 'detention event at pickup';
  perform app.run_trip_sweep();
  assert (select count(*) from public.trip_events where trip_id = v_trip and kind = 'detention') = 1,
    'detention recorded once';
  assert (select rule from public.check_calls where trip_id = v_trip and done_at is null) = 'loading_end',
    'next check-call: loading end';

  -- Overdue: the open check-call is past its grace.
  perform set_config('app.reason', 'test: overdue', true);
  update public.check_calls set due_at = now() - interval '2 hours' where trip_id = v_trip and done_at is null;
  perform pg_temp.trp_as('1');
  assert (select overdue from public.ops_trip_board('0000006a-0000-4000-a000-000000000001') where booking_id = v_b1),
    'board marks it overdue';
  assert (select detention_minutes from public.ops_trip_board('0000006a-0000-4000-a000-000000000001')
    where booking_id = v_b1) between 59 and 61, 'board shows running detention';
  execute 'reset role';
  perform app.run_trip_sweep();
  assert exists (select 1 from public.notifications where recipient_id = '0000006c-0000-4000-a000-000000000001'
    and kind = 'sla_breach' and link = '/trips?booking=' || v_b1), 'owner told about the overdue check-call';
  assert (select delay_risk from public.trips where id = v_trip) = 'low', 'overdue check-call: low delay risk';

  perform pg_temp.trp_as('1');
  perform public.ops_update_trip(v_b1, '{"state_to": "loaded"}');
  perform public.ops_update_trip(v_b1, jsonb_build_object('state_to', 'in_transit', 'eta', now() + interval '8 hours',
    'location_text', 'Perundurai'));
  execute 'reset role';
  assert (select detention_pickup_minutes from public.trips where id = v_trip) between 59 and 61,
    'detention at pickup kept when loaded';
  perform app.run_trip_sweep();
  assert (select rule from public.check_calls where trip_id = v_trip and done_at is null) = 'transit',
    'next check-call: in transit';

  -- Not reachable three times: retry each time, then an exception.
  perform pg_temp.trp_as('1');
  perform public.ops_update_trip(v_b1, '{"outcome": "not_reachable"}');
  assert (select rule from public.check_calls where trip_id = v_trip and done_at is null) = 'retry', 'retry scheduled';
  perform public.ops_update_trip(v_b1, '{"outcome": "not_reachable"}');
  perform public.ops_update_trip(v_b1, '{"outcome": "not_reachable"}');
  execute 'reset role';
  assert exists (select 1 from public.trip_exceptions where trip_id = v_trip and exception_type = 'driver_unreachable'
    and status = 'open'), 'driver unreachable after three misses';
  assert (select status from public.bookings where id = v_b1) = 'in_transit', 'unreachable does not stop the trip';
end $$;

-- ---------------------------------------------------------------------------
-- 3. Exceptions: blocking, checklist, resume needs trips.approve.
-- ---------------------------------------------------------------------------
do $$
declare
  v_b1 uuid := (select id from trp_ids where k = 'b1');
  v_x uuid;
  v_list jsonb;
begin
  perform pg_temp.trp_as('1');
  begin
    perform public.ops_raise_exception(v_b1, 'breakdown', null, 'no');
    raise exception using errcode = 'TB001', message = 'exception without notes';
  exception when raise_exception then
    if sqlerrm not like 'Say what happened%' then raise; end if;
  end;
  v_x := public.ops_raise_exception(v_b1, 'breakdown', null, 'Clutch plate gone near Bhavani');
  assert (select status || ':' || exception_from_state from public.bookings where id = v_b1) = 'exception:in_transit',
    'breakdown stops the trip';
  v_list := (select checklist from public.trip_exceptions where id = v_x);
  assert jsonb_array_length(v_list) = 5, 'breakdown playbook checklist';
  perform public.ops_update_exception(v_x, jsonb_set(v_list, '{0,done}', 'true'));
  assert (select (checklist -> 0 ->> 'done')::boolean and checklist -> 0 ->> 'item' = v_list -> 0 ->> 'item'
    from public.trip_exceptions where id = v_x), 'checklist ticked, items kept';
  begin
    perform public.ops_update_exception(v_x, '[{"item": "x", "done": true}]');
    raise exception using errcode = 'TB001', message = 'checklist items replaced';
  exception when check_violation then null;
  end;
  begin
    perform public.ops_resolve_exception(v_x, 'Mechanic fixed the clutch');
    raise exception using errcode = 'TB001', message = 'trip agent resumed a stopped trip';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  assert exists (select 1 from public.interactions where booking_id = v_b1
    and disposition = 'template:delay_notice:ta'), 'shipper told about the delay (queued)';

  perform pg_temp.trp_as('3');
  perform public.ops_resolve_exception(v_x, 'Mechanic fixed the clutch');
  execute 'reset role';
  assert (select status from public.bookings where id = v_b1) = 'in_transit', 'resumed to in transit';
  assert (select status from public.trip_exceptions where id = v_x) = 'resolved', 'exception resolved';

  -- A non-blocking exception does not stop the trip.
  perform pg_temp.trp_as('1');
  perform public.ops_raise_exception(v_b1, 'route_deviation', 'low', 'Took the old NH bypass');
  execute 'reset role';
  assert (select status from public.bookings where id = v_b1) = 'in_transit', 'route deviation: trip continues';
end $$;

-- ---------------------------------------------------------------------------
-- 4. Unload, POD, maker-checker, truck freed.
-- ---------------------------------------------------------------------------
do $$
declare
  v_b1 uuid := (select id from trp_ids where k = 'b1');
  v_path text := '0000006a-0000-4000-a000-000000000001/' || (select id from trp_ids where k = 'b1') || '/pod-1.jpg';
  v_pod uuid;
  v_pod2 uuid;
begin
  perform pg_temp.trp_as('1');
  perform public.ops_update_trip(v_b1, '{"state_to": "reached_drop"}');
  begin
    perform public.ops_submit_pod(v_b1, jsonb_build_object('received_by', 'Store keeper',
      'files', jsonb_build_array(jsonb_build_object('path', v_path, 'name', 'pod-1.jpg'))));
    raise exception using errcode = 'TB001', message = 'POD before unloading';
  exception when check_violation then null;
  end;
  perform public.ops_update_trip(v_b1, '{"state_to": "unloaded"}');
  execute 'reset role';
  assert (select status from public.trucks where id = '0000006f-0000-4000-a000-000000000011') = 'available',
    'truck free once unloaded';
  assert (select ended_at is not null and unloaded_at is not null from public.trips where booking_id = v_b1), 'trip ended';

  perform pg_temp.trp_as('1');
  begin
    perform public.ops_submit_pod(v_b1, jsonb_build_object('received_by', 'Store keeper', 'files', '[]'::jsonb));
    raise exception using errcode = 'TB001', message = 'POD without files';
  exception when check_violation then null;
  end;
  begin
    perform public.ops_submit_pod(v_b1, jsonb_build_object('received_by', 'Store keeper',
      'files', jsonb_build_array(jsonb_build_object('path', v_path, 'name', 'pod-1.jpg'))));
    raise exception using errcode = 'TB001', message = 'POD with a file that was not uploaded';
  exception when check_violation then null;
  end;
  execute 'reset role';

  insert into storage.objects (bucket_id, name) values ('pod-files', v_path);
  perform pg_temp.trp_as('1');
  begin
    perform public.ops_submit_pod(v_b1, jsonb_build_object('received_by', 'Store keeper',
      'files', jsonb_build_array(jsonb_build_object('path',
        '0000006a-0000-4000-a000-000000000001/' || (select id from trp_ids where k = 'b2') || '/x.jpg', 'name', 'x.jpg'))));
    raise exception using errcode = 'TB001', message = 'POD with another booking''s file';
  exception when check_violation then null;
  end;
  v_pod := public.ops_submit_pod(v_b1, jsonb_build_object('received_by', 'Store keeper Anand',
    'packages_received', 38, 'shortage_notes', '2 bags short',
    'files', jsonb_build_array(jsonb_build_object('path', v_path, 'name', 'pod-1.jpg', 'mime', 'image/jpeg'))));
  assert (select status from public.bookings where id = v_b1) = 'pod_collected', 'POD collected';
  begin
    perform public.ops_verify_pod(v_pod, true);
    raise exception using errcode = 'TB001', message = 'trip agent verified a POD';
  exception when insufficient_privilege then null;
  end;
  -- Files open only through the audited access function.
  assert (select bucket from public.ops_pod_file_access((select id from public.pod_files where pod_id = v_pod))) = 'pod-files',
    'POD file access';
  execute 'reset role';
  assert exists (select 1 from audit.log where table_name = 'pod_files' and action = 'REVEAL'), 'file access audited';

  perform pg_temp.trp_as('3');
  assert (select count(*) from public.ops_pods_to_verify('0000006a-0000-4000-a000-000000000001')) = 1, 'POD waits for a lead';
  begin
    perform public.ops_verify_pod(v_pod, false, 'no');
    raise exception using errcode = 'TB001', message = 'rejected without a reason';
  exception when raise_exception then
    if sqlerrm not like 'Say why%' then raise; end if;
  end;
  perform public.ops_verify_pod(v_pod, false, 'Stamp not readable, ask for a clearer photo');
  assert (select status from public.bookings where id = v_b1) = 'pod_collected', 'rejected POD keeps the booking';
  execute 'reset role';

  -- The lead resubmits with a new photo; they can't verify their own POD.
  insert into storage.objects (bucket_id, name) values ('pod-files', replace(v_path, 'pod-1', 'pod-2'));
  perform pg_temp.trp_as('3');
  v_pod2 := public.ops_submit_pod(v_b1, jsonb_build_object('received_by', 'Store keeper Anand',
    'files', jsonb_build_array(jsonb_build_object('path', replace(v_path, 'pod-1', 'pod-2'), 'name', 'pod-2.jpg'))));
  begin
    perform public.ops_verify_pod(v_pod2, true);
    raise exception using errcode = 'TB001', message = 'maker verified their own POD';
  exception when insufficient_privilege then
    if sqlerrm not like 'Someone else%' then raise; end if;
  end;
  execute 'reset role';

  perform pg_temp.trp_as('6');
  perform public.ops_verify_pod(v_pod2, true);
  execute 'reset role';
  assert (select status from public.bookings where id = v_b1) = 'pod_verified', 'POD verified';
  assert exists (select 1 from public.interactions where booking_id = v_b1
    and disposition = 'template:trip_delivered_pod:ta'), 'delivery message queued';
  assert exists (select 1 from public.notifications where recipient_id = '0000006c-0000-4000-a000-000000000001'
    and title like 'POD rejected%'), 'submitter told about the rejection';
end $$;

-- ---------------------------------------------------------------------------
-- 5. Tracking links and the public view.
-- ---------------------------------------------------------------------------
do $$
declare
  v_b2 uuid := (select id from trp_ids where k = 'b2');
  v_link jsonb;
  v_view jsonb;
begin
  perform private.set_site_secret('trip-test-secret-0123456789abcdef0123');
  perform pg_temp.trp_as('1');
  v_link := public.ops_create_tracking_link(v_b2, true);
  assert v_link ->> 'url' like 'https://truckbuck.in/track/%', 'link url';
  begin
    perform token_hash from public.tracking_links limit 1;
    raise exception using errcode = 'TB001', message = 'staff read the token hash';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  assert not exists (select 1 from public.tracking_links where token_hash = convert_to(v_link ->> 'token', 'UTF8')),
    'token not stored in the clear';
  assert exists (select 1 from public.interactions where booking_id = v_b2
    and disposition = 'template:trip_tracking_link:ta'), 'link queued to the shipper';

  set local role anon;
  begin
    perform public.site_tracking_view('wrong-secret', v_link ->> 'token');
    raise exception using errcode = 'TB001', message = 'view without the site secret';
  exception when insufficient_privilege then null;
  end;
  v_view := public.site_tracking_view('trip-test-secret-0123456789abcdef0123', v_link ->> 'token');
  reset role;
  assert v_view ->> 'ref' is not null and v_view ->> 'status' = 'assigned' and v_view ->> 'vehicle_number' = 'TN33AB6012',
    'public view: ref, state, vehicle';
  assert v_view ->> 'driver_first_name' = 'Ravi', 'driver first name only';
  assert v_view::text not like '%+91%' and v_view::text not like '%9000060012%'
    and not (v_view ? 'shipper_fare_paise') and not (v_view ? 'pickup_address'), 'no phone, price or address';
  assert (select views from public.tracking_links where id = (v_link ->> 'id')::uuid) = 1, 'view counted';
  assert public.site_tracking_view('trip-test-secret-0123456789abcdef0123', 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA') ->> 'error'
    = 'not_found', 'unknown token';

  perform pg_temp.trp_as('1');
  perform public.ops_revoke_tracking_link((v_link ->> 'id')::uuid, 'Shipper asked to stop sharing');
  execute 'reset role';
  assert public.site_tracking_view('trip-test-secret-0123456789abcdef0123', v_link ->> 'token') ->> 'error' = 'expired',
    'revoked link';
end $$;

-- ---------------------------------------------------------------------------
-- 6. Driver WhatsApp replies; cancel frees the truck.
-- ---------------------------------------------------------------------------
do $$
declare
  v_b2 uuid := (select id from trp_ids where k = 'b2');
  v_trip uuid := (select id from public.trips where booking_id = (select id from trp_ids where k = 'b2'));
  v_p record;
begin
  select * into v_p from app.parse_driver_reply('1');
  assert v_p.state = 'reached_pickup' and v_p.confidence >= 0.9, 'quick reply 1';
  select * into v_p from app.parse_driver_reply('3 on the way');
  assert v_p.state = 'in_transit' and v_p.confidence >= 0.8, 'quick reply with words';
  select * into v_p from app.parse_driver_reply('13.0827, 80.2707');
  assert v_p.kind = 'location' and v_p.lat = 13.0827, 'coordinates';
  select * into v_p from app.parse_driver_reply('माल लोड हो गया');
  assert v_p.state = 'loaded' and v_p.confidence < 0.8, 'Hindi words: understood, needs review';
  select * into v_p from app.parse_driver_reply('call me later');
  assert v_p.kind = 'note' and v_p.confidence = 0, 'free text';

  -- "3" while assigned is not the next step: kept for an agent.
  perform app.ingest_driver_message('+919000060012', '3');
  assert (select status from public.bookings where id = v_b2) = 'assigned', 'out-of-order reply does not move the trip';
  -- "1" is the next step: the trip moves.
  perform app.ingest_driver_message('+919000060012', '1');
  assert (select status from public.bookings where id = v_b2) = 'reached_pickup', 'clear reply moves the trip';
  assert (select last_source from public.trips where id = v_trip) = 'whatsapp', 'source whatsapp';
  perform pg_temp.trp_as('1');
  assert (select driver_updates_to_review from public.ops_trip_board('0000006a-0000-4000-a000-000000000001')
    where booking_id = v_b2) = 1, 'one reply to review';
  execute 'reset role';
  assert app.ingest_driver_message('+919999999999', '1') is null, 'unknown driver ignored';

  -- Cancelling a trip at pickup needs a lead and frees the truck.
  perform pg_temp.trp_as('3');
  perform public.ops_cancel_booking(v_b2, 'Shipper cancelled at the gate', 0);
  execute 'reset role';
  assert (select status from public.trucks where id = '0000006f-0000-4000-a000-000000000012') = 'available',
    'cancel frees the truck';
  assert not exists (select 1 from public.check_calls where trip_id = v_trip and done_at is null),
    'cancelled trip: no open check-call';
end $$;

rollback;
