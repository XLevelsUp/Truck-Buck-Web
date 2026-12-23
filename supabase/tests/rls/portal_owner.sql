-- FR8 parity phase 6 tests: the truck owner portal. Proves: a truck owner signs
-- up (or joins a staff grant) and reaches only their own transporter; staff and
-- shippers cannot act as owners; papers go to the verification desk and
-- "send for review" needs the minimum; loads are visible before KYC but only a
-- verified owner can accept; the second acceptance of a load is refused; the
-- owner picks truck and driver, uploads the signed LR and POD, and sees the
-- payment with its UTR. One transaction, rolled back, in its own sandbox
-- account (registration itself uses the default account). Needs the mobile
-- project's mobile_profiles.

begin;
select set_config('app.reason', 'portal owner test', true);

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('000006aa-0000-4000-a000-000000000001', 'owner-sandbox', 'Owner sandbox', true);
insert into public.shippers (id, client_account_id, name) values
  ('000006ad-0000-4000-a000-000000000001', '000006aa-0000-4000-a000-000000000001', 'Load Giver Co');

-- Logins: k, user, phone, role.
create temporary table po_users (k text, user_id uuid, phone text, role text) on commit drop;
insert into po_users values
  ('new1',    '000006ab-0000-4000-a000-000000000001', '+919800000061', 'transporter'),
  ('own1',    '000006ab-0000-4000-a000-000000000002', '+919800000062', 'transporter'),
  ('own2',    '000006ab-0000-4000-a000-000000000003', '+919800000063', 'transporter'),
  ('own3',    '000006ab-0000-4000-a000-000000000004', '+919800000064', 'transporter'),
  ('grantee', '000006ab-0000-4000-a000-000000000005', '+919800000065', 'transporter'),
  ('ship1',   '000006ab-0000-4000-a000-000000000006', '+919800000066', 'shipper'),
  ('known',   '000006ab-0000-4000-a000-000000000007', '+919800000067', 'transporter');
grant select on po_users to authenticated;
insert into auth.users (id, phone, aud, role, instance_id)
select user_id, phone, 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000' from po_users;
insert into public.mobile_profiles (user_id, phone_e164, full_name, roles, signup_source, status)
select user_id, phone, initcap(k), array[role], 'app', 'active' from po_users;
insert into public.portal_memberships (client_account_id, user_id, shipper_id, role)
values ('000006aa-0000-4000-a000-000000000001', '000006ab-0000-4000-a000-000000000006',
  '000006ad-0000-4000-a000-000000000001', 'owner');

-- Staff: 1 super_admin, 2 finance.
create temporary table po_staff (n text, user_id uuid, staff_id uuid, role_key text) on commit drop;
insert into po_staff values
  ('1', '000006ac-0000-4000-a000-000000000001', '000006ae-0000-4000-a000-000000000001', 'super_admin'),
  ('2', '000006ac-0000-4000-a000-000000000002', '000006ae-0000-4000-a000-000000000002', 'finance');
grant select on po_staff to authenticated;
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'po-' || n || '@own.test', now(), 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000' from po_staff;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select s.staff_id, '000006aa-0000-4000-a000-000000000001', s.user_id, 'po-' || s.n || '@own.test', s.role_key,
  (select id from public.roles r where r.client_account_id = '000006aa-0000-4000-a000-000000000001' and r.key = s.role_key)
from po_staff s;

-- Transporters in the sandbox: T1, T2 verified (Coimbatore, lcv-14ft, a ready
-- truck and driver), T3 unverified with a truck, T4 known to the team only.
create temporary table po_t (n text, id uuid, status text, phone text, login text) on commit drop;
insert into po_t values
  ('1', '000006af-0000-4000-a000-000000000001', 'active', '+919800000062', 'own1'),
  ('2', '000006af-0000-4000-a000-000000000002', 'active', '+919800000063', 'own2'),
  ('3', '000006af-0000-4000-a000-000000000003', 'documents_pending', '+919800000064', 'own3'),
  ('4', '000006af-0000-4000-a000-000000000004', 'active', '+919800000065', null);
