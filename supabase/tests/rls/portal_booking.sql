-- FR8 parity phase 3 tests: customer portal. Two companies and one staff
-- member. Proves: customers read no console table directly; one company never
-- sees another's bookings; no cost, margin or transporter detail reaches a
-- customer; prices only come from the service role; staff logins are refused;
-- the requested -> confirmed hand-over, free cancellation and the truck check.
-- One transaction, rolled back. Needs the mobile project's mobile_profiles.

begin;

create temporary table portal_users (k text, user_id uuid, phone text) on commit drop;
insert into portal_users values
  ('a', '0000007a-0000-4000-a000-000000000001', '+919800000001'),
  ('b', '0000007a-0000-4000-a000-000000000002', '+919800000002'),
  ('staff', '0000007a-0000-4000-a000-000000000003', null),
  ('nobody', '0000007a-0000-4000-a000-000000000004', '+919800000004');
grant select on portal_users to authenticated;
insert into auth.users (id, email, phone, aud, role, instance_id)
select user_id, case when k = 'staff' then 'portal-staff@portal.test' end, phone, 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from portal_users;
insert into public.mobile_profiles (user_id, phone_e164, full_name, roles, signup_source, status)
values ('0000007a-0000-4000-a000-000000000001', '+919800000001', 'Asha Kumar', array['shipper'], 'app', 'active'),
       ('0000007a-0000-4000-a000-000000000002', '+919800000002', 'Bala Raj', array['shipper'], 'app', 'active');
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
values ('0000007b-0000-4000-a000-000000000003', app.default_client_account_id(),
  '0000007a-0000-4000-a000-000000000003', 'portal-staff@portal.test', 'Priya Desk',
  (select id from public.roles r where r.client_account_id = app.default_client_account_id() and r.key = 'shipper_agent'));
insert into public.agent_presence (staff_id, client_account_id, status, since)
values ('0000007b-0000-4000-a000-000000000003', app.default_client_account_id(), 'available', now())
on conflict (staff_id) do update set status = 'available';
-- Two served cities and a truck, so the test does not depend on seed data.
insert into public.service_areas (slug, name, state, lat, lng, radius_km, active, is_sample) values
  ('portaltest-a', 'Portaltest A', 'Tamil Nadu', 11, 77, 20, true, false),
  ('portaltest-b', 'Portaltest B', 'Tamil Nadu', 12, 78, 20, true, false);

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

create function pg_temp.booking_input(p_truck text default 'mcv-20ft')
returns jsonb language sql as $$
  select jsonb_build_object('truck_type_slug', p_truck, 'from_slug', 'portaltest-a', 'to_slug', 'portaltest-b',
    'pickup_date', ((now() at time zone 'Asia/Kolkata')::date + 2)::text, 'pickup_slot', 'morning',
    'pickup_address', '12 Mill Road, Industrial Estate', 'drop_address', '4 Depot Street, Market Area',
    'material', 'Cotton bales', 'weight_tonnes', 3.5, 'payment_option', 'after_loading',
    'fare_paise', 1850000, 'gst_pct', 5, 'price_basis', 'estimate', 'price_is_sample', true,
    'rate_card_version', 'test')
$$;
grant execute on function pg_temp.booking_input(text) to authenticated;

create temporary table portal_refs (k text, ref text) on commit drop;
grant select, insert on portal_refs to authenticated;

-- 1. Sign-up: staff refused, a phone login without a profile is told to sign up.
do $$
declare v jsonb;
begin
  perform pg_temp.as_user('staff');
  begin
    perform public.portal_me();
    raise exception using errcode = 'TB001', message = 'staff must not use the portal';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.portal_register_shipper('Staff Co', 'Chennai');
    raise exception using errcode = 'TB001', message = 'staff must not register as a customer';
  exception when insufficient_privilege then null;
  end;

  perform pg_temp.as_user('nobody');
  v := public.portal_me();
  if v ->> 'next' <> 'sign_up' then
    raise exception using errcode = 'TB001', message = 'no profile -> sign_up, got ' || (v ->> 'next');
  end if;
  begin
    perform public.portal_register_shipper('Nobody Co', 'Chennai');
    raise exception using errcode = 'TB001', message = 'no profile cannot register';
  exception when insufficient_privilege then null;
  end;

  perform pg_temp.as_user('a');
  if public.portal_me() ->> 'next' <> 'company' then
    raise exception using errcode = 'TB001', message = 'profile without company -> company';
  end if;
  begin
    perform public.portal_register_shipper('Asha Textiles', 'Coimbatore', 'NOT-A-GSTIN');
    raise exception using errcode = 'TB001', message = 'a bad GSTIN must be refused';
  exception when invalid_parameter_value then null;
  end;
  v := public.portal_register_shipper('Asha Textiles', 'Coimbatore');
  if v ->> 'next' <> 'ready' or v -> 'company' ->> 'name' <> 'Asha Textiles' then
    raise exception using errcode = 'TB001', message = 'register A failed: ' || v::text;
  end if;
  -- Registering again changes nothing.
  perform public.portal_register_shipper('Other Name', 'Madurai');
  if public.portal_me() -> 'company' ->> 'name' <> 'Asha Textiles' then
    raise exception using errcode = 'TB001', message = 'second registration must not change the company';
  end if;

  perform pg_temp.as_user('b');
  perform public.portal_register_shipper('Bala Traders', 'Salem');
  perform pg_temp.as_owner();
