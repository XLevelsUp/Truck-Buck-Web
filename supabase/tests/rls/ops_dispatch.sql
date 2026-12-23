-- Phase 5 dispatch tests: ranked candidates with an explainable score,
-- offers only through functions, first acceptance locks the booking, counter
-- offers and the margin rule (maker-checker), assignment checks, change with a
-- reason, sweep (expiry, auto-cascade, escalation), metrics, cancel frees the
-- truck. One transaction, rolled back.
-- True concurrency (two sessions) is covered by apps/admin/e2e/phase5.spec.ts;
-- here the second accept runs after the first and must be refused.

begin;

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('0000005a-0000-4000-a000-000000000001', 'dispatch-a', 'Dispatch A', true);

create temporary table dsp_users (user_id uuid, staff_id uuid, role_key text) on commit drop;
insert into dsp_users values
  ('0000005b-0000-4000-a000-000000000001', '0000005c-0000-4000-a000-000000000001', 'dispatch_agent'),
  ('0000005b-0000-4000-a000-000000000002', '0000005c-0000-4000-a000-000000000002', 'dispatch_agent'),
  ('0000005b-0000-4000-a000-000000000003', '0000005c-0000-4000-a000-000000000003', 'team_lead'),
  ('0000005b-0000-4000-a000-000000000004', '0000005c-0000-4000-a000-000000000004', 'shipper_agent');
grant select on dsp_users to authenticated;

insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'dsp-' || right(staff_id::text, 1) || '@dispatch.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000'
from dsp_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, '0000005a-0000-4000-a000-000000000001', u.user_id, 'dsp-' || right(u.staff_id::text, 1) || '@dispatch.test',
  u.role_key, (select id from public.roles r where r.client_account_id = '0000005a-0000-4000-a000-000000000001' and r.key = u.role_key)
from dsp_users u;

