-- RLS tests: Ops Console phase 1 (accounts, staff, leads, audit, search).
--
-- Runs in one transaction and ROLLS BACK: it creates its own accounts, auth
-- users, staff and leads, so it never depends on (or leaves) seed data.
-- Any failed assertion aborts with a message naming the case.
--
-- Run:  pnpm test:rls            (needs SUPABASE_DB_URL; see scripts/test-rls.mjs)
-- Each "as <user>" switches to the `authenticated` role with that user's JWT
-- claims, exactly as PostgREST does for a browser request.

begin;

-- ---------------------------------------------------------------------------
-- Fixtures (as the migration owner).
-- ---------------------------------------------------------------------------
insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('0000000a-0000-4000-a000-000000000001', 'rls-a', 'RLS test A', true),
  ('0000000a-0000-4000-a000-000000000002', 'rls-b', 'RLS test B', true);

insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select u.id::uuid, u.email, now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000'
from (values
  ('0000000b-0000-4000-a000-000000000001', 'super@rls.test'),
  ('0000000b-0000-4000-a000-000000000002', 'manager@rls.test'),
  ('0000000b-0000-4000-a000-000000000003', 'lead@rls.test'),
  ('0000000b-0000-4000-a000-000000000004', 'shipper@rls.test'),
  ('0000000b-0000-4000-a000-000000000005', 'dispatch@rls.test'),
  ('0000000b-0000-4000-a000-000000000006', 'trip@rls.test'),
  ('0000000b-0000-4000-a000-000000000007', 'verify@rls.test'),
  ('0000000b-0000-4000-a000-000000000008', 'finance@rls.test'),
  ('0000000b-0000-4000-a000-000000000009', 'qa@rls.test'),
  ('0000000b-0000-4000-a000-000000000010', 'shipper-b@rls.test'),
  ('0000000b-0000-4000-a000-000000000011', 'nobody@rls.test'),
  ('0000000b-0000-4000-a000-000000000012', 'inactive@rls.test'),
  ('0000000b-0000-4000-a000-000000000013', 'new-hire@rls.test')
) as u (id, email);

-- Accounts get their system roles on insert (client_accounts_install_roles).
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id, active)
select s.id::uuid, s.account::uuid, s.user_id::uuid, s.email, s.name,
  (select r.id from public.roles r where r.client_account_id = s.account::uuid and r.key = s.role), s.active
from (values
  ('0000000c-0000-4000-a000-000000000001', '0000000a-0000-4000-a000-000000000001', '0000000b-0000-4000-a000-000000000001', 'super@rls.test', 'Super', 'super_admin', true),
  ('0000000c-0000-4000-a000-000000000002', '0000000a-0000-4000-a000-000000000001', '0000000b-0000-4000-a000-000000000002', 'manager@rls.test', 'Manager', 'ops_manager', true),
  ('0000000c-0000-4000-a000-000000000003', '0000000a-0000-4000-a000-000000000001', '0000000b-0000-4000-a000-000000000003', 'lead@rls.test', 'Lead', 'team_lead', true),
  ('0000000c-0000-4000-a000-000000000004', '0000000a-0000-4000-a000-000000000001', '0000000b-0000-4000-a000-000000000004', 'shipper@rls.test', 'Shipper', 'shipper_agent', true),
  ('0000000c-0000-4000-a000-000000000005', '0000000a-0000-4000-a000-000000000001', '0000000b-0000-4000-a000-000000000005', 'dispatch@rls.test', 'Dispatch', 'dispatch_agent', true),
  ('0000000c-0000-4000-a000-000000000006', '0000000a-0000-4000-a000-000000000001', '0000000b-0000-4000-a000-000000000006', 'trip@rls.test', 'Trip', 'trip_agent', true),
  ('0000000c-0000-4000-a000-000000000007', '0000000a-0000-4000-a000-000000000001', '0000000b-0000-4000-a000-000000000007', 'verify@rls.test', 'Verify', 'verification_agent', true),
  ('0000000c-0000-4000-a000-000000000008', '0000000a-0000-4000-a000-000000000001', '0000000b-0000-4000-a000-000000000008', 'finance@rls.test', 'Finance', 'finance', true),
  ('0000000c-0000-4000-a000-000000000009', '0000000a-0000-4000-a000-000000000001', '0000000b-0000-4000-a000-000000000009', 'qa@rls.test', 'QA', 'qa_auditor', true),
  ('0000000c-0000-4000-a000-000000000010', '0000000a-0000-4000-a000-000000000002', '0000000b-0000-4000-a000-000000000010', 'shipper-b@rls.test', 'Shipper B', 'shipper_agent', true),
  ('0000000c-0000-4000-a000-000000000012', '0000000a-0000-4000-a000-000000000001', '0000000b-0000-4000-a000-000000000012', 'inactive@rls.test', 'Inactive', 'shipper_agent', false)
) as s (id, account, user_id, email, name, role, active);