end $$;

-- 2. Customers read no console table directly; the reference tables are staff-only now.
do $$
declare n bigint;
begin
  perform pg_temp.as_user('a');
  select count(*) into n from public.shippers;
  if n <> 0 then raise exception using errcode = 'TB001', message = 'customer read shippers'; end if;
  select count(*) into n from public.portal_memberships;
  if n <> 0 then raise exception using errcode = 'TB001', message = 'customer read memberships'; end if;
  select count(*) into n from public.booking_states;
  if n <> 0 then raise exception using errcode = 'TB001', message = 'customer read booking_states'; end if;
  select count(*) into n from public.permissions;
  if n <> 0 then raise exception using errcode = 'TB001', message = 'customer read permissions'; end if;
  select count(*) into n from public.finance_accounts;
  if n <> 0 then raise exception using errcode = 'TB001', message = 'customer read finance_accounts'; end if;
  -- Staff still read them.
  perform pg_temp.as_user('staff');
  select count(*) into n from public.booking_states;
  if n < 18 then raise exception using errcode = 'TB001', message = 'staff lost booking_states'; end if;
  perform pg_temp.as_owner();
end $$;

-- 3. Prices come only from the service role.
do $$
begin
  perform pg_temp.as_user('a');
  begin
    perform public.portal_create_booking_as('0000007a-0000-4000-a000-000000000001', pg_temp.booking_input());
    raise exception using errcode = 'TB001', message = 'a customer must not create a priced booking';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.as_owner();
end $$;

-- 4. Booking, isolation, no money internals.
do $$
declare v_ref text; v jsonb; v_text text; v_list jsonb;
begin
  v_ref := public.portal_create_booking_as('0000007a-0000-4000-a000-000000000001', pg_temp.booking_input());
  insert into portal_refs values ('a1', v_ref);
  perform pg_temp.as_owner();
  if (select status from public.bookings where ref = v_ref and client_account_id = app.default_client_account_id()) <> 'requested'
    or (select owner_staff_id from public.bookings where ref = v_ref and client_account_id = app.default_client_account_id()) is null
    or not (select price_is_sample from public.bookings where ref = v_ref and client_account_id = app.default_client_account_id()) then
    raise exception using errcode = 'TB001', message = 'request not stored as requested, owned and sample';
  end if;
  if not exists (select 1 from public.notifications n where n.recipient_id = '0000007b-0000-4000-a000-000000000003'
      and n.title like '%' || v_ref) then
    raise exception using errcode = 'TB001', message = 'the agent was not notified';
  end if;

  perform pg_temp.as_user('a');
  v := public.portal_booking(v_ref);
  v_text := v::text;
  if v ->> 'status' <> 'requested' or (v ->> 'fare_paise')::bigint <> 1850000
    or not (v ->> 'price_is_sample')::boolean or v -> 'agent' ->> 'name' <> 'Priya'
    or not (v ->> 'can_cancel')::boolean then
    raise exception using errcode = 'TB001', message = 'booking view wrong: ' || v_text;
  end if;
  if v_text ~* '(margin|transporter|target|cost_paise|shipper_id|staff_id)' then
    raise exception using errcode = 'TB001', message = 'customer view leaks internals: ' || v_text;
  end if;
  v_list := public.portal_bookings();
  if jsonb_array_length(v_list) <> 1 or v_list::text ~* '(margin|transporter|target)' then
    raise exception using errcode = 'TB001', message = 'list wrong or leaks: ' || v_list::text;
  end if;

  perform pg_temp.as_user('b');
  if jsonb_array_length(public.portal_bookings()) <> 0 then
    raise exception using errcode = 'TB001', message = 'B sees A''s bookings';
  end if;
  begin
    perform public.portal_booking(v_ref);
    raise exception using errcode = 'TB001', message = 'B read A''s booking';
  exception when no_data_found then null;
  end;
  begin
    perform public.portal_cancel_booking(v_ref, 'not mine');
    raise exception using errcode = 'TB001', message = 'B cancelled A''s booking';
  exception when no_data_found then null;
  end;
  begin
    perform public.portal_answer_truck_check(v_ref, true);
    raise exception using errcode = 'TB001', message = 'B answered A''s truck check';
  exception when no_data_found then null;
  end;
  -- Staff cannot read through the customer functions either.
  perform pg_temp.as_user('staff');
  begin
    perform public.portal_bookings();
    raise exception using errcode = 'TB001', message = 'staff used portal_bookings';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.as_owner();
end $$;