insert into public.transporters (id, client_account_id, name, home_city, preferred_truck_types, status)
select id, '000006aa-0000-4000-a000-000000000001', 'Owner ' || n, 'Coimbatore', array['lcv-14ft'], 'documents_pending'
from po_t;
select set_config('app.transporter_status', 'on', true);
update public.transporters t set status = x.status from po_t x where x.id = t.id;
select set_config('app.transporter_status', 'off', true);
insert into public.transporter_contacts (client_account_id, transporter_id, name, phone_e164, is_primary)
select '000006aa-0000-4000-a000-000000000001', id, 'Contact ' || n, phone, true from po_t;
insert into public.transporter_portal_access (client_account_id, transporter_id, phone_e164, user_id, claimed_at)
select '000006aa-0000-4000-a000-000000000001', t.id, t.phone, u.user_id, now()
from po_t t join po_users u on u.k = t.login;
insert into public.trucks (id, client_account_id, transporter_id, vehicle_number, truck_type_slug, status,
  rc_expiry, insurance_expiry, permit_expiry, fitness_expiry)
select ('000006b0-0000-4000-a000-00000000000' || n)::uuid, '000006aa-0000-4000-a000-000000000001', id,
  'TN38AB100' || n, 'lcv-14ft', 'available', current_date + 300, current_date + 300, current_date + 300,
  current_date + 300
from po_t where n in ('1', '2', '3');
-- A transporter the team already has in the default account (where sign-ups go).
insert into public.transporters (id, client_account_id, name, home_city, status)
values ('000006af-0000-4000-a000-000000000009', app.default_client_account_id(), 'Known Owner', 'Erode', 'documents_pending');
insert into public.transporter_contacts (client_account_id, transporter_id, name, phone_e164, is_primary)
values (app.default_client_account_id(), '000006af-0000-4000-a000-000000000009', 'Known', '+919800000067', true);
insert into public.drivers (id, client_account_id, transporter_id, name, phone_e164, licence_expiry, status)
values ('000006b1-0000-4000-a000-000000000001', '000006aa-0000-4000-a000-000000000001',
  '000006af-0000-4000-a000-000000000001', 'Driver One', '+919800000071', current_date + 300, 'active');

