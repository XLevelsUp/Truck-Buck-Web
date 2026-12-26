-- FR8 parity phase 7 tests: FASTag crossings. Proves: a late ping never moves
-- the truck back; a crossing is stored once, only between loading and now; the
-- poller claims only loaded trips of accounts that switched it on, once per
-- interval; users cannot call the service functions; and a customer sees the
-- crossings of their own trip only. One transaction, rolled back.
-- Needs the mobile project's mobile_profiles.
begin;
select set_config('app.reason', 'fastag test', true);
insert into public.client_accounts (id, slug, name, is_sandbox)
values ('000007aa-0000-4000-a000-000000000001', 'fastag-sandbox', 'FASTag sandbox', true);
insert into public.settings (client_account_id, key, value)
values ('000007aa-0000-4000-a000-000000000001', 'fastag', '{"enabled": false, "poll_minutes": 30}')
on conflict (client_account_id, key) do update set value = excluded.value;
insert into public.shippers (id, client_account_id, name) values
  ('000007ad-0000-4000-a000-000000000001', '000007aa-0000-4000-a000-000000000001', 'Toll Co One'),
  ('000007ad-0000-4000-a000-000000000002', '000007aa-0000-4000-a000-000000000001', 'Toll Co Two');
insert into auth.users (id, phone, aud, role, instance_id) values
  ('000007ab-0000-4000-a000-000000000001', '+919800000081', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('000007ab-0000-4000-a000-000000000002', '+919800000082', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
insert into public.mobile_profiles (user_id, phone_e164, full_name, roles, signup_source, status) values
  ('000007ab-0000-4000-a000-000000000001', '+919800000081', 'Toll One', array['shipper'], 'app', 'active'),
  ('000007ab-0000-4000-a000-000000000002', '+919800000082', 'Toll Two', array['shipper'], 'app', 'active');
insert into public.portal_memberships (client_account_id, user_id, shipper_id, role) values
  ('000007aa-0000-4000-a000-000000000001', '000007ab-0000-4000-a000-000000000001', '000007ad-0000-4000-a000-000000000001', 'owner'),
  ('000007aa-0000-4000-a000-000000000001', '000007ab-0000-4000-a000-000000000002', '000007ad-0000-4000-a000-000000000002', 'owner');
insert into public.transporters (id, client_account_id, name, status)
values ('000007af-0000-4000-a000-000000000001', '000007aa-0000-4000-a000-000000000001', 'Toll Carriers', 'documents_pending');
select set_config('app.transporter_status', 'on', true);
update public.transporters set status = 'active' where id = '000007af-0000-4000-a000-000000000001';
select set_config('app.transporter_status', 'off', true);
insert into public.trucks (id, client_account_id, transporter_id, vehicle_number, truck_type_slug,
  rc_expiry, insurance_expiry, permit_expiry, fitness_expiry)
values ('000007b0-0000-4000-a000-000000000001', '000007aa-0000-4000-a000-000000000001', '000007af-0000-4000-a000-000000000001', 'TN38AB7001', 'lcv-14ft',
  current_date + 300, current_date + 300, current_date + 300, current_date + 300);
insert into public.drivers (id, client_account_id, transporter_id, name, phone_e164)
values ('000007b1-0000-4000-a000-000000000001', '000007aa-0000-4000-a000-000000000001', '000007af-0000-4000-a000-000000000001', 'Toll Driver', '+919800000083');

create function pg_temp.as_user(p_id text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', case when p_id is null then '' else json_build_object('sub', p_id,
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text end, true);
  if p_id is not null then execute 'set local role authenticated'; end if;
end $$;
create function pg_temp.err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;

do $$
declare
  a constant uuid := '000007aa-0000-4000-a000-000000000001';
  b uuid;
  r text;
  t uuid;
  tr public.trips;
  v jsonb;
  n integer;
begin
  perform set_config('app.booking_transition', 'on', true);
  insert into public.bookings (client_account_id, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise,
    status, transporter_id, truck_id, driver_id)
  values (a, '000007ad-0000-4000-a000-000000000001', 'lcv-14ft', now(), 1000000, 'in_transit',
    '000007af-0000-4000-a000-000000000001', '000007b0-0000-4000-a000-000000000001', '000007b1-0000-4000-a000-000000000001')
  returning id, ref into b, r;
  perform set_config('app.booking_transition', 'off', true);
  insert into public.trips (client_account_id, booking_id, truck_id, driver_id, loaded_at)
  values (a, b, '000007b0-0000-4000-a000-000000000001', '000007b1-0000-4000-a000-000000000001', now() - interval '10 hours')
  returning id into t;

  -- 1. Pings: the newer position stays when an older one arrives late.
  perform app.ingest_trip_ping(t, 11, 77, 'gps', now() - interval '1 hour');
  perform app.ingest_trip_ping(t, 10, 76, 'gps', now() - interval '5 hours');
  select * into tr from public.trips where id = t;
  assert tr.last_lat = 11 and tr.last_location_at = now() - interval '1 hour', 'a late ping moved the truck back';
  assert (select count(*) from public.trip_events where trip_id = t) = 2, 'both pings stay in the timeline';
  assert pg_temp.err(format('select app.ingest_trip_ping(%L, 1, 1, ''gps'', now() + interval ''1 day'')', t))
    like '%future%', 'future ping refused';

  -- 2. Crossings: once each, only since loading, never backwards.
  n := public.svc_record_crossings(t, jsonb_build_array(
    jsonb_build_object('id', 'c1', 'plaza', 'Plaza A', 'at', now() - interval '6 hours'),
    jsonb_build_object('id', 'c0', 'plaza', 'Before loading', 'at', now() - interval '20 hours'),
    jsonb_build_object('id', 'c9', 'plaza', 'Tomorrow', 'at', now() + interval '1 day')));
  assert n = 1, 'one crossing kept, got ' || n;
  assert (select last_lat from public.trips where id = t) = 11, 'an old crossing moved the truck back';
  v := jsonb_build_array(jsonb_build_object('id', 'c1', 'plaza', 'Plaza A', 'at', now() - interval '6 hours'),
    jsonb_build_object('id', 'c2', 'plaza', 'Plaza B', 'at', now() - interval '10 minutes'));
  assert public.svc_record_crossings(t, v) = 1, 'only the new one is added';
  assert public.svc_record_crossings(t, v) = 0, 'a repeat adds nothing';
  select * into tr from public.trips where id = t;
  assert tr.last_location_text = 'Plaza B' and tr.last_source = 'fastag' and tr.last_lat is null, 'position is Plaza B';

  -- 3. Another writer's position counts as seen now.
  update public.trips set last_location_text = 'Near Salem' where id = t;
  assert (select last_location_at from public.trips where id = t) = now(), 'position stamped';

  -- 4. Claiming: only when switched on, once per interval.
  assert not exists (select 1 from public.svc_claim_fastag(100) c where c.trip_id = t), 'off by default';
  update public.settings set value = '{"enabled": true, "poll_minutes": 30}' where client_account_id = a and key = 'fastag';
  assert (select c.vehicle_number from public.svc_claim_fastag(100) c where c.trip_id = t) = 'TN38AB7001', 'claimed';
  assert not exists (select 1 from public.svc_claim_fastag(100) c where c.trip_id = t), 'not again inside the interval';

  -- 5. Who sees what.
  perform pg_temp.as_user('000007ab-0000-4000-a000-000000000001');
  v := public.portal_trip(r);
  assert jsonb_array_length(v -> 'trip' -> 'crossings') = 2 and v -> 'trip' -> 'crossings' -> 0 ->> 'plaza' = 'Plaza B'
    and v::text !~ 'crossing_id', 'own crossings, newest first: ' || (v -> 'trip')::text;
  assert pg_temp.err('select public.svc_claim_fastag(1)') like '%permission denied%', 'users cannot claim';
  assert pg_temp.err(format('select public.svc_record_crossings(%L, ''[]'')', t)) like '%permission denied%', 'users cannot record';
  perform pg_temp.as_user('000007ab-0000-4000-a000-000000000002');
  assert pg_temp.err(format('select public.portal_trip(%L)', r)) is not null, 'another company is refused';
  perform pg_temp.as_user(null);
end $$;
select 'all fastag tests passed' as result;
rollback;
