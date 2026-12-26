-- FR8 parity phase 1 tests: trip import and its permission, market rate
-- summary, minimum trips, past-trip privacy, sample isolation, booking sync,
-- console pricing inputs. One transaction, rolled back.

begin;

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('0000005a-0000-4000-a000-000000000001', 'lanes-real', 'Lanes Real', false),
  ('0000005a-0000-4000-a000-000000000002', 'lanes-box', 'Lanes Sandbox', true);
insert into public.service_areas (slug, name, state, lat, lng, radius_km, active, is_sample) values
  ('lanetest-a', 'Lanetest A', 'Tamil Nadu', 11, 77, 20, true, false),
  ('lanetest-b', 'Lanetest B', 'Tamil Nadu', 12, 78, 20, true, false);

create temporary table lane_users (user_id uuid, staff_id uuid, account uuid, role_key text) on commit drop;
insert into lane_users values
  ('0000005b-0000-4000-a000-000000000001', '0000005c-0000-4000-a000-000000000001', '0000005a-0000-4000-a000-000000000001', 'super_admin'),
  ('0000005b-0000-4000-a000-000000000002', '0000005c-0000-4000-a000-000000000002', '0000005a-0000-4000-a000-000000000001', 'shipper_agent'),
  ('0000005b-0000-4000-a000-000000000003', '0000005c-0000-4000-a000-000000000003', '0000005a-0000-4000-a000-000000000002', 'super_admin');
grant select on lane_users to authenticated;
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'lane-' || right(staff_id::text, 1) || '@lane.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from lane_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, u.account, u.user_id, 'lane-' || right(u.staff_id::text, 1) || '@lane.test', u.role_key,
  (select id from public.roles r where r.client_account_id = u.account and r.key = u.role_key)
from lane_users u;

create function pg_temp.lane_as(p_staff text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from lane_users where right(staff_id::text, 1) = p_staff),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;

-- n trips, Rs 10,000 upwards in steps of Rs 1,000, spread over p_shippers shippers.
create function pg_temp.lane_rows(p_prefix text, n integer, p_shippers integer, p_days_ago integer, p_base bigint default 1000000)
returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('ref', p_prefix || i, 'date', (now() at time zone 'Asia/Kolkata')::date - p_days_ago,
    'from', 'Lanetest A', 'to', 'lanetest-b', 'truck', 'lcv-14ft', 'fare_paise', p_base + (i - 1) * 100000,
    'shipper', 'Mill ' || (i % p_shippers), 'from_area', 'Ambattur', 'tonnes', 4))
  from generate_series(1, n) i
$$;
grant execute on function pg_temp.lane_rows(text, integer, integer, integer, bigint) to authenticated;

select private.set_site_secret('lane-test-secret-0123456789abcdef0123456789abcdef');

-- 1. Import: permission, validation, all or nothing.
do $$
declare v_detail text;
begin
  perform pg_temp.lane_as('2');
  begin
    perform public.ops_import_lane_trips('0000005a-0000-4000-a000-000000000001', pg_temp.lane_rows('x', 1, 1, 1));
    raise exception using errcode = 'TB001', message = 'an agent cannot import trips';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.lane_trips (client_account_id, source, external_ref, from_slug, to_slug, truck_type_slug, fare_paise, trip_date)
    values ('0000005a-0000-4000-a000-000000000001', 'import', 'y', 'lanetest-a', 'lanetest-b', 'lcv-14ft', 1000000, current_date);
    raise exception using errcode = 'TB001', message = 'nobody inserts trips directly';
  exception when insufficient_privilege then null;
  end;

  perform pg_temp.lane_as('1');
  begin
    perform public.ops_import_lane_trips('0000005a-0000-4000-a000-000000000002', pg_temp.lane_rows('x', 1, 1, 1));
    raise exception using errcode = 'TB001', message = 'no import into another account';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.ops_import_lane_trips('0000005a-0000-4000-a000-000000000001',
      pg_temp.lane_rows('ok', 1, 1, 1)
      || '[{"ref":"b1","date":"2026-01-01","from":"Atlantis","to":"Lanetest B","truck":"lcv-14ft","fare_paise":1000000},
           {"ref":"b2","date":"not a date","from":"Lanetest A","to":"Lanetest B","truck":"lcv-14ft","fare_paise":1000000},
           {"ref":"b3","date":"2026-01-01","from":"Lanetest A","to":"Lanetest B","truck":"lcv-14ft","fare_paise":10000},
           {"ref":"b4","date":"2026-01-01","from":"Lanetest A","to":"Lanetest B","truck":"lcv-14ft","fare_paise":1000000,"from_area":"12, Mill Road"}]'::jsonb);
    raise exception using errcode = 'TB001', message = 'bad rows must stop the import';
  exception when invalid_parameter_value then
    get stacked diagnostics v_detail = pg_exception_detail;
    assert jsonb_array_length(v_detail::jsonb) = 4, 'every bad row is listed: ' || v_detail;
    assert v_detail::jsonb -> 0 ->> 'row' = '2', 'rows are numbered';
  end;
  assert (select count(*) from public.lane_trips where from_slug = 'lanetest-a') = 0, 'nothing saved from a failed import';
