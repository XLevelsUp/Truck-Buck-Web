-- Ops blueprint tests: booking state machine (every transition), new-table
-- RLS by role, phone masking, maker-checker payouts, tenant isolation.
--
-- Data-driven: the transition test loops over public.booking_transitions, so
-- a new row is tested automatically. For each transition it checks that
--   * a system role holding the permission can make it (with reason and
--     required fields), and the booking lands in the target state;
--   * a system role without the permission is refused (42501);
--   * a reason-required transition without a reason is refused (P0001);
--   * a transition with required fields is refused without them (23502).
-- Runs in one transaction and rolls back.

begin;

-- ---------------------------------------------------------------------------
-- Fixtures: account A (system roles installed by trigger), one user per role,
-- account B with one shipper agent.
-- ---------------------------------------------------------------------------
insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('0000001a-0000-4000-a000-000000000001', 'sm-a', 'State machine A', true),
  ('0000001a-0000-4000-a000-000000000002', 'sm-b', 'State machine B', true);

create temporary table sm_users on commit drop as
select ('0000001b-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid as user_id,
       ('0000001c-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid as staff_id,
       key as role_key,
       '0000001a-0000-4000-a000-000000000001'::uuid as account_id
from (select key, row_number() over (order by key) as n from app.system_role_matrix()) r;
insert into sm_users values ('0000001b-0000-4000-a000-000000000099', '0000001c-0000-4000-a000-000000000099',
  'shipper_agent', '0000001a-0000-4000-a000-000000000002');
grant select on sm_users to authenticated;

insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, role_key || '-' || right(account_id::text, 1) || '@sm.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000'
from sm_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, u.account_id, u.user_id, u.role_key || '-' || right(u.account_id::text, 1) || '@sm.test', u.role_key,
  (select id from public.roles r where r.client_account_id = u.account_id and r.key = u.role_key)
from sm_users u;

insert into public.shippers (id, client_account_id, name) values
  ('0000001d-0000-4000-a000-000000000001', '0000001a-0000-4000-a000-000000000001', 'SM Shipper');
insert into public.shipper_contacts (id, client_account_id, shipper_id, name, phone_e164) values
  ('0000001d-0000-4000-a000-000000000002', '0000001a-0000-4000-a000-000000000001',
   '0000001d-0000-4000-a000-000000000001', 'SM Contact', '+919000070001');
-- Setup: seeded transporters start active (normally ops_set_transporter_status).
select set_config('app.transporter_status', 'on', true);
insert into public.transporters (id, client_account_id, name, status) values
  ('0000001e-0000-4000-a000-000000000001', '0000001a-0000-4000-a000-000000000001', 'SM Transport', 'active');
select set_config('app.transporter_status', 'off', true);
insert into public.trucks (id, client_account_id, transporter_id, vehicle_number, truck_type_slug,
  rc_expiry, insurance_expiry, permit_expiry, fitness_expiry) values
  ('0000001e-0000-4000-a000-000000000002', '0000001a-0000-4000-a000-000000000001',
   '0000001e-0000-4000-a000-000000000001', 'TN01SM0001', 'lcv-14ft',
   current_date + 365, current_date + 365, current_date + 365, current_date + 365),
  ('0000001e-0000-4000-a000-000000000004', '0000001a-0000-4000-a000-000000000001',
   '0000001e-0000-4000-a000-000000000001', 'TN01SM0002', 'lcv-14ft',
   current_date + 365, current_date - 1, current_date + 365, current_date + 365);
insert into public.drivers (id, client_account_id, transporter_id, name, phone_e164) values
  ('0000001e-0000-4000-a000-000000000003', '0000001a-0000-4000-a000-000000000001',
   '0000001e-0000-4000-a000-000000000001', 'SM Driver', '+919000070002');

-- Creates a booking directly in a state (fixture only: bypasses the guard).
create function pg_temp.sm_booking(p_state text, p_with_fields boolean default true, p_exception_from text default null)
returns uuid language plpgsql as $$
declare v_id uuid; v_seq integer := (select seq from public.booking_states where key = p_state);
begin
  perform set_config('app.booking_transition', 'on', true);
  insert into public.bookings (client_account_id, shipper_id, truck_type_slug, pickup_window_start,
    shipper_fare_paise, status, transporter_id, truck_id, driver_id, exception_from_state)
  values ('0000001a-0000-4000-a000-000000000001', '0000001d-0000-4000-a000-000000000001', 'lcv-14ft',
    now() + interval '1 day', 2000000, p_state,
    case when p_with_fields and (v_seq >= 30 or p_state = 'exception') then '0000001e-0000-4000-a000-000000000001'::uuid end,
    case when p_with_fields and (v_seq >= 40 or p_state = 'exception') then '0000001e-0000-4000-a000-000000000002'::uuid end,
    case when p_with_fields and (v_seq >= 40 or p_state = 'exception') then '0000001e-0000-4000-a000-000000000003'::uuid end,
    p_exception_from)
  returning id into v_id;
  perform set_config('app.booking_transition', 'off', true);
  return v_id;
end $$;
grant execute on function pg_temp.sm_booking(text, boolean, text) to authenticated;

create function pg_temp.sm_as(p_role text, p_account text default '0000001a-0000-4000-a000-000000000001')
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub',
    (select user_id from sm_users where role_key = p_role and account_id = p_account::uuid),
    'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
end $$;

-- ---------------------------------------------------------------------------
-- 1. Every transition: owner role succeeds, others refused, reason and
--    required fields enforced.
-- ---------------------------------------------------------------------------
do $$
declare
  t record;
  v_allowed text;
  v_denied text;
  v_booking uuid;
  v_result text;
  v_fields jsonb := jsonb_build_object(
    'transporter_id', '0000001e-0000-4000-a000-000000000001',
    'truck_id', '0000001e-0000-4000-a000-000000000002',
    'driver_id', '0000001e-0000-4000-a000-000000000003');
  v_tested integer := 0;
begin
  for t in select * from public.booking_transitions order by from_state, to_state loop
    -- An owner: a system role that grants the permission (and can see bookings).
    select r.key into v_allowed from app.system_role_matrix() r
    where exists (select 1 from public.roles ro join public.role_permissions rp on rp.role_id = ro.id
                  where ro.client_account_id = '0000001a-0000-4000-a000-000000000001' and ro.key = r.key
                    and rp.permission_key = t.permission_key)
      and exists (select 1 from public.roles ro join public.role_permissions rp on rp.role_id = ro.id
                  where ro.client_account_id = '0000001a-0000-4000-a000-000000000001' and ro.key = r.key
                    and rp.permission_key = 'bookings.view')
    order by case r.key when 'super_admin' then 9 when 'ops_manager' then 8 else 0 end, r.key
    limit 1;
    assert v_allowed is not null, format('transition %s -> %s has no owner role', t.from_state, t.to_state);

    select r.key into v_denied from app.system_role_matrix() r
    where not exists (select 1 from public.roles ro join public.role_permissions rp on rp.role_id = ro.id
                      where ro.client_account_id = '0000001a-0000-4000-a000-000000000001' and ro.key = r.key
                        and rp.permission_key = t.permission_key)
    order by r.key limit 1;

    -- Owner succeeds.
    v_booking := pg_temp.sm_booking(t.from_state, true,
      case when t.from_state = 'exception' then t.to_state end);
    if t.to_state in ('invoiced', 'paid', 'settled') then
      -- These follow the invoice, the receipt and the payout; nobody sets them (Phase 9).
      begin
        perform pg_temp.sm_as(v_allowed);
        perform public.ops_transition_booking(v_booking, t.to_state, 'Test transition reason', v_fields);
        raise exception using errcode = 'TB001',
          message = format('%s -> %s must not be set by hand', t.from_state, t.to_state);
      exception when check_violation then
        if sqlerrm not like 'This step follows%' then raise; end if;
      end;
      execute 'reset role';
    else
      perform pg_temp.sm_as(v_allowed);
      v_result := public.ops_transition_booking(v_booking, t.to_state, 'Test transition reason', v_fields);
      execute 'reset role';
      assert (select status from public.bookings where id = v_booking) = t.to_state,
        format('%s could not move %s -> %s', v_allowed, t.from_state, t.to_state);
    end if;

    -- Non-owner refused.
    if v_denied is not null then
      v_booking := pg_temp.sm_booking(t.from_state, true,
        case when t.from_state = 'exception' then t.to_state end);
      begin
        perform pg_temp.sm_as(v_denied);
        perform public.ops_transition_booking(v_booking, t.to_state, 'Test transition reason', v_fields);
        raise exception using errcode = 'TB001',
          message = format('%s must not move %s -> %s', v_denied, t.from_state, t.to_state);
      exception when insufficient_privilege then null;
      end;
      execute 'reset role';
    end if;

    -- Reason enforced.
    if t.requires_reason then
      v_booking := pg_temp.sm_booking(t.from_state, true,
        case when t.from_state = 'exception' then t.to_state end);
      begin
        perform pg_temp.sm_as(v_allowed);
        perform public.ops_transition_booking(v_booking, t.to_state, null, v_fields);
        raise exception using errcode = 'TB001',
          message = format('%s -> %s must need a reason', t.from_state, t.to_state);
      exception when raise_exception then
        if sqlerrm not like 'A reason is required%' then raise; end if;
      end;
      execute 'reset role';
    end if;

    -- Required fields enforced.
    if cardinality(t.required_fields) > 0 then
      v_booking := pg_temp.sm_booking(t.from_state, false);
      begin
        perform pg_temp.sm_as(v_allowed);
        perform public.ops_transition_booking(v_booking, t.to_state, 'Test transition reason', '{}'::jsonb);
        raise exception using errcode = 'TB001',
          message = format('%s -> %s must need %s', t.from_state, t.to_state, t.required_fields);
      exception when not_null_violation then null;
      end;
      execute 'reset role';
    end if;
    v_tested := v_tested + 1;
  end loop;
  assert v_tested = (select count(*) from public.booking_transitions), 'every transition was tested';
  assert v_tested >= 40, format('expected 40+ transitions, found %s', v_tested);
end $$;

-- ---------------------------------------------------------------------------
-- 2. Guards around the state machine.
-- ---------------------------------------------------------------------------
do $$
declare v_booking uuid;
begin
  -- Not in the table: refused.
  v_booking := pg_temp.sm_booking('confirmed');
  begin
    perform pg_temp.sm_as('super_admin');
    perform public.ops_transition_booking(v_booking, 'closed', 'Skipping ahead');
    raise exception using errcode = 'TB001', message = 'confirmed -> closed must be refused';
  exception when check_violation then null;
  end;
  execute 'reset role';

  -- Direct status writes: no column privilege.
  begin
    perform pg_temp.sm_as('super_admin');
    update public.bookings set status = 'closed' where id = v_booking;
    raise exception using errcode = 'TB001', message = 'direct status update must be refused';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  -- A truck with expired insurance cannot be assigned.
  v_booking := pg_temp.sm_booking('accepted');
  begin
    perform pg_temp.sm_as('dispatch_agent');
    perform public.ops_transition_booking(v_booking, 'assigned', null,
      jsonb_build_object('truck_id', '0000001e-0000-4000-a000-000000000004',
                         'driver_id', '0000001e-0000-4000-a000-000000000003'));
    raise exception using errcode = 'TB001', message = 'expired truck must not be assignable';
  exception when check_violation then
    if sqlerrm not like 'This truck cannot be dispatched%' then raise; end if;
  end;
  execute 'reset role';

  -- An exception resumes only to where it came from.
  v_booking := pg_temp.sm_booking('exception', true, 'in_transit');
  begin
    perform pg_temp.sm_as('ops_manager');
    perform public.ops_transition_booking(v_booking, 'reached_drop', 'Skipping ahead after breakdown');
    raise exception using errcode = 'TB001', message = 'exception must resume to its origin';
  exception when check_violation then null;
  end;
  execute 'reset role';

  -- First acceptance wins: two accepted offers for one booking are impossible.
  v_booking := pg_temp.sm_booking('offered');
  insert into public.booking_offers (client_account_id, booking_id, transporter_id, offered_rate_paise, status)
  values ('0000001a-0000-4000-a000-000000000001', v_booking, '0000001e-0000-4000-a000-000000000001', 1500000, 'accepted');
  begin
    insert into public.booking_offers (client_account_id, booking_id, transporter_id, offered_rate_paise, status)
    values ('0000001a-0000-4000-a000-000000000001', v_booking, '0000001e-0000-4000-a000-000000000001', 1400000, 'accepted');
    raise exception using errcode = 'TB001', message = 'second accepted offer must be refused';
  exception when unique_violation then null;
  end;

  -- The audit log has the transition with its reason.
  assert exists (select 1 from audit.log where table_name = 'bookings' and reason = 'Test transition reason'
                 and after ? 'status'), 'transitions are audited with their reason';
end $$;

-- ---------------------------------------------------------------------------
-- 3. RLS on the new tables.
-- ---------------------------------------------------------------------------
do $$
declare v_n integer; v_phone text;
begin
  insert into public.invoices (client_account_id, shipper_id, subtotal_paise)
  values ('0000001a-0000-4000-a000-000000000001', '0000001d-0000-4000-a000-000000000001', 100000);

  perform pg_temp.sm_as('dispatch_agent');
  select count(*) into v_n from public.invoices;
  assert v_n = 0, 'dispatch agents do not see invoices';
  select count(*) into v_n from public.transporters;
  assert v_n = 1, 'dispatch agents see transporters';
  execute 'reset role';

  perform pg_temp.sm_as('finance');
  select count(*) into v_n from public.invoices;
  assert v_n = 1, 'finance sees invoices';
  execute 'reset role';

  -- QA reads but cannot write.
  perform pg_temp.sm_as('qa_auditor');
  assert (select count(*) from public.shippers) = 1, 'qa reads shippers';
  begin
    insert into public.shippers (client_account_id, name) values ('0000001a-0000-4000-a000-000000000001', 'QA write');
    raise exception using errcode = 'TB001', message = 'qa must not create shippers';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  -- Raw phones are never selectable; reveal needs see_phone and is audited.
  perform pg_temp.sm_as('shipper_agent');
  begin
    perform phone_e164 from public.shipper_contacts limit 1;
    raise exception using errcode = 'TB001', message = 'raw phone must not be selectable';
  exception when insufficient_privilege then null;
  end;
  assert (select phone_masked from public.shipper_contacts limit 1) = '+91 •••••• 0001', 'masked phone readable';
  v_phone := public.ops_reveal_phone('shipper_contacts', '0000001d-0000-4000-a000-000000000002', 'Calling about a booking');
  assert v_phone = '+919000070001', 'shipper agent reveals a shipper contact';
  begin
    perform public.ops_reveal_phone('drivers', '0000001e-0000-4000-a000-000000000003', 'Want the driver number');
    raise exception using errcode = 'TB001', message = 'shipper agent must not reveal driver numbers';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  assert exists (select 1 from audit.log where table_name = 'shipper_contacts' and action = 'REVEAL'),
    'phone reveal audited';

  -- Tenant isolation.
  perform pg_temp.sm_as('shipper_agent', '0000001a-0000-4000-a000-000000000002');
  assert (select count(*) from public.bookings) = 0, 'account B sees no account A bookings';
  assert (select count(*) from public.shippers) = 0, 'account B sees no account A shippers';
  execute 'reset role';
end $$;

-- ---------------------------------------------------------------------------
-- 4. Maker-checker payouts.
-- ---------------------------------------------------------------------------
do $$
declare v_payable uuid; v_payout uuid; v_maker uuid;
begin
  insert into public.payables (client_account_id, transporter_id, kind, amount_paise)
  values ('0000001a-0000-4000-a000-000000000001', '0000001e-0000-4000-a000-000000000001', 'advance', 1000000)
  returning id into v_payable;
  v_maker := (select staff_id from sm_users where role_key = 'finance' and account_id = '0000001a-0000-4000-a000-000000000001');

  -- Finance writes only through functions (Phase 9; see ops_payouts.sql).
  begin
    perform pg_temp.sm_as('finance');
    insert into public.payouts (client_account_id, transporter_id, payable_ids, amount_paise, prepared_by)
    values ('0000001a-0000-4000-a000-000000000001', '0000001e-0000-4000-a000-000000000001', array[v_payable], 1000000, v_maker);
    raise exception using errcode = 'TB001', message = 'payouts must not be written directly';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  -- And the table itself refuses the same person twice.
  insert into public.payouts (client_account_id, transporter_id, payable_ids, amount_paise, prepared_by)
  values ('0000001a-0000-4000-a000-000000000001', '0000001e-0000-4000-a000-000000000001', array[v_payable], 1000000, v_maker)
  returning id into v_payout;
  begin
    update public.payouts set approved_by = v_maker, status = 'approved' where id = v_payout;
    raise exception using errcode = 'TB001', message = 'the preparer must not approve their own payout';
  exception when check_violation then null;
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Website leads become enquiries.
-- ---------------------------------------------------------------------------
do $$
declare v_lead uuid;
begin
  insert into public.leads (client_account_id, type, name, phone_e164, consent_text_version)
  values ('0000001a-0000-4000-a000-000000000001', 'quote', 'SM Lead', '+919000070003', 'v1')
  returning id into v_lead;
  assert exists (select 1 from public.enquiries where lead_id = v_lead and source = 'website' and ref like 'TB-EN-%'),
    'a quote lead creates a website enquiry';
  insert into public.leads (client_account_id, type, name, phone_e164, consent_text_version)
  values ('0000001a-0000-4000-a000-000000000001', 'transporter_application', 'SM Transporter', '+919000070004', 'v1')
  returning id into v_lead;
  assert not exists (select 1 from public.enquiries where lead_id = v_lead),
    'transporter leads are not shipper enquiries';
end $$;

rollback;
