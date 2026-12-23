-- FR8 alignment, group 1 (20270104090000): the truck list, cancellation and
-- halting by distance and day, no wallet top-up, no customer credit, one login
-- with both roles, and the referral code. One transaction, rolled back, in its
-- own sandbox account (sign-ups use the default account).

begin;
select set_config('app.reason', 'fr8 alignment test', true);

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('000009aa-0000-4000-a000-000000000001', 'align-sandbox', 'Alignment sandbox', true);
insert into public.settings (client_account_id, key, value) values
  ('000009aa-0000-4000-a000-000000000001', 'trip_charges', '{"sample": true, "unknown_km": 25, "classes": [
    {"key": "light", "max_tonnes": 9, "cancel_per_km_paise": 1800, "halting_per_day_paise": [80000, 100000, 120000]},
    {"key": "heavy", "max_tonnes": null, "cancel_per_km_paise": 2700, "halting_per_day_paise": [140000, 170000, 200000]}]}'),
  ('000009aa-0000-4000-a000-000000000001', 'portal_payments',
    '{"provider": "test", "advance_pct": 90, "refund_days": 7, "order_minutes": 30, "sample": true}');
insert into public.shippers (id, client_account_id, name) values
  ('000009ad-0000-4000-a000-000000000001', '000009aa-0000-4000-a000-000000000001', 'Both Sides Traders'),
  ('000009ad-0000-4000-a000-000000000002', '000009aa-0000-4000-a000-000000000001', 'Other Traders');

create temporary table fa_users (k text, user_id uuid, phone text, roles text[]) on commit drop;
insert into fa_users values
  ('both', '000009ab-0000-4000-a000-000000000001', '+919800000091', array['shipper', 'transporter']),
  ('new',  '000009ab-0000-4000-a000-000000000002', '+919800000092', array['shipper', 'transporter']);
grant select on fa_users to authenticated;
insert into auth.users (id, phone, aud, role, instance_id)
select user_id, phone, 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000' from fa_users;
insert into public.mobile_profiles (user_id, phone_e164, full_name, roles, signup_source, status)
select user_id, phone, 'Person ' || k, roles, 'app', 'active' from fa_users;
insert into public.portal_memberships (client_account_id, user_id, shipper_id, role) values
  ('000009aa-0000-4000-a000-000000000001', '000009ab-0000-4000-a000-000000000001',
   '000009ad-0000-4000-a000-000000000001', 'owner');

-- A verified truck owner run by the same person.
insert into public.transporters (id, client_account_id, name, home_city, preferred_truck_types, status) values
  ('000009af-0000-4000-a000-000000000001', '000009aa-0000-4000-a000-000000000001', 'Both Sides Transport', 'Coimbatore',
   array['mcv-20ft'], 'documents_pending');
select set_config('app.transporter_status', 'on', true);
update public.transporters set status = 'active' where id = '000009af-0000-4000-a000-000000000001';
select set_config('app.transporter_status', 'off', true);
insert into public.transporter_portal_access (client_account_id, transporter_id, phone_e164, user_id, claimed_at) values
  ('000009aa-0000-4000-a000-000000000001', '000009af-0000-4000-a000-000000000001', '+919800000091',
   '000009ab-0000-4000-a000-000000000001', now());
insert into public.trucks (id, client_account_id, transporter_id, vehicle_number, truck_type_slug, status,
  rc_expiry, insurance_expiry, permit_expiry, fitness_expiry) values
  ('000009b0-0000-4000-a000-000000000001', '000009aa-0000-4000-a000-000000000001', '000009af-0000-4000-a000-000000000001',
   'TN38AL9001', 'mcv-20ft', 'available', current_date + 300, current_date + 300, current_date + 300, current_date + 300);
insert into public.drivers (id, client_account_id, transporter_id, name, phone_e164, licence_expiry, status) values
  ('000009b1-0000-4000-a000-000000000001', '000009aa-0000-4000-a000-000000000001', '000009af-0000-4000-a000-000000000001',
   'Align Driver', '+919800000093', current_date + 300, 'active');

