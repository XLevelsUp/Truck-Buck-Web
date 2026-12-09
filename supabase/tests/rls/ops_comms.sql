-- Phase 7 communication hub tests. One section per feature, one transaction,
-- rolled back.
--   F1: rendering (fallback, missing value), each writer queues with complete
--       values, consent hold, claim twice (no double send), retry backoff to
--       failed plus one task, staff cannot reach the sender functions, console
--       retry and cancel need a reason, QA reads but cannot act.

begin;

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('0000007a-0000-4000-a000-000000000001', 'comms-a', 'Comms A', true);

-- The test account gets copies of the seeded templates.
insert into public.message_templates (client_account_id, key, channel, language, body, variables, provider_template, status)
select '0000007a-0000-4000-a000-000000000001', key, channel, language, body, variables, provider_template, status
from public.message_templates
where client_account_id = (select client_account_id from public.message_templates
  where client_account_id <> '0000007a-0000-4000-a000-000000000001' limit 1);

create temporary table cm_users (user_id uuid, staff_id uuid, role_key text) on commit drop;
insert into cm_users values
  ('0000007b-0000-4000-a000-000000000001', '0000007c-0000-4000-a000-000000000001', 'dispatch_agent'),
  ('0000007b-0000-4000-a000-000000000002', '0000007c-0000-4000-a000-000000000002', 'shipper_agent'),
  ('0000007b-0000-4000-a000-000000000003', '0000007c-0000-4000-a000-000000000003', 'qa_auditor');
grant select on cm_users to authenticated;

insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'cm-' || right(staff_id::text, 1) || '@comms.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000'
from cm_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, '0000007a-0000-4000-a000-000000000001', u.user_id, 'cm-' || right(u.staff_id::text, 1) || '@comms.test',
  u.role_key || ' ' || right(u.staff_id::text, 1),
  (select id from public.roles r where r.client_account_id = '0000007a-0000-4000-a000-000000000001' and r.key = u.role_key)
from cm_users u;