-- Provisioned but not yet signed in (user_id null): bound by ops_me().
insert into public.staff (id, client_account_id, email, full_name, role_id)
values ('0000000c-0000-4000-a000-000000000013', '0000000a-0000-4000-a000-000000000001',
  'new-hire@rls.test', 'New hire',
  (select id from public.roles where client_account_id = '0000000a-0000-4000-a000-000000000001' and key = 'shipper_agent'));

insert into public.leads (id, client_account_id, type, name, phone_e164, email, consent_text_version)
values
  ('0000000d-0000-4000-a000-000000000001', '0000000a-0000-4000-a000-000000000001', 'quote', 'Quote A', '+919000000001', 'quote@a.test', 'v1'),
  ('0000000d-0000-4000-a000-000000000002', '0000000a-0000-4000-a000-000000000001', 'transporter_application', 'Transporter A', '+919000000002', null, 'v1'),
  ('0000000d-0000-4000-a000-000000000003', '0000000a-0000-4000-a000-000000000001', 'account_deletion', 'Deletion A', '+919000000003', null, 'v1'),
  ('0000000d-0000-4000-a000-000000000004', '0000000a-0000-4000-a000-000000000002', 'quote', 'Quote B', '+919000000004', null, 'v1');

-- Audit captured the inserts with PII redacted.
do $$
declare v jsonb;
begin
  select after into v from audit.log
  where table_name = 'leads' and row_id = '0000000d-0000-4000-a000-000000000001' and action = 'INSERT';
  assert v is not null, 'insert into leads is audited';
  assert v ->> 'phone_e164' = '[redacted]', 'audit redacts phone_e164';
  assert v ->> 'email' = '[redacted]', 'audit redacts email';
  assert v ->> 'phone_masked' = '+91 •••••• 0001', 'masked phone keeps the last 4 digits';
end $$;

-- ---------------------------------------------------------------------------
-- 1. Lead visibility by role (purpose limitation + tenant isolation).
-- ---------------------------------------------------------------------------
create temporary table expected_visibility (user_id uuid, label text, n integer) on commit drop;
insert into expected_visibility values
  ('0000000b-0000-4000-a000-000000000001', 'super_admin', 3),
  ('0000000b-0000-4000-a000-000000000002', 'ops_manager', 3),
  ('0000000b-0000-4000-a000-000000000003', 'team_lead (no account_deletion)', 2),
  ('0000000b-0000-4000-a000-000000000004', 'shipper_agent (quotes only)', 1),
  ('0000000b-0000-4000-a000-000000000005', 'dispatch_agent', 0),
  ('0000000b-0000-4000-a000-000000000006', 'trip_agent', 0),
  ('0000000b-0000-4000-a000-000000000007', 'verification_agent (transporter only)', 1),
  ('0000000b-0000-4000-a000-000000000008', 'finance', 0),
  ('0000000b-0000-4000-a000-000000000009', 'qa_auditor', 3),
  ('0000000b-0000-4000-a000-000000000010', 'shipper in account B (own account only)', 1),
  ('0000000b-0000-4000-a000-000000000011', 'signed in, not staff', 0),
  ('0000000b-0000-4000-a000-000000000012', 'deactivated staff', 0);
grant select on expected_visibility to authenticated;

