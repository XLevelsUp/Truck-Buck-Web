-- FR8 parity phase 7 tests: e-way bills made through a provider. Proves: only
-- staff with trips.edit can ask, only the service role can record an answer,
-- bad details are refused, one request at a time, a sample bill is marked for
-- the customer and on the LR, vehicle change and cancel rules, and one expiry
-- warning per date. One transaction, rolled back. Needs mobile_profiles.
begin;
select set_config('app.reason', 'eway test', true);
insert into public.client_accounts (id, slug, name, is_sandbox)
values ('000008aa-0000-4000-a000-000000000001', 'eway-sandbox', 'E-way sandbox', true);
insert into public.shippers (id, client_account_id, name, gstin)
values ('000008ad-0000-4000-a000-000000000001', '000008aa-0000-4000-a000-000000000001', 'Eway Co', '27AAPFU0939F1ZV');
insert into auth.users (id, email, phone, aud, role, instance_id) values
  ('000008ab-0000-4000-a000-000000000001', null, '+919800000091', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'),
  ('000008ab-0000-4000-a000-000000000002', 'eway-trip@eway.test', null, 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000');
insert into public.mobile_profiles (user_id, phone_e164, full_name, roles, signup_source, status)
values ('000008ab-0000-4000-a000-000000000001', '+919800000091', 'Eway One', array['shipper'], 'app', 'active');
insert into public.portal_memberships (client_account_id, user_id, shipper_id, role)
values ('000008aa-0000-4000-a000-000000000001', '000008ab-0000-4000-a000-000000000001', '000008ad-0000-4000-a000-000000000001', 'owner');
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
values ('000008ac-0000-4000-a000-000000000002', '000008aa-0000-4000-a000-000000000001', '000008ab-0000-4000-a000-000000000002',
  'eway-trip@eway.test', 'Eway Agent', (select id from public.roles
    where client_account_id = '000008aa-0000-4000-a000-000000000001' and key = 'trip_agent'));
insert into public.transporters (id, client_account_id, name, status)
values ('000008af-0000-4000-a000-000000000001', '000008aa-0000-4000-a000-000000000001', 'Eway Carriers', 'documents_pending');
select set_config('app.transporter_status', 'on', true);
update public.transporters set status = 'active' where id = '000008af-0000-4000-a000-000000000001';
select set_config('app.transporter_status', 'off', true);
insert into public.trucks (id, client_account_id, transporter_id, vehicle_number, truck_type_slug,
  rc_expiry, insurance_expiry, permit_expiry, fitness_expiry)
select ('000008b0-0000-4000-a000-00000000000' || n)::uuid, '000008aa-0000-4000-a000-000000000001',
  '000008af-0000-4000-a000-000000000001', 'TN38AB800' || n, 'lcv-14ft',
  current_date + 300, current_date + 300, current_date + 300, current_date + 300 from generate_series(1, 2) n;
insert into public.drivers (id, client_account_id, transporter_id, name, phone_e164)
values ('000008b1-0000-4000-a000-000000000001', '000008aa-0000-4000-a000-000000000001', '000008af-0000-4000-a000-000000000001', 'Eway Driver', '+919800000093');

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
  a constant uuid := '000008aa-0000-4000-a000-000000000001';
  agent constant text := '000008ab-0000-4000-a000-000000000002';
  customer constant text := '000008ab-0000-4000-a000-000000000001';
  good jsonb := jsonb_build_object('doc_number', 'inv/22', 'doc_date', (now() at time zone 'Asia/Kolkata')::date - 1,
    'from_gstin', '27aapfu0939f1zv', 'to_gstin', 'URP', 'from_pincode', '641001', 'to_pincode', '636001',
    'goods', 'Cotton bales', 'hsn', '5201', 'value_paise', '25000000', 'distance_km', '160');
  bad record;
  b uuid;
  r text;
  v jsonb;
  m text;
begin
  perform set_config('app.booking_transition', 'on', true);
  insert into public.bookings (client_account_id, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise,
    status, material, transporter_id, truck_id, driver_id)
  values (a, '000008ad-0000-4000-a000-000000000001', 'lcv-14ft', now(), 1000000, 'assigned', 'Cotton bales',
    '000008af-0000-4000-a000-000000000001', '000008b0-0000-4000-a000-000000000001', '000008b1-0000-4000-a000-000000000001')
  returning id, ref into b, r;
  insert into public.booking_stops (client_account_id, booking_id, seq, kind, address, city) values
    (a, b, 1, 'pickup', '12 Mill Road, Coimbatore 641001', 'Coimbatore'), (a, b, 2, 'drop', '4 Depot Street', 'Salem');
  insert into public.trips (client_account_id, booking_id, truck_id, driver_id, owner_id)
  values (a, b, '000008b0-0000-4000-a000-000000000001', '000008b1-0000-4000-a000-000000000001', '000008ac-0000-4000-a000-000000000002');

  -- 1. Customers cannot ask; nobody signed in can record or write requests.
  perform pg_temp.as_user(customer);
  assert pg_temp.err(format('select public.ops_eway_draft(%L)', b)) = 'Booking not found', 'customer reads the draft';
  assert pg_temp.err(format('select public.ops_begin_eway(%L, ''create'', %L)', b, good)) = 'Booking not found', 'customer asks';
  assert not exists (select 1 from public.eway_requests), 'customer sees requests';
  perform pg_temp.as_user(agent);
  assert pg_temp.err('select public.svc_finish_eway(gen_random_uuid(), ''mock'')') like '%permission denied%', 'staff record an answer';
  assert pg_temp.err(format('insert into public.eway_requests (client_account_id, booking_id, action) values (%L, %L, ''create'')', a, b))
    like '%permission denied%', 'staff write a request';
  assert pg_temp.err(format('update public.bookings set eway_bill_provider = null where id = %L', b)) like '%permission denied%',
    'staff clear the sample mark';

  -- 2. The draft knows what it can, and says what is missing.
  v := public.ops_eway_draft(b);
  assert (v ->> 'can_create')::boolean and not (v ->> 'can_cancel')::boolean, 'create only: ' || v;
  assert v -> 'draft' ->> 'from_gstin' = '27AAPFU0939F1ZV' and v -> 'draft' ->> 'from_pincode' = '641001'
    and v -> 'draft' ->> 'to_pincode' is null and v -> 'draft' ->> 'vehicle_number' = 'TN38AB8001', 'draft: ' || v;

  -- 3. Bad details are refused, one field at a time.
  for bad in select * from (values ('doc_number', ''), ('doc_date', '2999-01-01'), ('from_gstin', '27AAPFU0939F1ZX'), ('from_gstin', 'URP'),
      ('to_pincode', '0123'), ('goods', 'x'), ('hsn', '123'), ('value_paise', '0'), ('distance_km', '9999')) x (k, val) loop
    m := pg_temp.err(format('select public.ops_begin_eway(%L, ''create'', %L)', b, good || jsonb_build_object(bad.k, bad.val)));
    assert m is not null and m not like '%violates%', bad.k || ' accepted';
  end loop;

  -- 4. A failure leaves no bill; then one request at a time.
  v := public.ops_begin_eway(b, 'create', good);
  assert v -> 'details' ->> 'doc_number' = 'INV/22' and v -> 'details' ->> 'vehicle_number' = 'TN38AB8001', 'normalised';
  assert pg_temp.err(format('select public.ops_begin_eway(%L, ''create'', %L)', b, good)) like '%already running%', 'two at once';
  perform pg_temp.as_user(null);
  assert public.svc_finish_eway((v ->> 'id')::uuid, 'mock', 'Provider down'), 'failure saved';
  assert not public.svc_finish_eway((v ->> 'id')::uuid, 'mock', null, '999900000001', current_date + 1), 'late answer ignored';
  assert (select eway_bill_number from public.bookings where id = b) is null, 'no bill after a failure';
  -- Every row here has the transaction's start time, so put earlier requests in the past.
  update public.eway_requests set created_at = now() - interval '1 minute' where id = (v ->> 'id')::uuid;
  perform pg_temp.as_user(agent);
  assert public.ops_eway_draft(b) ->> 'last_error' = 'Provider down', 'error shown';
  v := public.ops_begin_eway(b, 'create', good);
  perform pg_temp.as_user(null);
  assert pg_temp.err(format('select public.svc_finish_eway(%L, ''mock'', null, ''12'', current_date)', v ->> 'id')) is not null,
    'a bad number from the provider is refused';
  assert public.svc_finish_eway((v ->> 'id')::uuid, 'mock', null, '999900000001', current_date + 1), 'bill saved';
  update public.eway_requests set created_at = now() - interval '30 seconds' where id = (v ->> 'id')::uuid;

  -- 5. The sample mark: customer page, LR, and after an edit of the date.
  assert (app.issue_lr(b)).details ->> 'eway_bill_number' = '999900000001 (SAMPLE, NOT VALID)', 'LR marked';
  perform pg_temp.as_user(customer);
  assert (public.portal_trip(r) -> 'eway_bill' ->> 'sample')::boolean, 'customer sees the mark';
  perform pg_temp.as_user(agent);
  perform public.ops_save_eway_bill(b, '9999 0000 0001', current_date + 1);
  assert (public.ops_eway_draft(b) ->> 'sample')::boolean, 'mark kept after editing the date';
  perform pg_temp.as_user(null);
  assert (select details ->> 'eway_bill_number' from public.lorry_receipts where booking_id = b) like '%NOT VALID%', 'LR still marked';

  -- 6. Another truck: only then can the vehicle be changed.
  perform pg_temp.as_user(agent);
  assert not (public.ops_eway_draft(b) ->> 'can_change_vehicle')::boolean, 'same truck';
  perform pg_temp.as_user(null);
  perform set_config('app.booking_transition', 'on', true);
  update public.bookings set truck_id = '000008b0-0000-4000-a000-000000000002' where id = b;
  perform pg_temp.as_user(agent);
  v := public.ops_begin_eway(b, 'vehicle');
  assert v -> 'details' ->> 'vehicle_number' = 'TN38AB8002', 'new truck sent';
  perform pg_temp.as_user(null);
  perform public.svc_finish_eway((v ->> 'id')::uuid, 'mock');
  assert (select eway_bill_number from public.bookings where id = b) = '999900000001', 'number kept';

  -- 7. One warning per expiry date, only on the road.
  perform app.run_eway_expiry();
  assert not exists (select 1 from public.notifications where client_account_id = a and title like 'E-way bill%'), 'not loaded yet';
  update public.bookings set status = 'loaded' where id = b;
  perform app.run_eway_expiry();
  perform app.run_eway_expiry();
  assert (select count(*) from public.notifications where client_account_id = a and title = 'E-way bill expires soon: ' || r) = 1, 'one warning';

  -- 8. Cancel: with a reason, not on the road.
  perform pg_temp.as_user(agent);
  assert pg_temp.err(format('select public.ops_begin_eway(%L, ''cancel'')', b)) like '%reason%', 'reason needed';
  perform pg_temp.as_user(null);
  update public.bookings set status = 'in_transit' where id = b;
  perform pg_temp.as_user(agent);
  assert pg_temp.err(format('select public.ops_begin_eway(%L, ''cancel'', ''{"reason": "Wrong value"}'')', b)) like '%before the trip starts%', 'on the road';
  perform pg_temp.as_user(null);
  update public.bookings set status = 'loaded' where id = b;
  perform pg_temp.as_user(agent);
  v := public.ops_begin_eway(b, 'cancel', '{"reason": "Wrong value"}');
  perform pg_temp.as_user(null);
  perform public.svc_finish_eway((v ->> 'id')::uuid, 'mock');
  assert (select eway_bill_number is null and eway_bill_provider is null from public.bookings where id = b), 'bill gone';
  assert (select details -> 'eway_bill_number' = 'null' from public.lorry_receipts where booking_id = b), 'LR cleared';
  assert exists (select 1 from audit.log where table_name = 'eway_requests'), 'requests audited';

  -- 9. A number typed in by hand has no sample mark and cannot be cancelled here.
  perform pg_temp.as_user(agent);
  perform public.ops_save_eway_bill(b, '123456789012', current_date + 1);
  v := public.ops_eway_draft(b);
  assert not (v ->> 'sample')::boolean and not (v ->> 'can_cancel')::boolean, 'manual bill: ' || v;
  perform pg_temp.as_user(null);
end $$;
select 'all e-way bill tests passed' as result;
rollback;