create function pg_temp.cm_as(p_staff text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from cm_users where staff_id = ('0000007c-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated',
    'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;

create temporary table cm_ids (k text primary key, id uuid) on commit drop;
grant all on cm_ids to authenticated;

select set_config('app.reason', 'comms test data', true);
select set_config('app.transporter_status', 'on', true);
insert into public.shippers (id, client_account_id, name, preferred_language) values
  ('0000007d-0000-4000-a000-000000000001', '0000007a-0000-4000-a000-000000000001', 'Comms Mills', 'en');
-- The shipper's contact has not agreed to WhatsApp.
insert into public.shipper_contacts (client_account_id, shipper_id, name, phone_e164, whatsapp_opt_in, is_primary) values
  ('0000007a-0000-4000-a000-000000000001', '0000007d-0000-4000-a000-000000000001', 'Priya', '+919000070001', false, true);
insert into public.transporters (id, client_account_id, name, home_city, status, service_lanes) values
  ('0000007e-0000-4000-a000-000000000001', '0000007a-0000-4000-a000-000000000001', 'Salem Carriers', 'Salem', 'active', '[]');
-- The transporter's owner has, in Tamil.
insert into public.transporter_contacts (client_account_id, transporter_id, name, phone_e164, whatsapp_opt_in,
  preferred_language, is_primary) values
  ('0000007a-0000-4000-a000-000000000001', '0000007e-0000-4000-a000-000000000001', 'Senthil', '+919000070002', true, 'ta', true);
select set_config('app.transporter_status', 'off', true);
insert into public.trucks (id, client_account_id, transporter_id, vehicle_number, truck_type_slug, status,
  rc_expiry, insurance_expiry, permit_expiry, fitness_expiry) values
  ('0000007f-0000-4000-a000-000000000001', '0000007a-0000-4000-a000-000000000001', '0000007e-0000-4000-a000-000000000001',
   'TN30AB7001', 'lcv-14ft', 'available', current_date + 365, current_date + 365, current_date + 365, current_date + 365);
insert into public.drivers (id, client_account_id, transporter_id, name, phone_e164, licence_expiry, languages, status) values
  ('00000080-0000-4000-a000-000000000001', '0000007a-0000-4000-a000-000000000001', '0000007e-0000-4000-a000-000000000001',
   'Murugan', '+919000070003', current_date + 365, array['ta'], 'active');

insert into cm_ids
select 'quote', public.ops_save_quote_as('0000007b-0000-4000-a000-000000000002', jsonb_build_object(
  'client_account_id', '0000007a-0000-4000-a000-000000000001',
  'shipper_id', '0000007d-0000-4000-a000-000000000001',
  'truck_type_slug', 'lcv-14ft', 'suggested_fare_paise', 2000000, 'gst_pct', 5,
  'distance_km', 340, 'distance_source', 'approximate', 'from_city', 'Salem', 'to_city', 'Chennai',
  'rate_card_version', 'test'));
reset role;

-- ---------------------------------------------------------------------------
-- F1.1 Rendering.
-- ---------------------------------------------------------------------------
do $$
declare
  v_failed boolean := false;
begin
  assert app.fmt_rupees(1513600) = '15,136', 'rupees in Indian grouping';
  assert app.fmt_rupees(12345678900) = '12,34,56,789', 'lakhs and crores';
  assert app.render_template('0000007a-0000-4000-a000-000000000001', 'load_taken', 'whatsapp', 'xx',
    '{"ref":"TB-BK-1"}') like '%TB-BK-1%', 'unknown language falls back to English';
  begin
    perform app.render_template('0000007a-0000-4000-a000-000000000001', 'load_offer', 'whatsapp', 'en', '{}');
  exception when others then
    v_failed := true;
  end;
  assert v_failed, 'a missing value is an error, never a blank';
  assert app.try_render('0000007a-0000-4000-a000-000000000001', 'load_offer', 'whatsapp', 'en', '{}') is null,
    'try_render returns null instead';
end $$;

-- ---------------------------------------------------------------------------
-- F1.2 Writers queue complete messages; consent decides.
-- ---------------------------------------------------------------------------
do $$
declare
  v_ids uuid[];
  v_o uuid;
  v_m public.interactions;
begin
  perform pg_temp.cm_as('2');
  v_ids := public.ops_create_booking(jsonb_build_object(
    'client_account_id', '0000007a-0000-4000-a000-000000000001', 'quote_id', (select id from cm_ids where k = 'quote'),
    'shipper_id', '0000007d-0000-4000-a000-000000000001', 'truck_type_slug', 'lcv-14ft',
    'pickup_window_start', now() + interval '1 day', 'shipper_fare_paise', 2000000, 'quantity', 1, 'packages', 10,
    'pickup', jsonb_build_object('address', 'Gate 1', 'city', 'Salem'),
    'drop', jsonb_build_object('address', 'Guindy', 'city', 'Chennai'),
    'confirmed_via', 'call', 'confirmation_ref', 'REC-C1'));
  execute 'reset role';
  insert into cm_ids values ('b1', v_ids[1]);

  perform pg_temp.cm_as('1');
  perform public.ops_offer_booking(v_ids[1], array['0000007e-0000-4000-a000-000000000001'::uuid], 1513600);
  execute 'reset role';

  -- Load offer to an opted-in Tamil owner: queued, Tamil, every value filled.
  select * into v_m from public.interactions
  where booking_id = v_ids[1] and template_key = 'load_offer' order by occurred_at desc limit 1;
  assert v_m.delivery_status = 'queued', 'load offer queued, got ' || coalesce(v_m.delivery_status, 'null');
  assert v_m.language = 'ta', 'contact language';
  assert v_m.recipient_table = 'transporter_contacts', 'recipient is the contact';
  assert v_m.variables->>'rate' = '15,136', 'rate filled';
  assert v_m.variables ? 'route' and v_m.variables ? 'pickup' and v_m.variables ? 'truck', 'route, pickup, truck';
  assert v_m.next_attempt_at is not null, 'due';
  insert into cm_ids values ('offer_msg', v_m.id);

  perform pg_temp.cm_as('1');
  select id into v_o from public.ops_booking_offers(v_ids[1]) limit 1;
  perform public.ops_record_offer_response(v_o, 'accepted');
  perform public.ops_assign_truck(v_ids[1], '0000007f-0000-4000-a000-000000000001', '00000080-0000-4000-a000-000000000001');
  execute 'reset role';

  -- Truck confirmation to the shipper, who has not agreed to WhatsApp: held, with the reason.
  select * into v_m from public.interactions
  where booking_id = v_ids[1] and template_key = 'truck_assigned' order by occurred_at desc limit 1;
  assert v_m.delivery_status = 'held', 'no consent: held';
  assert v_m.last_error = 'No WhatsApp consent from this contact', 'the reason is shown';
  insert into cm_ids values ('held_msg', v_m.id);

  -- Driver confirmation: drivers are opted in by default.
  select * into v_m from public.interactions
  where booking_id = v_ids[1] and template_key = 'driver_assigned' order by occurred_at desc limit 1;
  assert v_m.delivery_status = 'queued', 'driver message queued';
  assert v_m.recipient_table = 'drivers' and v_m.language = 'ta', 'driver, in Tamil';
end $$;

-- ---------------------------------------------------------------------------
-- F1.3 Sender queue: claim once, back off, fail with one task.
-- ---------------------------------------------------------------------------
do $$
declare
  v_id uuid := (select id from cm_ids where k = 'offer_msg');
  v_n integer;
  v_to text;
begin
  select count(*), max(to_e164) into v_n, v_to from public.svc_claim_outbox(1, v_id);
  assert v_n = 1 and v_to = '+919000070002', 'first claim gets it, with the number';
  select count(*) into v_n from public.svc_claim_outbox(1, v_id);
  assert v_n = 0, 'second claim gets nothing: no double send';

  assert public.svc_record_send_result(v_id, 'failed', 'mock', null, 'timeout') = 'queued', 'attempt 1: retry';
  assert (select next_attempt_at > now() + interval '50 seconds' from public.interactions where id = v_id), 'after a minute';
  update public.interactions set next_attempt_at = now() where id = v_id;
  perform public.svc_claim_outbox(1, v_id);
  assert public.svc_record_send_result(v_id, 'failed', 'mock', null, 'timeout') = 'queued', 'attempt 2: retry';
  update public.interactions set next_attempt_at = now() where id = v_id;
  perform public.svc_claim_outbox(1, v_id);
  assert public.svc_record_send_result(v_id, 'failed', 'mock', null, 'timeout') = 'failed', 'attempt 3: failed';
  assert (select count(*) from public.tasks where related_type = 'interactions' and related_id = v_id) = 1,
    'one task for a person';
end $$;

-- ---------------------------------------------------------------------------
-- F1.4 Staff: sender functions are out of reach; console actions need reasons.
-- ---------------------------------------------------------------------------
do $$
declare
  v_held uuid := (select id from cm_ids where k = 'held_msg');
  v_denied boolean;
  v_n integer;
begin
  perform pg_temp.cm_as('1');
  v_denied := false;
  begin
    perform public.svc_claim_outbox(25, null);
  exception when insufficient_privilege then v_denied := true;
  end;
  assert v_denied, 'staff cannot claim the outbox (it returns numbers)';
  v_denied := false;
  begin
    perform public.svc_record_send_result(v_held, 'sent', 'mock', null, null);
  exception when insufficient_privilege then v_denied := true;
  end;
  assert v_denied, 'staff cannot mark a message sent';
  v_denied := false;
  begin
    perform public.svc_cron_secret_ok('guess');
  exception when insufficient_privilege then v_denied := true;
  end;
  assert v_denied, 'staff cannot probe the cron secret';

  select count(*) into v_n from public.ops_messages('0000007a-0000-4000-a000-000000000001',
    (select id from cm_ids where k = 'b1'));
  assert v_n >= 3, 'the booking shows its messages';
  assert not exists (select 1 from public.ops_messages('0000007a-0000-4000-a000-000000000001',
    (select id from cm_ids where k = 'b1')) where recipient_masked ~ '\d{10}'), 'numbers are masked';

  v_denied := false;
  begin
    perform public.ops_retry_message(v_held, '');
  exception when others then v_denied := true;
  end;
  assert v_denied, 'retry needs a reason';
  -- Still no consent: the retry checks again and keeps it held.
  assert public.ops_retry_message(v_held, 'Asked again') = 'held', 'retry re-checks consent';
  execute 'reset role';

  update public.shipper_contacts set whatsapp_opt_in = true where shipper_id = '0000007d-0000-4000-a000-000000000001';
  perform pg_temp.cm_as('1');
  assert public.ops_retry_message(v_held, 'Consent given on the call') = 'queued', 'consent given: queued';
  assert public.ops_can_send_message(v_held), 'the agent may send it now';
  perform public.ops_cancel_message(v_held, 'Told them on the call');
  assert not public.ops_can_send_message(v_held), 'cancelled: nothing to send';
  execute 'reset role';
  assert (select delivery_status from public.interactions where id = v_held) = 'cancelled', 'cancelled';

  -- QA reads but cannot act.
  perform pg_temp.cm_as('3');
  select count(*) into v_n from public.ops_messages('0000007a-0000-4000-a000-000000000001',
    (select id from cm_ids where k = 'b1'));
  assert v_n >= 3, 'QA reads messages';
  v_denied := false;
  begin
    perform public.ops_retry_message(v_held, 'QA tries');
  exception when others then v_denied := true;
  end;
  assert v_denied, 'QA cannot retry';
  execute 'reset role';
end $$;

rollback;