do $$
declare r record; v_n integer;
begin
  for r in select * from expected_visibility loop
    perform set_config('request.jwt.claims', json_build_object('sub', r.user_id, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    select count(*) into v_n from public.leads
    where client_account_id in ('0000000a-0000-4000-a000-000000000001', '0000000a-0000-4000-a000-000000000002');
    execute 'reset role';
    assert v_n = r.n, format('%s sees %s leads, expected %s', r.label, v_n, r.n);
  end loop;
end $$;

-- anon sees nothing and has no privilege on leads at all.
set local role anon;
do $$ begin
  perform 1 from public.leads limit 1;
  raise exception using errcode = 'TB001', message = 'anon must not read leads';
exception when insufficient_privilege then null;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- 2. Shipper agent: masked columns, audited changes, reasons for overrides.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"0000000b-0000-4000-a000-000000000004","role":"authenticated"}';

do $$ begin
  perform phone_e164 from public.leads limit 1;
  raise exception using errcode = 'TB001', message = 'staff must not select raw phone_e164';
exception when insufficient_privilege then null;
end $$;

do $$ begin
  update public.leads set name = 'Renamed' where id = '0000000d-0000-4000-a000-000000000001';
  raise exception using errcode = 'TB001', message = 'staff must not update lead name';
exception when insufficient_privilege then null;
end $$;

do $$ begin
  assert (select phone_masked from public.leads where id = '0000000d-0000-4000-a000-000000000001')
    = '+91 •••••• 0001', 'shipper sees the masked phone';
  -- Normal transition: no reason needed.
  perform public.ops_update_lead('0000000d-0000-4000-a000-000000000001', 'contacted');
  assert (select status from public.leads where id = '0000000d-0000-4000-a000-000000000001') = 'contacted',
    'shipper moves new -> contacted';
end $$;

do $$ begin
  perform public.ops_update_lead('0000000d-0000-4000-a000-000000000001', 'lost');
  raise exception using errcode = 'TB001', message = 'contacted -> lost must need a reason';
exception when raise_exception then
  if sqlerrm not like 'A reason is required%' then raise; end if;
end $$;

do $$ begin
  perform public.ops_update_lead('0000000d-0000-4000-a000-000000000001', 'lost', p_reason => 'Customer chose another carrier');
end $$;

do $$ begin
  perform public.ops_update_lead('0000000d-0000-4000-a000-000000000002', 'contacted');
  raise exception using errcode = 'TB001', message = 'shipper must not work transporter applications';
exception when insufficient_privilege then null;
end $$;

do $$ begin
  -- Assigning to a dispatch agent (cannot work quotes) is refused.
  perform public.ops_update_lead('0000000d-0000-4000-a000-000000000001', p_assigned_to => '0000000c-0000-4000-a000-000000000005');
  raise exception using errcode = 'TB001', message = 'assignee must be able to work the lead';
exception when check_violation then null;
end $$;

do $$ begin
  perform public.ops_update_lead('0000000d-0000-4000-a000-000000000001', p_assigned_to => '0000000c-0000-4000-a000-000000000004');
end $$;

-- Contact reveal: needs a reason, is audited.
do $$ begin
  perform * from public.ops_reveal_lead_contact('0000000d-0000-4000-a000-000000000001', '');
  raise exception using errcode = 'TB001', message = 'reveal must need a reason';
exception when raise_exception then
  if sqlerrm not like 'A reason is required%' then raise; end if;
end $$;

do $$
declare v_phone text;
begin
  select phone_e164 into v_phone
  from public.ops_reveal_lead_contact('0000000d-0000-4000-a000-000000000001', 'Calling back about the quote');
  assert v_phone = '+919000000001', 'reveal returns the raw phone';
end $$;

-- Audit: own lead history yes, whole-account feed no, other purpose no.
do $$
declare v_actions text[]; v_reason text;
begin
  select array_agg(action order by id), max(reason) filter (where after ->> 'status' = 'lost')
    into v_actions, v_reason
  from public.ops_audit_feed('0000000a-0000-4000-a000-000000000001', 'leads', '0000000d-0000-4000-a000-000000000001');
  assert v_actions = array['INSERT', 'UPDATE', 'UPDATE', 'UPDATE', 'REVEAL'],
    format('lead history is INSERT, 3x UPDATE, REVEAL (got %s)', v_actions);
  assert v_reason = 'Customer chose another carrier', 'override reason is stored';
end $$;

do $$ begin
  perform * from public.ops_audit_feed('0000000a-0000-4000-a000-000000000001');
  raise exception using errcode = 'TB001', message = 'shipper must not read the account audit feed';
exception when insufficient_privilege then null;
end $$;

do $$ begin
  perform * from public.ops_audit_feed('0000000a-0000-4000-a000-000000000001', 'leads', '0000000d-0000-4000-a000-000000000002');
  raise exception using errcode = 'TB001', message = 'shipper must not read history of a lead it cannot see';
exception when insufficient_privilege then null;
end $$;

do $$ begin
  perform 1 from audit.log limit 1;
  raise exception using errcode = 'TB001', message = 'staff must not read audit.log directly';
exception when insufficient_privilege then null;
end $$;

-- Search: phone, ref and name; never across purpose or tenant. A quote lead also
-- opens an enquiry, which search lists beside it, so these count the leads.
do $$
declare v_n integer; v_ref text;
begin
  select count(*) into v_n from public.ops_global_search('0000000a-0000-4000-a000-000000000001', '+91 90000 00001') where kind = 'lead';
  assert v_n = 1, 'search finds a lead by full phone';
  select count(*) into v_n from public.ops_global_search('0000000a-0000-4000-a000-000000000001', '9000000002');
  assert v_n = 0, 'search hides leads the shipper cannot read';
  select ref into v_ref from public.ops_global_search('0000000a-0000-4000-a000-000000000001', 'quote a') where kind = 'lead';
  assert v_ref like 'LD-%', 'search finds a lead by name';
  select count(*) into v_n from public.ops_global_search('0000000a-0000-4000-a000-000000000001', v_ref);
  assert v_n = 1, 'search finds a lead by LD ref';
  assert not exists (
    select 1 from public.ops_global_search('0000000a-0000-4000-a000-000000000001', '0001')
    where subtitle like '%+9190%'
  ), 'search never returns a raw phone';
end $$;

do $$ begin
  perform * from public.ops_global_search('0000000a-0000-4000-a000-000000000002', 'quote');
  raise exception using errcode = 'TB001', message = 'search in another account must be refused';
exception when insufficient_privilege then null;
end $$;

-- Staff admin is for super admins and ops managers.
do $$ begin
  perform public.ops_save_staff('0000000a-0000-4000-a000-000000000001', null, 'x@rls.test', 'X', (select id from public.roles where client_account_id = '0000000a-0000-4000-a000-000000000001' and key = 'shipper_agent'), null, true);
  raise exception using errcode = 'TB001', message = 'shipper must not manage staff';
exception when insufficient_privilege then null;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- 3. QA auditor: reads everything, changes nothing, cannot reveal.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"0000000b-0000-4000-a000-000000000009","role":"authenticated"}';
do $$ begin
  perform public.ops_update_lead('0000000d-0000-4000-a000-000000000003', 'contacted');
  raise exception using errcode = 'TB001', message = 'qa must not update leads';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  perform * from public.ops_reveal_lead_contact('0000000d-0000-4000-a000-000000000001', 'Reviewing the call');
  raise exception using errcode = 'TB001', message = 'qa must not reveal contact details';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  assert (select count(*) from public.ops_audit_feed('0000000a-0000-4000-a000-000000000001')) > 0,
    'qa reads the account audit feed';
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- 4. Verification agent works transporter applications only.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"0000000b-0000-4000-a000-000000000007","role":"authenticated"}';
do $$ begin
  perform public.ops_update_lead('0000000d-0000-4000-a000-000000000002', 'contacted');
