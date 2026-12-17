-- Phase 2 foundation tests: global search (index + purpose rules), sign-in
-- rules, forced logout, IP allowlist, notifications, presence, saved views,
-- exports, audit IP. Runs in one transaction and rolls back.

begin;

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('0000002a-0000-4000-a000-000000000001', 'fd-a', 'Foundation A', true),
  ('0000002a-0000-4000-a000-000000000002', 'fd-b', 'Foundation B', true);

create temporary table fd_users (user_id uuid, staff_id uuid, role_key text, account_id uuid) on commit drop;
insert into fd_users values
  ('0000002b-0000-4000-a000-000000000001', '0000002c-0000-4000-a000-000000000001', 'super_admin', '0000002a-0000-4000-a000-000000000001'),
  ('0000002b-0000-4000-a000-000000000002', '0000002c-0000-4000-a000-000000000002', 'ops_manager', '0000002a-0000-4000-a000-000000000001'),
  ('0000002b-0000-4000-a000-000000000003', '0000002c-0000-4000-a000-000000000003', 'shipper_agent', '0000002a-0000-4000-a000-000000000001'),
  ('0000002b-0000-4000-a000-000000000004', '0000002c-0000-4000-a000-000000000004', 'dispatch_agent', '0000002a-0000-4000-a000-000000000001'),
  ('0000002b-0000-4000-a000-000000000005', '0000002c-0000-4000-a000-000000000005', 'shipper_agent', '0000002a-0000-4000-a000-000000000002');
grant select on fd_users to authenticated;

insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, role_key || '-' || right(account_id::text, 1) || '@fd.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000'
from fd_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, u.account_id, u.user_id, u.role_key || '-' || right(u.account_id::text, 1) || '@fd.test', u.role_key,
  (select id from public.roles r where r.client_account_id = u.account_id and r.key = u.role_key)
from fd_users u;

create function pg_temp.fd_as(p_staff text, p_ip text default null)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from fd_users where staff_id = p_staff::uuid),
    'role', 'authenticated',
    'iat', extract(epoch from now())::bigint)::text, true);
  perform set_config('request.headers', json_build_object(
    'x-forwarded-for', coalesce(p_ip, '203.0.113.7'), 'user-agent', 'fd-test')::text, true);
  execute 'set local role authenticated';
end $$;

-- Directory fixtures in A (triggers fill the search index).
insert into public.shippers (id, client_account_id, name, gstin) values
  ('0000002d-0000-4000-a000-000000000001', '0000002a-0000-4000-a000-000000000001', 'Foundation Cement Works', '27AAPFU0939F1ZV');
insert into public.shipper_contacts (client_account_id, shipper_id, name, phone_e164) values
  ('0000002a-0000-4000-a000-000000000001', '0000002d-0000-4000-a000-000000000001', 'Ravi Kumar', '+919000080001');
-- Setup: seeded transporters start active (normally ops_set_transporter_status).
select set_config('app.transporter_status', 'on', true);
insert into public.transporters (id, client_account_id, name, status) values
  ('0000002e-0000-4000-a000-000000000001', '0000002a-0000-4000-a000-000000000001', 'Foundation Roadways', 'active');
select set_config('app.transporter_status', 'off', true);
insert into public.trucks (client_account_id, transporter_id, vehicle_number, truck_type_slug) values
  ('0000002a-0000-4000-a000-000000000001', '0000002e-0000-4000-a000-000000000001', 'KA01FD4321', 'lcv-14ft');
insert into public.drivers (client_account_id, transporter_id, name, phone_e164) values
  ('0000002a-0000-4000-a000-000000000001', '0000002e-0000-4000-a000-000000000001', 'Muthu', '+919000080002');
insert into public.leads (id, client_account_id, type, name, phone_e164, consent_text_version) values
  ('0000002f-0000-4000-a000-000000000001', '0000002a-0000-4000-a000-000000000001', 'quote', 'Lead Person', '+919000080003', 'v1');
select set_config('app.booking_transition', 'on', true);
insert into public.bookings (client_account_id, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise)
values ('0000002a-0000-4000-a000-000000000001', '0000002d-0000-4000-a000-000000000001', 'lcv-14ft', now() + interval '1 day', 1500000);
select set_config('app.booking_transition', 'off', true);