end $$;
reset role;

-- 2. Below the minimum trip count there is no market rate.
select pg_temp.lane_as('1');
select public.ops_import_lane_trips('0000005a-0000-4000-a000-000000000001', pg_temp.lane_rows('a', 4, 2, 5));
reset role;
do $$
begin
  assert public.site_lane_rates('lane-test-secret-0123456789abcdef0123456789abcdef', 'lanetest-a', 'lanetest-b', true) = '{}'::jsonb,
    'four trips are not a market rate';
  -- Two shippers: trips stay hidden.
  assert (public.site_lane_trips('lane-test-secret-0123456789abcdef0123456789abcdef', 'lanetest-a', 'lanetest-b', 'lcv-14ft', true) ->> 'hidden')::boolean,
    'trips of a two-shipper lane are hidden';
end $$;

-- 3. Five trips from three shippers: rate, trend base, trips without names.
select pg_temp.lane_as('1');
select public.ops_import_lane_trips('0000005a-0000-4000-a000-000000000001', pg_temp.lane_rows('a', 5, 3, 5));
select public.ops_import_lane_trips('0000005a-0000-4000-a000-000000000001', pg_temp.lane_rows('p', 5, 3, 100, 800000));
reset role;
do $$
declare
  v_secret text := 'lane-test-secret-0123456789abcdef0123456789abcdef';
  v_rate jsonb := public.site_lane_rates(v_secret, 'lanetest-a', 'lanetest-b', false) -> 'lcv-14ft';
  v_trips jsonb := public.site_lane_trips(v_secret, 'lanetest-a', 'lanetest-b', 'lcv-14ft', false, 3, 0);
begin
  assert (select count(*) from public.lane_trips where external_ref like 'a%' and from_slug = 'lanetest-a') = 5, 're-import updates, never duplicates';
  assert (v_rate ->> 'trip_count')::int = 5 and (v_rate ->> 'typical_paise')::bigint = 1200000, 'typical is the median: ' || v_rate;
  assert (v_rate ->> 'low_paise')::bigint = 1040000 and (v_rate ->> 'high_paise')::bigint = 1360000, 'range is the 10th to 90th percentile';
  assert (v_rate ->> 'previous_typical_paise')::bigint = 1000000, 'previous period';
  assert not (v_rate ->> 'is_sample')::boolean, 'real trips are not sample';
  assert (v_trips ->> 'total')::int = 10 and jsonb_array_length(v_trips -> 'trips') = 3, 'trips are paged';
  assert v_trips::text !~* 'mill|shipper', 'no shipper reaches the website';
  assert jsonb_array_length(v_trips -> 'months') >= 1, 'monthly points';
  assert public.site_lane_rates(v_secret, 'lanetest-b', 'lanetest-a', false) = '{}'::jsonb, 'the return lane is its own lane';
  begin
    perform public.site_lane_rates('wrong', 'lanetest-a', 'lanetest-b', false);
    raise exception using errcode = 'TB001', message = 'the site secret is required';
  exception when insufficient_privilege then null;
  end;
end $$;

-- 4. Sandbox trips are sample data: apart from real ones, off unless allowed.
select pg_temp.lane_as('3');
select public.ops_import_lane_trips('0000005a-0000-4000-a000-000000000002', pg_temp.lane_rows('s', 6, 3, 5, 5000000));
select public.ops_import_lane_trips('0000005a-0000-4000-a000-000000000002',
  (select jsonb_agg(r || '{"truck":"mcv-20ft"}') from jsonb_array_elements(pg_temp.lane_rows('t', 6, 3, 5, 5000000)) r));