end $$;
do $$ begin
  perform * from public.ops_reveal_lead_contact('0000000d-0000-4000-a000-000000000001', 'Not my lead type');
  raise exception using errcode = 'TB001', message = 'verification must not reveal quote contacts';
exception when insufficient_privilege then null;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- 5. Tenant isolation for writes: shipper in B cannot touch A.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"0000000b-0000-4000-a000-000000000010","role":"authenticated"}';
do $$ begin
  perform public.ops_update_lead('0000000d-0000-4000-a000-000000000001', 'contacted');
  raise exception using errcode = 'TB001', message = 'shipper B must not update account A leads';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  assert (select count(*) from public.staff) = 1, 'shipper B sees only staff in account B';
  assert (select count(*) from public.client_accounts) = 1, 'shipper B sees only account B';
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- 6. Staff administration rules.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"0000000b-0000-4000-a000-000000000002","role":"authenticated"}';
do $$
declare v_id uuid;
begin
  v_id := public.ops_save_staff('0000000a-0000-4000-a000-000000000001', null, 'Agent.New@RLS.test', 'New agent', (select id from public.roles where client_account_id = '0000000a-0000-4000-a000-000000000001' and key = 'shipper_agent'), null, true);
  assert (select email from public.staff where id = v_id) = 'agent.new@rls.test', 'manager adds an agent (email lower-cased)';