create function pg_temp.dsp_as(p_staff text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from dsp_users where staff_id = ('0000005c-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated',
    'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;

create temporary table dsp_ids (k text primary key, id uuid) on commit drop;
grant all on dsp_ids to authenticated;

-- Shipper, transporters (t1 home Erode, t2 declares Erode to anywhere, t3 far
-- away, t4 blocked for the shipper, t5 wrong truck type), trucks, drivers.
select set_config('app.reason', 'dispatch test data', true);
select set_config('app.transporter_status', 'on', true);
insert into public.shippers (id, client_account_id, name) values
  ('0000005d-0000-4000-a000-000000000001', '0000005a-0000-4000-a000-000000000001', 'Dispatch Mills');
insert into public.transporters (id, client_account_id, name, home_city, status, service_lanes) values
  ('0000005e-0000-4000-a000-000000000001', '0000005a-0000-4000-a000-000000000001', 'Erode Roadways', 'Erode', 'active', '[]'),
  ('0000005e-0000-4000-a000-000000000002', '0000005a-0000-4000-a000-000000000001', 'Lane Carriers', 'Mumbai', 'active',
    '[{"from": "Erode", "to": "*"}]'),
  ('0000005e-0000-4000-a000-000000000003', '0000005a-0000-4000-a000-000000000001', 'Far Away Logistics', 'Delhi', 'active', '[]'),
  ('0000005e-0000-4000-a000-000000000004', '0000005a-0000-4000-a000-000000000001', 'Blocked Movers', 'Erode', 'active', '[]'),
  ('0000005e-0000-4000-a000-000000000005', '0000005a-0000-4000-a000-000000000001', 'Big Truck Co', 'Erode', 'active', '[]');
select set_config('app.transporter_status', 'off', true);
insert into public.shipper_transporter_rules (client_account_id, shipper_id, transporter_id, rule, reason) values
  ('0000005a-0000-4000-a000-000000000001', '0000005d-0000-4000-a000-000000000001',
   '0000005e-0000-4000-a000-000000000004', 'blocked', 'Damaged goods last month');

insert into public.trucks (id, client_account_id, transporter_id, vehicle_number, truck_type_slug, status,
  rc_expiry, insurance_expiry, permit_expiry, fitness_expiry)
select x.id::uuid, '0000005a-0000-4000-a000-000000000001', x.t::uuid, x.v, x.slug, 'available',
  current_date + 365, current_date + 365, current_date + 365, current_date + 365
from (values
  ('0000005f-0000-4000-a000-000000000011', '0000005e-0000-4000-a000-000000000001', 'TN33AB5011', 'lcv-14ft'),
  ('0000005f-0000-4000-a000-000000000012', '0000005e-0000-4000-a000-000000000001', 'TN33AB5012', 'lcv-14ft'),
  ('0000005f-0000-4000-a000-000000000021', '0000005e-0000-4000-a000-000000000002', 'MH12AB5021', 'lcv-14ft'),
  ('0000005f-0000-4000-a000-000000000031', '0000005e-0000-4000-a000-000000000003', 'DL01AB5031', 'lcv-14ft'),
  ('0000005f-0000-4000-a000-000000000041', '0000005e-0000-4000-a000-000000000004', 'TN33AB5041', 'lcv-14ft'),
  ('0000005f-0000-4000-a000-000000000051', '0000005e-0000-4000-a000-000000000005', 'TN33AB5051', 'mcv-20ft')
) as x (id, t, v, slug);

insert into public.drivers (id, client_account_id, transporter_id, name, phone_e164, licence_expiry, languages, status) values
  ('00000060-0000-4000-a000-000000000011', '0000005a-0000-4000-a000-000000000001', '0000005e-0000-4000-a000-000000000001',
   'Murugan', '+919000050011', current_date + 365, array['ta'], 'active'),
  ('00000060-0000-4000-a000-000000000012', '0000005a-0000-4000-a000-000000000001', '0000005e-0000-4000-a000-000000000001',
   'Expired Licence', '+919000050012', current_date - 1, array['ta'], 'active'),
  ('00000060-0000-4000-a000-000000000013', '0000005a-0000-4000-a000-000000000001', '0000005e-0000-4000-a000-000000000001',
   'Selvam', '+919000050013', current_date + 365, array['hi'], 'active'),
  ('00000060-0000-4000-a000-000000000021', '0000005a-0000-4000-a000-000000000001', '0000005e-0000-4000-a000-000000000002',
   'Ravi', '+919000050021', current_date + 365, array['en'], 'active');

-- Four bookings from one quote: Rs 20,000 fare, Erode to Chennai, 14 ft LCV.
insert into dsp_ids
select 'quote', public.ops_save_quote_as('0000005b-0000-4000-a000-000000000004', jsonb_build_object(
  'client_account_id', '0000005a-0000-4000-a000-000000000001',
  'shipper_id', '0000005d-0000-4000-a000-000000000001',
  'truck_type_slug', 'lcv-14ft', 'suggested_fare_paise', 2000000, 'gst_pct', 5,
  'distance_km', 400, 'distance_source', 'approximate', 'from_city', 'Erode', 'to_city', 'Chennai',
  'rate_card_version', 'test'));
reset role;

do $$
declare
  v_ids uuid[];
begin
  perform pg_temp.dsp_as('4');
  v_ids := public.ops_create_booking(jsonb_build_object(
    'client_account_id', '0000005a-0000-4000-a000-000000000001', 'quote_id', (select id from dsp_ids where k = 'quote'),
    'shipper_id', '0000005d-0000-4000-a000-000000000001', 'truck_type_slug', 'lcv-14ft',
    'pickup_window_start', now() + interval '1 day', 'shipper_fare_paise', 2000000, 'quantity', 4,
    'pickup', jsonb_build_object('address', 'Gate 2, SIPCOT', 'city', 'Erode'),
    'drop', jsonb_build_object('address', 'Ambattur Estate', 'city', 'Chennai'),
    'confirmed_via', 'call', 'confirmation_ref', 'REC-D1'));
  execute 'reset role';
  insert into dsp_ids values ('b1', v_ids[1]), ('b2', v_ids[2]), ('b3', v_ids[3]), ('b4', v_ids[4]);
end $$;

-- ---------------------------------------------------------------------------
-- 1. Candidates: eligibility and the explained score.
-- ---------------------------------------------------------------------------
do $$
declare
  v_b1 uuid := (select id from dsp_ids where k = 'b1');
  v_names text;
  v_parts integer;
  v_sum numeric;
  v_score numeric;
begin
  perform pg_temp.dsp_as('4');
  select string_agg(name, ',' order by name) into v_names from public.ops_dispatch_candidates(v_b1);
  assert v_names = 'Erode Roadways,Lane Carriers',
    'candidates: home city and declared lane; not far away, blocked or wrong truck type (got ' || v_names || ')';
  select jsonb_array_length(breakdown), score,
    (select sum((p ->> 'points')::numeric) from jsonb_array_elements(breakdown) p)
    into v_parts, v_score, v_sum
  from public.ops_dispatch_candidates(v_b1) where name = 'Erode Roadways';
  assert v_parts = 8, 'eight score parts';
  assert v_score = v_sum and v_score between 0 and 100, 'score is the sum of its parts, 0-100';
  assert (select count(*) from public.ops_dispatch_queue('0000005a-0000-4000-a000-000000000001')) = 4,
    'queue shows the four confirmed bookings';

  -- Shipper agents see the desk but can't offer.
  begin
    perform public.ops_offer_booking(v_b1, array['0000005e-0000-4000-a000-000000000001'::uuid], 1700000);
    raise exception using errcode = 'TB001', message = 'shipper agent offered a load';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  perform pg_temp.dsp_as('1');
  begin
    insert into public.booking_offers (client_account_id, booking_id, transporter_id, offered_rate_paise, channel)
    values ('0000005a-0000-4000-a000-000000000001', v_b1, '0000005e-0000-4000-a000-000000000001', 100, 'call');
    raise exception using errcode = 'TB001', message = 'staff inserted an offer directly';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
end $$;

-- ---------------------------------------------------------------------------
-- 2. Offers and the first acceptance.
-- ---------------------------------------------------------------------------
do $$
declare
  v_b1 uuid := (select id from dsp_ids where k = 'b1');
  v_o1 uuid;
  v_o2 uuid;
begin
  perform pg_temp.dsp_as('1');
  begin
    perform public.ops_offer_booking(v_b1, array['0000005e-0000-4000-a000-000000000003'::uuid], 1700000);
    raise exception using errcode = 'TB001', message = 'offered to a non-candidate';
  exception when check_violation then null;
  end;
  begin
    perform public.ops_offer_booking(v_b1, array['0000005e-0000-4000-a000-000000000001'::uuid], 2000000);
    raise exception using errcode = 'TB001', message = 'offered at the full fare';
  exception when check_violation then null;
  end;
  assert public.ops_offer_booking(v_b1, array['0000005e-0000-4000-a000-000000000001'::uuid,
    '0000005e-0000-4000-a000-000000000002'::uuid], 1700000) = 2, 'two offers made';
  select id into v_o1 from public.ops_booking_offers(v_b1) where transporter_id = '0000005e-0000-4000-a000-000000000001';
  select id into v_o2 from public.ops_booking_offers(v_b1) where transporter_id = '0000005e-0000-4000-a000-000000000002';
  assert (select score from public.ops_booking_offers(v_b1) where id = v_o1) is not null, 'score snapshot on the offer';
  execute 'reset role';

  assert (select status from public.bookings where id = v_b1) = 'offered', 'booking offered';
  assert (select first_offered_at from public.bookings where id = v_b1) is not null, 'first offer time';
  assert (select count(*) from public.interactions where booking_id = v_b1
    and disposition like 'template:load_offer:%' and delivery_status in ('queued', 'held')) = 2, 'WhatsApp offers queued or held';

  -- Declines need a reason.
  perform pg_temp.dsp_as('1');
  begin
    perform public.ops_record_offer_response(v_o2, 'declined', '');
    raise exception using errcode = 'TB001', message = 'declined without a reason';
  exception when raise_exception then
    if sqlerrm not like 'Give the reason%' then raise; end if;
  end;
  perform public.ops_record_offer_response(v_o1, 'accepted');
  execute 'reset role';

  -- A second agent accepting the other offer is told it is taken.
  perform pg_temp.dsp_as('2');
  begin
    perform public.ops_record_offer_response(v_o2, 'accepted');
    raise exception using errcode = 'TB001', message = 'second acceptance succeeded';
  exception when raise_exception then
    if sqlerrm not like 'This load is already assigned%' then raise; end if;
  end;
  execute 'reset role';

  assert (select status || ':' || transporter_id || ':' || transporter_cost_paise || ':' || margin_paise
          from public.bookings where id = v_b1)
    = 'accepted:0000005e-0000-4000-a000-000000000001:1700000:300000', 'booking accepted at the offered rate';
  assert (select accepted_at from public.bookings where id = v_b1) is not null, 'accepted time';
  assert (select status from public.booking_offers where id = v_o2) = 'withdrawn', 'other offer withdrawn';
  assert exists (select 1 from public.interactions where booking_id = v_b1 and party_id = '0000005e-0000-4000-a000-000000000002'
    and disposition like 'template:load_taken:%'), 'other transporter told the load is taken';
  assert exists (select 1 from public.interactions where booking_id = v_b1 and channel = 'call'
    and disposition = 'offer:accepted'), 'call logged';
  assert (select count(*) from public.booking_offers where booking_id = v_b1 and status = 'accepted') = 1,
    'one accepted offer';
end $$;

-- ---------------------------------------------------------------------------
-- 3. Counter offers: inside the margin, and above it with an approval.
-- ---------------------------------------------------------------------------
do $$
declare
  v_b2 uuid := (select id from dsp_ids where k = 'b2');
  v_b3 uuid := (select id from dsp_ids where k = 'b3');
  v_o uuid;
  v_req uuid;
begin
  perform pg_temp.dsp_as('1');
  -- b3: counter Rs 18,400 leaves exactly 8 %: accepted directly.
  perform public.ops_offer_booking(v_b3, array['0000005e-0000-4000-a000-000000000002'::uuid], 1700000, 'call');
  select id into v_o from public.ops_booking_offers(v_b3);
  perform public.ops_record_offer_response(v_o, 'countered', null, 1840000);
  perform public.ops_accept_counter(v_o);
  execute 'reset role';
  assert (select transporter_cost_paise from public.bookings where id = v_b3) = 1840000, 'counter inside margin accepted';
  assert not exists (select 1 from public.interactions where booking_id = v_b3 and channel = 'whatsapp'),
    'call offers queue no WhatsApp';

  -- b2: counter Rs 19,000 leaves 5 %: needs a team lead.
  perform pg_temp.dsp_as('1');
  perform public.ops_offer_booking(v_b2, array['0000005e-0000-4000-a000-000000000001'::uuid], 1700000);
  select id into v_o from public.ops_booking_offers(v_b2);
  perform public.ops_record_offer_response(v_o, 'countered', null, 1900000);
  begin
    perform public.ops_accept_counter(v_o);
    raise exception using errcode = 'TB001', message = 'counter above margin accepted without approval';
  exception when raise_exception then
    if sqlerrm not like 'The counter leaves less%' then raise; end if;
  end;
  v_req := public.ops_request_counter_approval(v_o, 'Only truck free tomorrow');
  begin
    perform public.ops_decide_fare_approval(v_req, true);
    raise exception using errcode = 'TB001', message = 'dispatch agent approved a counter';
  exception when insufficient_privilege then null;
  end;
  assert (select approval_status from public.ops_booking_offers(v_b2) where id = v_o) = 'pending', 'approval pending';
  execute 'reset role';
  assert exists (select 1 from public.notifications where recipient_id = '0000005c-0000-4000-a000-000000000003'
    and title like 'Counter approval:%'), 'team lead notified';
  assert (select floor_paise from public.approval_requests where id = v_req) = 1840000, 'most without approval recorded';

  perform pg_temp.dsp_as('3');
  perform public.ops_decide_fare_approval(v_req, true, 'Festival week, rates are up');
  execute 'reset role';
  assert exists (select 1 from public.notifications where recipient_id = '0000005c-0000-4000-a000-000000000001'
    and title = 'Counter approved' and link = '/dispatch?booking=' || v_b2), 'agent notified with a dispatch link';

  perform pg_temp.dsp_as('1');
  perform public.ops_accept_counter(v_o);
  execute 'reset role';
  assert (select status || ':' || transporter_cost_paise from public.bookings where id = v_b2) = 'accepted:1900000',
    'approved counter accepted';
end $$;

-- ---------------------------------------------------------------------------
-- 4. Assignment and change with a reason.
-- ---------------------------------------------------------------------------
do $$
declare
  v_b1 uuid := (select id from dsp_ids where k = 'b1');
  v_assignable jsonb;
begin
  perform pg_temp.dsp_as('1');
  v_assignable := public.ops_assignable(v_b1);
  assert jsonb_array_length(v_assignable -> 'trucks') = 2, 'transporter''s two trucks listed';
  assert (select count(*) from jsonb_array_elements(v_assignable -> 'drivers') d where (d ->> 'ok')::boolean) = 2,
    'two drivers usable, the expired licence is not';
  begin
    perform public.ops_assign_truck(v_b1, '0000005f-0000-4000-a000-000000000021', '00000060-0000-4000-a000-000000000011');
    raise exception using errcode = 'TB001', message = 'assigned another transporter''s truck';
  exception when check_violation then null;
  end;
  begin
    perform public.ops_assign_truck(v_b1, '0000005f-0000-4000-a000-000000000011', '00000060-0000-4000-a000-000000000012');
    raise exception using errcode = 'TB001', message = 'assigned a driver with an expired licence';
  exception when check_violation then null;
  end;
  perform public.ops_assign_truck(v_b1, '0000005f-0000-4000-a000-000000000011', '00000060-0000-4000-a000-000000000011',
    now() + interval '20 hours');
  execute 'reset role';

  assert (select status from public.bookings where id = v_b1) = 'assigned', 'booking assigned';
  assert (select assigned_at from public.bookings where id = v_b1) is not null, 'assigned time';
  assert (select status from public.trucks where id = '0000005f-0000-4000-a000-000000000011') = 'on_trip', 'truck on trip';
  assert exists (select 1 from public.trips where booking_id = v_b1 and eta is not null), 'trip created with ETA';
  assert exists (select 1 from public.interactions where booking_id = v_b1 and party_type = 'shipper'
    and disposition = 'template:truck_assigned:en'), 'shipper confirmation queued';
  assert exists (select 1 from public.interactions where booking_id = v_b1 and party_type = 'driver'
    and disposition = 'template:driver_assigned:ta'), 'driver confirmation queued in the driver''s language';

  perform pg_temp.dsp_as('4');
  begin
    perform public.ops_change_assignment(v_b1, '0000005f-0000-4000-a000-000000000012', '00000060-0000-4000-a000-000000000013',
      'Truck broke down');
    raise exception using errcode = 'TB001', message = 'shipper agent changed the truck';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  perform pg_temp.dsp_as('1');
  begin
    perform public.ops_change_assignment(v_b1, '0000005f-0000-4000-a000-000000000012', '00000060-0000-4000-a000-000000000013', '');
    raise exception using errcode = 'TB001', message = 'changed without a reason';
  exception when raise_exception then
    if sqlerrm not like 'Give a reason%' then raise; end if;
  end;
  perform public.ops_change_assignment(v_b1, '0000005f-0000-4000-a000-000000000012', '00000060-0000-4000-a000-000000000013',
    'Truck broke down');
  execute 'reset role';
  assert (select status from public.trucks where id = '0000005f-0000-4000-a000-000000000011') = 'available', 'old truck freed';
  assert (select status from public.trucks where id = '0000005f-0000-4000-a000-000000000012') = 'on_trip', 'new truck on trip';
  assert (select driver_id from public.trips where booking_id = v_b1) = '00000060-0000-4000-a000-000000000013', 'trip updated';
  assert exists (select 1 from public.interactions where booking_id = v_b1 and disposition = 'template:driver_changed:hi'),
    'new driver told in Hindi';
  assert exists (select 1 from audit.log l where l.table_name = 'bookings' and l.row_id = v_b1::text and l.reason = 'Truck broke down'),
    'change audited with the reason';
end $$;

-- ---------------------------------------------------------------------------
-- 5. Sweep: expiry, auto-cascade, escalation. Then metrics and cancel.
-- ---------------------------------------------------------------------------
do $$
declare
  v_b1 uuid := (select id from dsp_ids where k = 'b1');
  v_b4 uuid := (select id from dsp_ids where k = 'b4');
  v_res jsonb;
begin
  perform pg_temp.dsp_as('1');
  perform public.ops_offer_booking(v_b4, array['0000005e-0000-4000-a000-000000000002'::uuid], 1700000, 'whatsapp', true);
  execute 'reset role';
  perform set_config('app.reason', 'test: offer timed out', true);
  update public.booking_offers set expires_at = now() - interval '1 minute' where booking_id = v_b4;

  v_res := app.run_dispatch_sweep();
  assert (v_res ->> 'expired')::int >= 1, 'offer expired';
  assert (select status from public.booking_offers where booking_id = v_b4 and transporter_id = '0000005e-0000-4000-a000-000000000002')
    = 'expired', 'offer marked expired';
  assert exists (select 1 from public.booking_offers where booking_id = v_b4 and transporter_id = '0000005e-0000-4000-a000-000000000001'
    and status = 'pending' and batch = 2), 'auto-cascade offered the next candidate';

  perform set_config('app.reason', 'test: pickup moved closer', true);
  update public.bookings set pickup_window_start = now() + interval '1 hour' where id = v_b4;
  perform app.run_dispatch_sweep();
  assert (select escalated_at from public.bookings where id = v_b4) is not null, 'escalated';
  assert exists (select 1 from public.notifications where recipient_id = '0000005c-0000-4000-a000-000000000003'
    and kind = 'sla_breach' and link = '/dispatch?booking=' || v_b4), 'team lead alerted';
  assert not exists (select 1 from public.notifications where recipient_id = '0000005c-0000-4000-a000-000000000001'
    and kind = 'sla_breach'), 'agents not alerted';

  perform pg_temp.dsp_as('1');
  assert (select assigned || ':' || avg_offers_per_assignment from public.ops_dispatch_metrics(
    '0000005a-0000-4000-a000-000000000001', current_date - 1, current_date + 1)) = '1:2.0',
    'metrics: one assignment, two offers';
  execute 'reset role';

  -- Cancelling after assignment needs a team lead (bookings.approve).
  perform pg_temp.dsp_as('3');
  perform public.ops_cancel_booking(v_b1, 'Shipper postponed the order', 0);
  execute 'reset role';
  assert (select status from public.trucks where id = '0000005f-0000-4000-a000-000000000012') = 'available',
    'cancel frees the truck';
end $$;

rollback;