create function pg_temp.po_as(p_k text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', coalesce((select user_id from po_users where k = p_k), (select user_id from po_staff where n = p_k)),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.po_owner() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end $$;
create function pg_temp.po_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
/** A confirmed sandbox booking, Coimbatore -> p_to, lcv-14ft, fare Rs 10,000, pickup tomorrow. */
create function pg_temp.po_booking(p_to text, p_from text default 'Coimbatore') returns uuid language plpgsql as $$
declare
  b uuid;
begin
  perform set_config('app.booking_transition', 'on', true);
  insert into public.bookings (client_account_id, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise, status)
  values ('000006aa-0000-4000-a000-000000000001', '000006ad-0000-4000-a000-000000000001', 'lcv-14ft',
    now() + interval '1 day', 1000000, 'confirmed') returning id into b;
  perform set_config('app.booking_transition', 'off', true);
  insert into public.booking_stops (client_account_id, booking_id, seq, kind, address, city, contact_name) values
    ('000006aa-0000-4000-a000-000000000001', b, 1, 'pickup', 'Mill Road', p_from, 'Ravi'),
    ('000006aa-0000-4000-a000-000000000001', b, 2, 'drop', 'Port Gate', p_to, 'Mani');
  return b;
end $$;
create function pg_temp.po_move(p_b uuid, p_to text) returns void language plpgsql as $$
begin
  perform app.owner_move_booking(p_b, p_to, 'test progress');
end $$;
/** Puts a file into storage (as the Edge Function's signed upload would). */
create function pg_temp.po_file(p_bucket text, p_path text) returns text language plpgsql as $$
begin
  insert into storage.objects (bucket_id, name) values (p_bucket, p_path);
  return p_path;
end $$;
grant execute on function pg_temp.po_err(text) to authenticated;

do $$
declare
  a constant uuid := '000006aa-0000-4000-a000-000000000001';
  v jsonb;
  t_new uuid;
  k_new uuid;
  d_new uuid;
  p text;
  b1 uuid := pg_temp.po_booking('Chennai');
  b2 uuid := pg_temp.po_booking('Madurai');
  b3 uuid := pg_temp.po_booking('Salem');
  b4 uuid;
  r1 text;
  r2 text;
  r3 text;
  r4 text;
  lr text;
  pay uuid;
begin
  select ref into r1 from public.bookings where id = b1;
  select ref into r2 from public.bookings where id = b2;
  select ref into r3 from public.bookings where id = b3;

  -- 1. Sign-up. A new owner registers in the default account and is linked.
  perform pg_temp.po_as('new1');
  assert (public.portal_me() ->> 'next') = 'owner_signup', 'a new truck owner is asked to sign up';
  assert pg_temp.po_err('select public.portal_owner()') like '%Finish signing up%', 'no owner tools before sign-up';
  assert pg_temp.po_err('select public.portal_register_transporter(''{"name": "Sri Lakshmi Transport", "owner_name": "Lakshmi", "pan": "BAD", "city": "Erode", "truck_types": ["lcv-14ft"]}'')')
    like '%PAN is not valid%', 'PAN is checked';
  v := public.portal_register_transporter('{"name": "Sri Lakshmi Transport", "owner_name": "Lakshmi", "pan": "AAAPL1001Q", "city": "Erode", "truck_types": ["lcv-14ft"], "lanes": [{"from": "Erode", "to": "Chennai"}, {"from": "Salem"}]}');
  assert v ->> 'next' = 'owner' and v -> 'owner' ->> 'status' = 'documents_pending', 'registered, papers pending: ' || v::text;
  v := public.portal_owner();
  assert v ->> 'pan_masked' = 'AA••••001Q' and jsonb_array_length(v -> 'lanes') = 2
    and v -> 'lanes' -> 1 ->> 'to' = '*' and (v ->> 'can_send')::boolean = false
    and v -> 'missing' = '["pan", "bank", "bank_proof", "truck", "driver"]'::jsonb, 'profile and checklist: ' || v::text;
  perform pg_temp.po_owner();
  select x.transporter_id into t_new from public.transporter_portal_access x
  where x.user_id = '000006ab-0000-4000-a000-000000000001';
  assert (select status from public.transporters where id = t_new) = 'documents_pending'
    and exists (select 1 from public.transporter_contacts c where c.transporter_id = t_new and c.phone_e164 = '+919800000061'),
    'the console transporter and contact exist';

  -- A number the team already has is never linked by itself; staff grant it.
  perform pg_temp.po_as('known');
  assert pg_temp.po_err('select public.portal_register_transporter(''{"name": "Grab", "owner_name": "Grab", "pan": "AAAPG1001Q", "city": "Erode", "truck_types": ["lcv-14ft"]}'')')
    like '%already with us%', 'a known number cannot sign up by itself';
  perform pg_temp.po_as('1');
  assert pg_temp.po_err('select public.portal_owner()') like '%Staff accounts%', 'staff cannot act as an owner';
  v := public.ops_grant_owner_access('000006af-0000-4000-a000-000000000004',
    (select id from public.transporter_contacts where transporter_id = '000006af-0000-4000-a000-000000000004'));
  assert jsonb_array_length(v) = 1 and (v -> 0 ->> 'joined')::boolean = false, 'access waiting: ' || v::text;
  perform pg_temp.po_as('grantee');
  v := public.portal_me();
  assert v ->> 'next' = 'owner_signup' and v -> 'owner_grant' ->> 'name' = 'Owner 4', 'the grant is offered';
  v := public.portal_join_transporter((v -> 'owner_grant' ->> 'id')::uuid);
  assert v ->> 'next' = 'owner' and v -> 'owner' ->> 'name' = 'Owner 4', 'joined';

  -- Shippers are not owners, and owners are not shippers.
  perform pg_temp.po_as('ship1');
  assert pg_temp.po_err('select public.portal_owner_loads()') like '%Finish signing up%', 'a shipper has no load board';
  perform pg_temp.po_as('own1');
  assert pg_temp.po_err('select public.portal_bookings()') like '%Finish signing up%', 'an owner has no shipper bookings';

  -- 2. Fleet and papers for the new owner.
  perform pg_temp.po_as('new1');
  v := public.portal_owner_add_truck('{"vehicle_number": "tn 33 cd 2002", "truck_type": "lcv-14ft", "capacity_tonnes": 4}');
  assert v -> 'trucks' -> 0 ->> 'vehicle_number' = 'TN33CD2002' and (v -> 'trucks' -> 0 ->> 'ready_today')::boolean = false,
    'truck added, not ready without papers: ' || v::text;
  k_new := (v -> 'trucks' -> 0 ->> 'id')::uuid;
  assert pg_temp.po_err('select public.portal_owner_add_truck(''{"vehicle_number": "TN33CD2002", "truck_type": "lcv-14ft"}'')')
    like '%already with us%', 'a truck already with us cannot be added again';
  v := public.portal_owner_add_driver('{"name": "Murugan", "phone": "98000 00072", "licence_number": "TN3820190001234"}');
  d_new := (v -> 'drivers' -> 0 ->> 'id')::uuid;
  assert v -> 'drivers' -> 0 ->> 'phone_masked' like '%0072', 'driver added';
  assert pg_temp.po_err('select public.portal_owner_send_for_review()') like '%missing papers%', 'cannot send with papers missing';

  p := public.portal_owner_paper_path('transporter', t_new, 'pan', 'image/jpeg');
  assert p like '%/transporter/' || t_new || '/portal-%.jpg', 'paper path in the owner''s folder';
  assert pg_temp.po_err('select public.portal_owner_add_paper(jsonb_build_object(''owner_type'', ''transporter'', ''owner_id'', '''
    || t_new || ''', ''doc_type'', ''pan'', ''path'', ''' || p || '''))') like '%not uploaded%', 'the file must be there';
  perform pg_temp.po_owner();
  perform pg_temp.po_file('kyc-documents', p);
  perform pg_temp.po_as('new1');
  v := public.portal_owner_add_paper(jsonb_build_object('owner_type', 'transporter', 'owner_id', t_new, 'doc_type', 'pan',
    'path', p, 'mime', 'image/jpeg', 'size', 1000, 'number', 'AAAPL1001Q'));
  assert v -> 'papers' -> 'pan' ->> 'status' = 'pending' and not (v -> 'missing') ? 'pan', 'PAN on the desk: ' || v::text;
  assert pg_temp.po_err('select public.portal_owner_paper_path(''truck'', ''000006b0-0000-4000-a000-000000000001'', ''rc'', ''image/jpeg'')')
    like '%Not found%', 'cannot upload for another owner''s truck';
  assert pg_temp.po_err('select public.portal_owner_paper_path(''truck'', ''' || k_new || ''', ''pan'', ''image/jpeg'')')
    like '%Not found%', 'a truck has no PAN';
  -- The rest of the minimum: bank proof, bank, the truck's four papers, the licence.
  declare
    x record;
  begin
    for x in select * from (values ('transporter', t_new, 'bank_proof', null::date), ('truck', k_new, 'rc', current_date + 100),
        ('truck', k_new, 'insurance', current_date + 100), ('truck', k_new, 'permit', current_date + 100),
        ('truck', k_new, 'fitness', current_date + 100), ('driver', d_new, 'licence', current_date + 900)) s (ot, oid, dt, ex)
    loop
      p := public.portal_owner_paper_path(x.ot, x.oid, x.dt, 'application/pdf');
      perform pg_temp.po_owner();
      perform pg_temp.po_file('kyc-documents', p);
      perform pg_temp.po_as('new1');
      if x.ex is not null and x.dt = 'rc' then
        assert pg_temp.po_err('select public.portal_owner_add_paper(jsonb_build_object(''owner_type'', ''truck'', ''owner_id'', '''
          || k_new || ''', ''doc_type'', ''rc'', ''path'', ''' || p || '''))') like '%valid until%', 'an RC needs its expiry';
      end if;
      perform public.portal_owner_add_paper(jsonb_build_object('owner_type', x.ot, 'owner_id', x.oid, 'doc_type', x.dt,
        'path', p, 'expires_on', x.ex));
    end loop;
  end;
  v := public.portal_owner_set_bank('Lakshmi', '1234 5678 9012', 'sbin0001234', 'SBI');
  assert v -> 'bank' ->> 'status' = 'pending_approval' and v -> 'bank' ->> 'account_masked' like '%9012'
    and (v ->> 'can_send')::boolean, 'bank waits for finance; ready to send: ' || v::text;
  v := public.portal_owner_send_for_review();
  assert v ->> 'status' = 'under_review', 'sent for review';
  assert pg_temp.po_err('select public.portal_owner_update(''{"name": "Other Name"}'')') like '%Call us%',
    'name is locked once under review';
  v := public.portal_owner_update('{"city": "Salem", "lanes": [{"from": "Salem", "to": "Chennai"}]}');
  assert v ->> 'city' = 'Salem', 'city and lanes can still change';
  perform pg_temp.po_owner();
  assert (select count(*) from public.documents where owner_id in (t_new, k_new, d_new) and status = 'pending'
          and uploaded_via = 'app') = 7, 'seven papers wait on the verification desk';
  assert exists (select 1 from public.transporter_bank_accounts where transporter_id = t_new and status = 'pending_approval'),
    'bank details wait for finance';

  -- Owners read no tables directly.
  perform pg_temp.po_as('own1');
  assert (select count(*) from public.transporter_portal_access) = 0 and (select count(*) from public.trucks) = 0
    and (select count(*) from public.bookings) = 0 and (select count(*) from public.payables) = 0,
    'owners read no console tables';

  -- 3. Load board. All three loads are near Coimbatore; the unverified owner sees them too.
  v := public.portal_owner_loads();
  assert (v ->> 'verified')::boolean and jsonb_array_length(v -> 'loads') = 3
    and (select (e ->> 'rate_paise')::bigint from jsonb_array_elements(v -> 'loads') e where e ->> 'ref' = r1) = 880000
    and (select e ->> 'match' from jsonb_array_elements(v -> 'loads') e where e ->> 'ref' = r1) = 'near_you'
    and not (v -> 'loads' -> 0 ? 'shipper_fare_paise'), 'board for own1: ' || v::text;
  assert jsonb_array_length(public.portal_owner_loads('{"to": "chen"}') -> 'loads') = 1, 'filter by destination';
  perform pg_temp.po_as('own3');
  v := public.portal_owner_loads();
  assert jsonb_array_length(v -> 'loads') = 3 and not (v ->> 'verified')::boolean, 'visible before KYC';
  assert pg_temp.po_err('select public.portal_owner_accept(''' || r1 || ''', 880000)') like '%still checking your papers%',
    'accepting needs KYC';

  -- Staff take a load off the board, then put it back at their own rate.
  perform pg_temp.po_as('1');
  v := public.ops_set_load_board(b1, false);
  assert not (v ->> 'open')::boolean, 'off the board';
  perform pg_temp.po_as('own1');
  assert jsonb_array_length(public.portal_owner_loads() -> 'loads') = 2, 'hidden from owners';
  perform pg_temp.po_as('1');
  assert pg_temp.po_err('select public.ops_set_load_board(''' || b1 || ''', true, 990000)') like '%minimum margin%',
    'the board rate keeps the margin';
  v := public.ops_set_load_board(b1, true, 870000);
  assert (v ->> 'open')::boolean and (v ->> 'rate_paise')::bigint = 870000, 'back at Rs 8,700';

  -- 4. Accept: the rate must be the one shown; first acceptance wins.
  perform pg_temp.po_as('own1');
  assert pg_temp.po_err('select public.portal_owner_accept(''' || r1 || ''', 880000)') like '%rate is now 870000%',
    'a stale rate is refused';
  v := public.portal_owner_accept(r1, 870000);
  assert v ->> 'status' = 'accepted' and v ->> 'to_do' = 'assign' and (v ->> 'rate_paise')::bigint = 870000
    and jsonb_array_length(v -> 'assignable' -> 'trucks') = 1, 'accepted: ' || v::text;
  perform pg_temp.po_as('own2');
  assert pg_temp.po_err('select public.portal_owner_accept(''' || r1 || ''', 870000)') like '%Another truck owner took this load%',
    'the second owner cannot win the same load';
  assert pg_temp.po_err('select public.portal_owner_trip(''' || r1 || ''')') like '%Trip not found%',
    'and cannot see its trip';
  assert jsonb_array_length(public.portal_owner_loads() -> 'loads') = 2, 'the load left the board';
  perform pg_temp.po_owner();
  assert (select count(*) from public.booking_offers where booking_id = b1 and status = 'accepted') = 1
    and (select transporter_id from public.bookings where id = b1) = '000006af-0000-4000-a000-000000000001'
    and (select transporter_cost_paise from public.bookings where id = b1) = 870000, 'one accepted offer, cost set';

  -- Invitations: offered to own2 by staff; decline one, accept the other at its rate.
  perform pg_temp.po_move(b2, 'offered');
  perform pg_temp.po_move(b3, 'offered');
  insert into public.booking_offers (client_account_id, booking_id, transporter_id, offered_rate_paise, channel, expires_at)
  values (a, b2, '000006af-0000-4000-a000-000000000002', 850000, 'whatsapp', now() + interval '1 hour'),
         (a, b3, '000006af-0000-4000-a000-000000000002', 860000, 'whatsapp', now() + interval '1 hour');
  perform pg_temp.po_as('own2');
  v := public.portal_owner_loads();
  assert jsonb_array_length(v -> 'invitations') = 2 and jsonb_array_length(v -> 'loads') = 0
    and (v -> 'invitations' -> 0 -> 'invitation' ->> 'rate_paise') is not null, 'invitations on top: ' || v::text;
  v := public.portal_owner_decline(r2, 'Truck in workshop');
  assert jsonb_array_length(v -> 'invitations') = 1, 'declined';
  v := public.portal_owner_accept(r3, 860000);
  assert v ->> 'status' = 'accepted', 'invitation accepted at its rate';
  perform pg_temp.po_owner();
  assert (select status from public.booking_offers where booking_id = b2) = 'declined', 'decline recorded';

  -- 5. Trip: pick truck and driver.
  perform pg_temp.po_as('own1');
  assert pg_temp.po_err('select public.portal_owner_assign(''' || r1 || ''', ''000006b0-0000-4000-a000-000000000002'', ''000006b1-0000-4000-a000-000000000001'')')
    like '%Pick a lcv-14ft truck of yours%', 'only own trucks';
  v := public.portal_owner_assign(r1, '000006b0-0000-4000-a000-000000000001', '000006b1-0000-4000-a000-000000000001');
  assert v ->> 'status' = 'assigned' and v ->> 'vehicle_number' = 'TN38AB1001' and v ->> 'pickup_address' = 'Mill Road',
    'assigned, address shown: ' || v::text;
  -- Return load: a load from Chennai, where the truck is heading.
  perform pg_temp.po_owner();
  b4 := pg_temp.po_booking('Coimbatore', 'Chennai');
  select ref into r4 from public.bookings where id = b4;
  perform pg_temp.po_as('own1');
  assert (select e ->> 'match' from jsonb_array_elements(public.portal_owner_loads() -> 'loads') e
          where e ->> 'ref' = r4) = 'return_load', 'a return load from where the truck is heading';
  perform pg_temp.po_owner();
  assert (select status from public.trucks where id = '000006b0-0000-4000-a000-000000000001') = 'on_trip'
    and exists (select 1 from public.trips where booking_id = b1), 'truck on trip, trip created';

  -- 6. Loaded: the LR is issued; the owner uploads it signed. Unloaded: the POD.
  perform pg_temp.po_move(b1, 'reached_pickup');
  perform pg_temp.po_move(b1, 'loaded');
  perform pg_temp.po_as('own1');
  v := public.portal_owner_trip(r1);
  assert v -> 'lr' ->> 'number' is not null and v ->> 'to_do' = 'signed_lr', 'LR issued: ' || v::text;
  assert (public.portal_owner_lr_document(r1) ->> 'number') = v -> 'lr' ->> 'number', 'LR for the PDF';
  lr := public.portal_owner_trip_upload_path(r1, 'lr_signed', 'image/jpeg') ->> 'path';
  perform pg_temp.po_owner();
  perform pg_temp.po_file('trip-documents', lr);
  perform pg_temp.po_as('own1');
  v := public.portal_owner_save_signed_lr(r1, lr);
  assert (v -> 'lr' ->> 'signed')::boolean, 'signed LR saved';
  assert pg_temp.po_err('select public.portal_owner_trip_upload_path(''' || r1 || ''', ''pod'', ''image/jpeg'')')
    like '%once the load is unloaded%', 'POD only after unloading';
  perform pg_temp.po_owner();
  perform pg_temp.po_move(b1, 'in_transit');
  perform pg_temp.po_move(b1, 'reached_drop');
  perform pg_temp.po_move(b1, 'unloaded');
  perform pg_temp.po_as('own1');
  p := public.portal_owner_trip_upload_path(r1, 'pod', 'image/jpeg') ->> 'path';
  perform pg_temp.po_owner();
  perform pg_temp.po_file('pod-files', p);
  perform pg_temp.po_as('own1');
  v := public.portal_owner_submit_pod(r1, jsonb_build_object('received_by', 'Mani', 'packages_received', 10,
    'files', jsonb_build_array(jsonb_build_object('path', p, 'name', 'pod.jpg', 'mime', 'image/jpeg'))));
  assert v ->> 'status' = 'pod_collected' and v -> 'pods' -> 0 ->> 'status' = 'pending', 'POD in the POD check';
  assert (public.portal_owner_trip_file(r1, 'pod_file', (v -> 'pods' -> 0 -> 'files' -> 0 ->> 'id')::uuid) ->> 'bucket') = 'pod-files',
    'the owner can open the POD';
  perform pg_temp.po_owner();
  assert (select source from public.pods where booking_id = b1) = 'owner', 'POD source is owner';

  -- 7. Money: the payables finance made, and a paid payout with its UTR.
  assert exists (select 1 from public.payables where booking_id = b1 and transporter_id = '000006af-0000-4000-a000-000000000001'),
    'payables exist for the trip';
  select id into pay from public.payables where booking_id = b1 and kind = 'advance';
  update public.payables set status = 'paid' where id = pay;
  insert into public.payouts (client_account_id, transporter_id, payable_ids, amount_paise, gross_paise, tds_paise,
    prepared_by, approved_by, approved_at, status, utr, paid_at, paid_on)
  select a, '000006af-0000-4000-a000-000000000001', array[pay], amount_paise - 1000, amount_paise, 1000,
    '000006ae-0000-4000-a000-000000000002', '000006ae-0000-4000-a000-000000000001', now(), 'paid', 'UTRTEST0001', now(),
    current_date
  from public.payables where id = pay;
  perform pg_temp.po_as('own1');
  v := public.portal_owner_money();
  assert v -> 'payouts' -> 0 ->> 'utr' = 'UTRTEST0001' and v -> 'payouts' -> 0 -> 'trips' ->> 0 = r1
    and (v -> 'payouts' -> 0 ->> 'tds_paise')::bigint = 1000
    and (select e ->> 'status' from jsonb_array_elements(v -> 'payables') e where e ->> 'kind' = 'advance') = 'paid'
    and (v ->> 'paid_30_days_paise')::bigint > 0, 'payment with UTR shown: ' || v::text;
  assert jsonb_array_length(public.portal_owner_trip(r1) -> 'money') >= 1, 'money on the trip';
  perform pg_temp.po_as('own2');
  v := public.portal_owner_money();
  assert jsonb_array_length(v -> 'payouts') = 0, 'another owner sees none of it';

  -- 8. Staff revoke access; the owner is out.
  perform pg_temp.po_as('1');
  assert jsonb_array_length(public.ops_owner_access('000006af-0000-4000-a000-000000000001')) = 1, 'console lists access';
  perform public.ops_revoke_owner_access((select id from public.transporter_portal_access
    where transporter_id = '000006af-0000-4000-a000-000000000004' and active), 'Owner sold the business');
  perform pg_temp.po_as('grantee');
  assert (public.portal_me() ->> 'next') = 'owner_signup', 'revoked access is gone';
  perform pg_temp.po_owner();
  raise notice 'all portal owner tests passed';
end $$;

rollback;