end $$;
do $$ begin
  perform public.ops_save_staff('0000000a-0000-4000-a000-000000000001', '0000000c-0000-4000-a000-000000000004', 'shipper@rls.test', 'Shipper', (select id from public.roles where client_account_id = '0000000a-0000-4000-a000-000000000001' and key = 'ops_manager'), null, true, 'Promotion');
  raise exception using errcode = 'TB001', message = 'manager must not create ops managers';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  perform public.ops_save_role('0000000a-0000-4000-a000-000000000001', null, 'sneaky', 'Sneaky', null, array['roles.manage']);
  raise exception using errcode = 'TB001', message = 'ops managers must not create roles';
exception when insufficient_privilege then null;
end $$;
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"0000000b-0000-4000-a000-000000000001","role":"authenticated"}';
do $$ begin
  perform public.ops_save_staff('0000000a-0000-4000-a000-000000000001', '0000000c-0000-4000-a000-000000000004', 'shipper@rls.test', 'Shipper', (select id from public.roles where client_account_id = '0000000a-0000-4000-a000-000000000001' and key = 'team_lead'), null, true);
  raise exception using errcode = 'TB001', message = 'role change must need a reason';
exception when raise_exception then
  if sqlerrm not like 'A reason is required%' then raise; end if;
end $$;
do $$ begin
  perform public.ops_save_staff('0000000a-0000-4000-a000-000000000001', '0000000c-0000-4000-a000-000000000004', 'shipper@rls.test', 'Shipper', (select id from public.roles where client_account_id = '0000000a-0000-4000-a000-000000000001' and key = 'team_lead'), null, true, 'Promoted to lead the morning shift');
end $$;
do $$ begin
  perform public.ops_save_staff('0000000a-0000-4000-a000-000000000001', '0000000c-0000-4000-a000-000000000001', 'super@rls.test', 'Super', (select id from public.roles where client_account_id = '0000000a-0000-4000-a000-000000000001' and key = 'finance'), null, true, 'Trying to demote myself');
  raise exception using errcode = 'TB001', message = 'nobody changes their own role';
exception when insufficient_privilege then null;
end $$;
do $$ begin
  update public.staff set full_name = 'Hacked' where id = '0000000c-0000-4000-a000-000000000004';
  raise exception using errcode = 'TB001', message = 'staff table must not be writable directly';
exception when insufficient_privilege then null;
end $$;
-- Custom roles: super admins create them; system roles are fixed.
do $$
declare v_role uuid;
begin
  v_role := public.ops_save_role('0000000a-0000-4000-a000-000000000001', null, 'night_desk', 'Night desk', null,
    array['leads.view', 'enquiries.view']);
  assert (select count(*) from public.role_permissions where role_id = v_role) = 2, 'custom role has its permissions';
end $$;
do $$ begin
  perform public.ops_save_role('0000000a-0000-4000-a000-000000000001',
    (select id from public.roles where client_account_id = '0000000a-0000-4000-a000-000000000001' and key = 'shipper_agent'),
    'shipper_agent', 'Shipper desk', null, array['leads.view'], 'Trying to change a system role');
  raise exception using errcode = 'TB001', message = 'system roles must be fixed';
exception when insufficient_privilege then null;
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- 7. First sign-in binds a provisioned staff row by verified email.
-- ---------------------------------------------------------------------------
set local role authenticated;
set local request.jwt.claims = '{"sub":"0000000b-0000-4000-a000-000000000013","role":"authenticated"}';
do $$ begin
  assert (select count(*) from public.ops_me()) = 1, 'ops_me binds and returns the new hire';
  assert (select role_key from public.ops_me()) = 'shipper_agent', 'ops_me returns the role';
end $$;
reset role;

-- ---------------------------------------------------------------------------
-- 8. The audit log is append-only, even for the owner.
-- ---------------------------------------------------------------------------
do $$ begin
  delete from audit.log where table_name = 'leads';
  raise exception using errcode = 'TB001', message = 'audit.log must be append-only';
exception when insufficient_privilege then null;
end $$;

rollback;