-- ---------------------------------------------------------------------------
-- 1. Search.
-- ---------------------------------------------------------------------------
do $$
declare v_n integer; v_kind text; v_ref text;
begin
  assert (select count(*) from public.search_index where client_account_id = '0000002a-0000-4000-a000-000000000001') >= 8,
    'index has the account rows (shipper, contact, transporter, truck, driver, lead, enquiry, booking)';

  perform pg_temp.fd_as('0000002c-0000-4000-a000-000000000003'); -- shipper agent
  select kind into v_kind from public.ops_global_search('0000002a-0000-4000-a000-000000000001', '+91 90000 80001');
  assert v_kind = 'shipper', 'shipper desk finds a shipper by contact phone';
  select count(*) into v_n from public.ops_global_search('0000002a-0000-4000-a000-000000000001', '27AAPFU0939F1ZV');
  assert v_n = 1, 'search by GSTIN';
  select count(*) into v_n from public.ops_global_search('0000002a-0000-4000-a000-000000000001', 'KA 01 FD 4321');
  assert v_n = 0, 'shipper desk cannot find vehicles (no transporters.view)';
  select count(*) into v_n from public.ops_global_search('0000002a-0000-4000-a000-000000000001', '9000080002');
  assert v_n = 0, 'shipper desk cannot find drivers by phone';
  select ref into v_ref from public.ops_global_search('0000002a-0000-4000-a000-000000000001', 'foundation cement')
    where kind = 'booking';
  assert v_ref like 'TB-BK-%', 'bookings searchable by shipper name';
  select count(*) into v_n from public.ops_global_search('0000002a-0000-4000-a000-000000000001',
    'BK-' || ltrim(split_part(v_ref, '-', 3), '0'));
  assert v_n = 1, 'short booking ref (BK-1) finds TB-BK-000001';
  assert not exists (select 1 from public.ops_global_search('0000002a-0000-4000-a000-000000000001', '8000')
                     where subtitle ~ '\+91\d{10}' or title ~ '\+91\d{10}'), 'no raw phone in results';
  begin
    perform 1 from public.search_index limit 1;
    raise exception using errcode = 'TB001', message = 'search_index must not be readable';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  perform pg_temp.fd_as('0000002c-0000-4000-a000-000000000004'); -- dispatch agent
  select kind into v_kind from public.ops_global_search('0000002a-0000-4000-a000-000000000001', 'KA 01 FD 4321');
  assert v_kind = 'vehicle', 'dispatch finds a vehicle number';
  select count(*) into v_n from public.ops_global_search('0000002a-0000-4000-a000-000000000001', '9000080003');
  assert v_n = 0, 'dispatch cannot find website leads';
  execute 'reset role';

  perform pg_temp.fd_as('0000002c-0000-4000-a000-000000000005'); -- shipper agent in B
  begin
    perform 1 from public.ops_global_search('0000002a-0000-4000-a000-000000000001', 'foundation');
    raise exception using errcode = 'TB001', message = 'search in another account must be refused';
  exception when insufficient_privilege then null;
  end;
  select count(*) into v_n from public.ops_global_search('0000002a-0000-4000-a000-000000000002', 'foundation');
  assert v_n = 0, 'account B finds nothing of account A';
  execute 'reset role';
end $$;

-- ---------------------------------------------------------------------------
-- 2. Sign-in rules.
-- ---------------------------------------------------------------------------
do $$ begin
  update public.settings set value = '["fd.test"]'::jsonb
  where client_account_id = '0000002a-0000-4000-a000-000000000001' and key = 'allowed_email_domains';
  -- (trigger requires a reason)
exception when raise_exception then
  perform set_config('app.reason', 'Test: restrict domains', true);
  update public.settings set value = '["fd.test"]'::jsonb
  where client_account_id = '0000002a-0000-4000-a000-000000000001' and key = 'allowed_email_domains';
end $$;
do $$ begin
  perform pg_temp.fd_as('0000002c-0000-4000-a000-000000000002');
  begin
    perform public.ops_save_staff('0000002a-0000-4000-a000-000000000001', null, 'someone@gmail.com', 'Outsider',
      (select id from public.roles where client_account_id = '0000002a-0000-4000-a000-000000000001' and key = 'shipper_agent'),
      null, true);
    raise exception using errcode = 'TB001', message = 'a non-allowed domain must be refused';
  exception when invalid_parameter_value then null;
  end;
  perform public.ops_save_staff('0000002a-0000-4000-a000-000000000001', null, 'new.agent@fd.test', 'New agent',
    (select id from public.roles where client_account_id = '0000002a-0000-4000-a000-000000000001' and key = 'shipper_agent'),
    null, true, null, array['ta', 'en'], array['shipper_desk'], '{"start":"08:00","end":"17:00"}');
  assert (select languages from public.staff where email = 'new.agent@fd.test') = array['ta', 'en'], 'profile saved';
  execute 'reset role';
end $$;