-- 5. The agent confirms; cancelling stays free until a truck is assigned (phase 4); truck check.
do $$
declare v_ref text := (select ref from portal_refs where k = 'a1'); v_id uuid; v jsonb;
begin
  select id into v_id from public.bookings where ref = v_ref and client_account_id = app.default_client_account_id();
  perform pg_temp.as_user('staff');
  perform public.ops_transition_booking(v_id, 'confirmed');
  perform pg_temp.as_owner();
  if (select status from public.bookings where id = v_id) <> 'confirmed' then
    raise exception using errcode = 'TB001', message = 'agent could not confirm';
  end if;

  perform pg_temp.as_user('a');
  -- Phase 4: a confirmed booking can be cancelled online, free until a truck is assigned.
  if not (public.portal_trip(v_ref) -> 'cancel' ->> 'allowed')::boolean
     or (public.portal_trip(v_ref) -> 'cancel' ->> 'charge_paise')::bigint <> 0 then
    raise exception using errcode = 'TB001', message = 'confirmed booking: free online cancel expected';
  end if;
  begin
    perform public.portal_answer_truck_check(v_ref, true);
    raise exception using errcode = 'TB001', message = 'truck check before a truck';
  exception when check_violation then null;
  end;
  perform pg_temp.as_owner();

  -- Simulate the assignment (dispatch has its own tests): status straight to assigned.
  perform set_config('app.booking_transition', 'on', true);
  perform set_config('app.reason', 'test', true);
  update public.bookings set status = 'assigned' where id = v_id;
  perform set_config('app.booking_transition', 'off', true);
  if (select truck_check_due_at from public.bookings where id = v_id) is null then
    raise exception using errcode = 'TB001', message = 'truck check window not opened';
  end if;

  perform pg_temp.as_user('a');
  begin
    perform public.portal_answer_truck_check(v_ref, false, 'no');
    raise exception using errcode = 'TB001', message = 'change needs a reason';
  exception when invalid_parameter_value then null;
  end;
  v := public.portal_answer_truck_check(v_ref, false, 'Need a closed body truck');
  if v -> 'truck_check' ->> 'answer' <> 'change_requested' or (v -> 'truck_check' ->> 'open')::boolean then
    raise exception using errcode = 'TB001', message = 'truck check not recorded: ' || v::text;
  end if;
  begin
    perform public.portal_answer_truck_check(v_ref, true);
    raise exception using errcode = 'TB001', message = 'truck check answered twice';
  exception when check_violation then null;
  end;
  perform pg_temp.as_owner();
end $$;

-- 6. Free cancellation while requested; request limits.
do $$
declare v_ref text; v jsonb;
begin
  v_ref := public.portal_create_booking_as('0000007a-0000-4000-a000-000000000001', pg_temp.booking_input());
  perform pg_temp.as_user('a');
  v := public.portal_cancel_booking(v_ref, 'Plans changed');
  if v ->> 'status' <> 'cancelled' or coalesce((v ->> 'cancellation_charge_paise')::bigint, 0) <> 0 then
    raise exception using errcode = 'TB001', message = 'free cancel failed: ' || v::text;
  end if;
  perform pg_temp.as_owner();

  update public.site_config set value = value || '{"max_open_requests": 1}'::jsonb where key = 'portal';
  perform public.portal_create_booking_as('0000007a-0000-4000-a000-000000000001', pg_temp.booking_input());
  begin
    perform public.portal_create_booking_as('0000007a-0000-4000-a000-000000000001', pg_temp.booking_input());
    raise exception using errcode = 'TB001', message = 'open request limit not enforced';
  exception when program_limit_exceeded then null;
  end;
  -- Validation: a past date is refused.
  begin
    perform public.portal_create_booking_as('0000007a-0000-4000-a000-000000000002',
      pg_temp.booking_input() || '{"pickup_date": "2020-01-01"}'::jsonb);
    raise exception using errcode = 'TB001', message = 'past date accepted';
  exception when invalid_parameter_value then null;
  end;
end $$;

-- 7. Pricing inputs: customers only, nothing internal.
do $$
declare v jsonb;
begin
  perform pg_temp.as_user('a');
  v := public.portal_quote_inputs('mcv-20ft', 'portaltest-a', 'portaltest-b');
  if v -> 'rate_card' is null or v -> 'lane' -> 'from' ->> 'slug' <> 'portaltest-a' then
    raise exception using errcode = 'TB001', message = 'quote inputs wrong: ' || v::text;
  end if;
  if v::text ~* '(target_cost|margin|contract)' then
    raise exception using errcode = 'TB001', message = 'quote inputs leak: ' || v::text;
  end if;
  perform pg_temp.as_user('nobody');
  begin
    perform public.portal_quote_inputs('mcv-20ft', 'portaltest-a', 'portaltest-b');
    raise exception using errcode = 'TB001', message = 'unregistered user priced a trip';
  exception when insufficient_privilege then null;
  end;
  perform pg_temp.as_owner();
end $$;

rollback;