do $$
begin
  assert (select count(*) from public.lane_trips where client_account_id = '0000005a-0000-4000-a000-000000000001') = 0,
    'staff read their own account only';
end $$;
reset role;
do $$
declare v_secret text := 'lane-test-secret-0123456789abcdef0123456789abcdef';
begin
  assert (public.site_lane_rates(v_secret, 'lanetest-a', 'lanetest-b', true) -> 'lcv-14ft' ->> 'typical_paise')::bigint = 1200000, 'real wins over sample';
  assert public.site_lane_rates(v_secret, 'lanetest-a', 'lanetest-b', false) -> 'mcv-20ft' is null, 'sample is off in production';
  assert (public.site_lane_rates(v_secret, 'lanetest-a', 'lanetest-b', true) -> 'mcv-20ft' ->> 'is_sample')::boolean, 'sample is flagged';
end $$;

-- 5. Nobody reads the tables around the functions.
do $$
begin
  execute 'set local role anon';
  begin
    perform 1 from public.lane_trips;
    raise exception using errcode = 'TB001', message = 'anon cannot read trips';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.lane_rates;
    raise exception using errcode = 'TB001', message = 'anon cannot read rates directly';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- 6. The console gets the same numbers, and never prices a real account from sample trips.
select pg_temp.lane_as('2');
do $$
declare
  v jsonb := public.ops_quote_inputs('0000005a-0000-4000-a000-000000000001', 'lcv-14ft', null, 'Lanetest A', 'lanetest b');
begin
  assert (v #>> '{lane,stats,typical_paise}')::bigint = 1200000, 'console and website share one figure';
  assert v #>> '{lane,from,slug}' = 'lanetest-a', 'cities matched';
  v := public.ops_quote_inputs('0000005a-0000-4000-a000-000000000001', 'mcv-20ft', null, 'Lanetest A', 'Lanetest B');
  assert v #> '{lane,stats}' = 'null'::jsonb, 'sample trips do not price a real account';
  v := public.ops_quote_inputs('0000005a-0000-4000-a000-000000000001', 'lcv-14ft', null, 'Lanetest A', 'Atlantis');
  assert v -> 'lane' = 'null'::jsonb, 'unserved city: no lane';
end $$;
reset role;

-- 7. Completed bookings join the history; contract fares and open ones do not.
-- Skip the status walk: only the end state matters here.
alter table public.bookings disable trigger user;
insert into public.shippers (id, client_account_id, name) values
  ('0000005d-0000-4000-a000-000000000001', '0000005a-0000-4000-a000-000000000001', 'MILL-1');
insert into public.bookings (id, client_account_id, ref, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise, status) values
  ('0000005e-0000-4000-a000-000000000001', '0000005a-0000-4000-a000-000000000001', 'LANE-1', '0000005d-0000-4000-a000-000000000001', 'lcv-14ft', now() - interval '2 days', 1500000, 'closed'),
  ('0000005e-0000-4000-a000-000000000002', '0000005a-0000-4000-a000-000000000001', 'LANE-2', '0000005d-0000-4000-a000-000000000001', 'lcv-14ft', now() - interval '2 days', 1500000, 'confirmed');
insert into public.booking_stops (client_account_id, booking_id, seq, kind, address, city)
select '0000005a-0000-4000-a000-000000000001', b, s, k, 'Gate 2', c
from unnest(array['0000005e-0000-4000-a000-000000000001', '0000005e-0000-4000-a000-000000000002']::uuid[]) b,
  (values (1, 'pickup', 'Lanetest A'), (2, 'drop', 'Lanetest B')) x (s, k, c);
alter table public.bookings enable trigger user;
select app.refresh_lane_rates();
do $$
begin
  assert (select array_agg(booking_id) from public.lane_trips where source = 'booking' and from_slug = 'lanetest-a')
    = array['0000005e-0000-4000-a000-000000000001'::uuid], 'only the completed booking is copied';
  assert (select shipper_key from public.lane_trips where source = 'booking' and from_slug = 'lanetest-a')
    = (select shipper_key from public.lane_trips where external_ref = 'a1' and from_slug = 'lanetest-a'),
    'an imported shipper and a console shipper count once';
  assert (select trip_count from public.lane_rates where from_slug = 'lanetest-a' and truck_type_slug = 'lcv-14ft' and not is_sample) = 6,
    'the summary includes it';
end $$;

rollback;