create function pg_temp.fa_as(p_k text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', (select user_id from fa_users where k = p_k),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.fa_owner() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end $$;
create function pg_temp.fa_hint(p_sql text) returns text language plpgsql as $$
declare h text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics h = pg_exception_hint;
  return coalesce(nullif(h, ''), sqlerrm);
end $$;
grant execute on function pg_temp.fa_hint(text) to authenticated;
create function pg_temp.fa_booking(p_shipper text, p_status text, p_truck text default 'mcv-20ft', p_fare bigint default 2000000)
returns uuid language plpgsql as $$
declare b uuid;
begin
  perform set_config('app.booking_transition', 'on', true);
  insert into public.bookings (client_account_id, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise, status)
  values ('000009aa-0000-4000-a000-000000000001', ('000009ad-0000-4000-a000-00000000000' || p_shipper)::uuid, p_truck,
    now() + interval '1 day', p_fare, p_status) returning id into b;
  perform set_config('app.booking_transition', 'off', true);
  insert into public.booking_stops (client_account_id, booking_id, seq, kind, address, city, lat, lng) values
    ('000009aa-0000-4000-a000-000000000001', b, 1, 'pickup', 'Mill Road', 'Coimbatore', 11, 77),
    ('000009aa-0000-4000-a000-000000000001', b, 2, 'drop', 'Port Gate', 'Chennai', 13, 80);
  return b;
end $$;
create function pg_temp.fa_trip(p_b uuid) returns uuid language sql as $$
  insert into public.trips (client_account_id, booking_id, truck_id, driver_id) values
    ('000009aa-0000-4000-a000-000000000001', p_b, '000009b0-0000-4000-a000-000000000001', '000009b1-0000-4000-a000-000000000001')
  returning id
$$;
/** The cancellation charge now. */
create function pg_temp.fa_quote(p_b uuid) returns jsonb language sql as $$
  select app.cancellation_charge(b) from public.bookings b where b.id = p_b
$$;

-- 1. Trucks.
do $$
declare v text[];
begin
  select array_agg(slug order by slug) into v from public.truck_types where active;
  assert v = array['container-32ft', 'container-32ft-sxl', 'mcv-20ft', 'open-10-tyre', 'open-12-tyre', 'open-14-tyre',
    'open-16-tyre', 'open-19ft', 'trailer-40ft', 'truck-22ft', 'truck-24ft'], 'FR8''s truck list, got ' || v::text;
  assert not exists (select 1 from public.truck_types t where t.active and not exists
    (select 1 from public.rate_cards r where r.truck_type_slug = t.slug and r.active)), 'every truck has a rate card';
  assert exists (select 1 from public.truck_types where slug = 'lcv-14ft' and not active), 'old types are kept, hidden';
  assert app.clean_truck_types(array['lcv-14ft', 'mcv-20ft']) = array['mcv-20ft'], 'hidden types drop out';
  assert pg_temp.fa_hint('select app.clean_truck_types(array[''lcv-14ft''])') = 'invalid_truck_types', 'only hidden types';
  assert pg_temp.fa_hint('select app.clean_truck_types(array[''no-such'', ''mcv-20ft''])') = 'invalid_truck_types', 'unknown type';
end $$;

-- 2. Cancellation and halting.
do $$
declare
  b uuid;
  h uuid;
  tr uuid;
  v jsonb;
begin
  foreach b in array array[pg_temp.fa_booking('2', 'requested'), pg_temp.fa_booking('2', 'confirmed'),
      pg_temp.fa_booking('2', 'offered'), pg_temp.fa_booking('2', 'accepted')] loop
    v := pg_temp.fa_quote(b);
    assert (v ->> 'allowed')::boolean and (v ->> 'charge_paise')::bigint = 0, 'free before a truck sets out: ' || v::text;
  end loop;
  assert not (pg_temp.fa_quote(pg_temp.fa_booking('2', 'loaded')) ->> 'allowed')::boolean, 'not online once loaded';

  b := pg_temp.fa_booking('2', 'accepted');
  tr := pg_temp.fa_trip(b);
  v := pg_temp.fa_quote(b);
  assert (v ->> 'charge_paise')::bigint = 90000 and v ->> 'label' like '%could not track%' and (v ->> 'sample')::boolean,
    'no location: 25 km both ways at Rs 18, got ' || v::text;
  -- One degree of latitude is about 111 km.
  perform app.ingest_trip_ping(tr, 10, 77, 'gps', now() - interval '3 hours');
  perform app.ingest_trip_ping(tr, 11, 77, 'gps', now() - interval '1 hour');
  v := pg_temp.fa_quote(b);
  assert (v ->> 'charge_paise')::bigint = 2 * 111 * 1800 and v ->> 'label' like '%about 111 km%', 'tracked km, got ' || v::text;
  -- At pickup for 3 free hours + 3.5 days: four started days, 800 + 1,000 + 1,200 + 1,200.
  update public.trips set reached_pickup_at = now() - interval '87 hours' where id = tr;
  assert (app.halting_charge((select x from public.bookings x where x.id = b), (select t from public.trips t where t.id = tr))
    ->> 'charge_paise')::bigint = 420000, 'halting rises by day, the last figure repeats';
  assert (pg_temp.fa_quote(b) ->> 'charge_paise')::bigint = 399600 + 420000, 'distance plus halting';
  update public.bookings set shipper_fare_paise = 500000 where id = b;
  assert (pg_temp.fa_quote(b) ->> 'charge_paise')::bigint = 500000, 'never more than the fare';

  h := pg_temp.fa_booking('2', 'accepted', 'open-16-tyre', 9000000);
  perform pg_temp.fa_trip(h);
  assert (pg_temp.fa_quote(h) ->> 'charge_paise')::bigint = 2 * 25 * 2700, 'a heavier truck costs more per km';
end $$;

-- 3 to 5. Wallet, credit, two roles.
do $$
declare
  own uuid := pg_temp.fa_booking('1', 'confirmed');
  other uuid := pg_temp.fa_booking('2', 'confirmed');
  invited uuid := pg_temp.fa_booking('1', 'offered');
  r_own text;
  r_other text;
  v jsonb;
begin
  select ref into r_own from public.bookings where id = own;
  select ref into r_other from public.bookings where id = other;
  insert into public.booking_offers (client_account_id, booking_id, transporter_id, offered_rate_paise, channel, expires_at)
  values ('000009aa-0000-4000-a000-000000000001', invited, '000009af-0000-4000-a000-000000000001', 1700000, 'whatsapp',
    now() + interval '1 hour');
  assert not app.customer_credit('000009aa-0000-4000-a000-000000000001'), 'no credit unless switched on';

  perform pg_temp.fa_as('both');
  assert pg_temp.fa_hint('select public.portal_create_payment_order(''{"purpose": "wallet", "amount_paise": 50000}'')')
    = 'bad_purpose', 'money cannot be added to the wallet';
  v := public.portal_me();
  assert v -> 'company' ->> 'name' = 'Both Sides Traders' and v -> 'owner' ->> 'name' = 'Both Sides Transport'
    and not (v ->> 'has_invite')::boolean, 'both businesses: ' || v::text;
  assert (select count(*) from jsonb_array_elements(public.portal_bookings())) >= 1, 'books as the company';

  -- As a truck owner: the other company's load only, never their own.
  v := public.portal_owner_loads();
  assert exists (select 1 from jsonb_array_elements(v -> 'loads') e where e ->> 'ref' = r_other), 'other loads show: ' || v::text;
  assert not exists (select 1 from jsonb_array_elements((v -> 'loads') || (v -> 'invitations')) e
    where e ->> 'ref' in (r_own, (select ref from public.bookings where id = invited)))
    and jsonb_array_length(v -> 'invitations') = 0, 'own loads never show: ' || v::text;
  assert pg_temp.fa_hint(format('select public.portal_owner_accept(%L, 1)', r_own)) = 'not_found', 'nor can they be taken';

  -- 6. A customer adds their own trucks: allowed, code trimmed, hidden types refused.
  perform pg_temp.fa_as('new');
  perform public.portal_register_shipper('New Traders', 'Erode');
  v := public.portal_register_transporter('{"name": "New Transport", "owner_name": "New Person", "pan": "AAAPN1009Q",
    "city": "Erode", "truck_types": ["truck-22ft"], "referral_code": "  RAVI10 "}');
  assert v -> 'company' ->> 'name' = 'New Traders' and v -> 'owner' ->> 'name' = 'New Transport', 'second role added: ' || v::text;
  assert pg_temp.fa_hint('select public.portal_owner_add_truck(''{"vehicle_number": "TN33CD2099", "truck_type": "lcv-14ft"}'')')
    <> 'ok', 'a type no longer offered cannot be added';
  perform pg_temp.fa_owner();
  assert (select referral_code from public.transporters where name = 'New Transport'
    and client_account_id = app.default_client_account_id()) = 'RAVI10', 'referral code saved';
  raise notice 'all fr8 alignment tests passed';
end $$;

rollback;