-- ---------------------------------------------------------------------------
-- 3. Forced logout and IP allowlist.
-- ---------------------------------------------------------------------------
do $$
declare v_n integer;
begin
  perform pg_temp.fd_as('0000002c-0000-4000-a000-000000000002'); -- ops manager
  begin
    perform public.ops_force_logout('0000002a-0000-4000-a000-000000000001', '0000002c-0000-4000-a000-000000000003', '');
    raise exception using errcode = 'TB001', message = 'forced logout must need a reason';
  exception when raise_exception then
    if sqlerrm not like 'A reason is required%' then raise; end if;
  end;
  begin
    perform public.ops_force_logout('0000002a-0000-4000-a000-000000000001', '0000002c-0000-4000-a000-000000000001', 'Trying the super admin');
    raise exception using errcode = 'TB001', message = 'a manager must not sign out a super admin';
  exception when insufficient_privilege then null;
  end;
  perform public.ops_force_logout('0000002a-0000-4000-a000-000000000001', '0000002c-0000-4000-a000-000000000004', 'Left the desk unlocked');
  execute 'reset role';
  assert exists (select 1 from public.staff_sessions where staff_id = '0000002c-0000-4000-a000-000000000004'
                 and event = 'forced_logout'), 'forced logout is logged';
  -- Revocation one minute in the future: the shipper's current token (iat = now) is older.
  perform set_config('app.reason', 'Test: forced logout', true);
  update public.staff set sessions_revoked_at = now() + interval '1 minute' where id = '0000002c-0000-4000-a000-000000000003';

  perform pg_temp.fd_as('0000002c-0000-4000-a000-000000000003');
  select count(*) into v_n from public.leads;
  assert v_n = 0, 'a token issued before forced logout gets nothing';
  assert (select count(*) from public.ops_me()) = 0, 'ops_me returns no membership after forced logout';
  execute 'reset role';

  update public.staff set sessions_revoked_at = null where id = '0000002c-0000-4000-a000-000000000003';
  perform set_config('app.reason', 'Test: office IP allowlist', true);
  update public.settings set value = '["10.0.0.0/8"]'::jsonb
  where client_account_id = '0000002a-0000-4000-a000-000000000001' and key = 'ip_allowlist';

  perform pg_temp.fd_as('0000002c-0000-4000-a000-000000000003', '198.51.100.9');
  select count(*) into v_n from public.leads;
  assert v_n = 0, 'requests from outside the office range get nothing';
  execute 'reset role';
  perform pg_temp.fd_as('0000002c-0000-4000-a000-000000000003', '10.20.30.40');
  select count(*) into v_n from public.leads;
  assert v_n = 1, 'requests from the office range work';
  execute 'reset role';
  update public.settings set value = '[]'::jsonb
  where client_account_id = '0000002a-0000-4000-a000-000000000001' and key = 'ip_allowlist';
end $$;

-- ---------------------------------------------------------------------------
-- 4. Notifications, presence, saved views, exports, audit IP.
-- ---------------------------------------------------------------------------
do $$
declare v_n integer;
begin
  perform pg_temp.fd_as('0000002c-0000-4000-a000-000000000002'); -- manager assigns the lead to the shipper agent
  perform public.ops_update_lead('0000002f-0000-4000-a000-000000000001', p_assigned_to => '0000002c-0000-4000-a000-000000000003');
  select count(*) into v_n from public.notifications;
  assert v_n = 0, 'the manager does not see the agent''s notifications';
  perform public.ops_set_status('available');
  perform public.ops_log_export('0000002a-0000-4000-a000-000000000001', 'enquiries', 'enquiries', '{"status":"new"}', 12);
  execute 'reset role';

  assert exists (select 1 from audit.log where action = 'EXPORT' and table_name = 'enquiries'
                 and ip = '203.0.113.7'::inet and user_agent = 'fd-test'), 'export audited with IP and user agent';

  perform pg_temp.fd_as('0000002c-0000-4000-a000-000000000003'); -- the agent
  select count(*) into v_n from public.notifications where read_at is null and link like '/leads/%';
  assert v_n = 1, 'the assignee gets a notification';
  update public.notifications set read_at = now();
  assert (select count(*) from public.notifications where read_at is null) = 0, 'the assignee marks it read';
  assert (select status from public.agent_presence where staff_id = '0000002c-0000-4000-a000-000000000002') = 'available',
    'colleagues see the manager''s status';
  begin
    perform public.ops_log_export('0000002a-0000-4000-a000-000000000001', 'enquiries', 'enquiries', '{}', 5);
    raise exception using errcode = 'TB001', message = 'shipper desk must not export';
  exception when insufficient_privilege then null;
  end;
  insert into public.saved_views (client_account_id, staff_id, screen, name, params, is_default)
  values ('0000002a-0000-4000-a000-000000000001', '0000002c-0000-4000-a000-000000000003', 'enquiries', 'My new', '{"status":"new"}', true);
  begin
    insert into public.saved_views (client_account_id, staff_id, screen, name)
    values ('0000002a-0000-4000-a000-000000000001', '0000002c-0000-4000-a000-000000000004', 'enquiries', 'Not mine');
    raise exception using errcode = 'TB001', message = 'saved views belong to their owner';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  perform pg_temp.fd_as('0000002c-0000-4000-a000-000000000004');
  assert (select count(*) from public.saved_views) = 0, 'others do not see my saved views';
  execute 'reset role';
end $$;

rollback;
