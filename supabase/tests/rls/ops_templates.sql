-- Phase 7 F4 tests: the template manager. One transaction, rolled back.
--   No direct writes; only templates.edit may change a text; placeholders are
--   checked and kept in text order; the writer cannot approve; a change to an
--   approved template waits beside it; Meta's name or the DLT id is required.

begin;

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('0000009a-0000-4000-a000-000000000001', 'tpl-a', 'Templates A', true),
  ('0000009a-0000-4000-a000-000000000002', 'tpl-b', 'Templates B', true);
create temporary table tp_users (user_id uuid, staff_id uuid, account uuid, role_key text) on commit drop;
insert into tp_users values
  ('0000009b-0000-4000-a000-000000000001', '0000009c-0000-4000-a000-000000000001', '0000009a-0000-4000-a000-000000000001', 'ops_manager'),
  ('0000009b-0000-4000-a000-000000000002', '0000009c-0000-4000-a000-000000000002', '0000009a-0000-4000-a000-000000000001', 'super_admin'),
  ('0000009b-0000-4000-a000-000000000003', '0000009c-0000-4000-a000-000000000003', '0000009a-0000-4000-a000-000000000001', 'team_lead'),
  ('0000009b-0000-4000-a000-000000000004', '0000009c-0000-4000-a000-000000000004', '0000009a-0000-4000-a000-000000000002', 'super_admin');
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'tp-' || right(staff_id::text, 1) || '@tpl.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from tp_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, u.account, u.user_id, 'tp-' || right(u.staff_id::text, 1) || '@tpl.test', u.role_key,
  (select id from public.roles r where r.client_account_id = u.account and r.key = u.role_key)
from tp_users u;
grant select on tp_users to authenticated;

create function pg_temp.tp_as(p_staff text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from tp_users where staff_id = ('0000009c-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
/** Runs a statement as the current role and returns the error it raises. */
create function pg_temp.tp_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;

do $$
declare
  a constant uuid := '0000009a-0000-4000-a000-000000000001';
  save constant text := 'select public.ops_save_template(%L, %L, %L, %L, %L)';
  t uuid; s uuid; v public.message_templates%rowtype; r record;
begin
  assert app.template_placeholders('a {{b}} {{a}} {{b}} {{ x }}') = array['b', 'a'], 'order of first appearance';
  assert not exists (select 1 from public.message_templates m
    where m.variables is distinct from app.template_placeholders(m.body)), 'existing rows match their text';
  -- The list of values the system fills in matches what it really returns.
  for r in select distinct m.key, m.variables from public.message_templates m where app.template_known_variables(m.key) is not null loop
    assert r.variables <@ app.template_known_variables(r.key), 'known values cover ' || r.key;
  end loop;

  -- Nobody writes the table directly; a team lead cannot edit at all.
  perform pg_temp.tp_as('1');
  assert pg_temp.tp_err(format('insert into public.message_templates (client_account_id, key, channel, language, body, status) values (%L, %L, %L, %L, %L, %L)',
    a, 'sneaky', 'whatsapp', 'en', 'Hello there', 'approved')) like 'permission denied%', 'no direct insert';
  assert pg_temp.tp_err('update public.message_templates set status = ''approved''') like 'permission denied%', 'no direct update';
  perform pg_temp.tp_as('3');
  assert pg_temp.tp_err(format(save, a, 'trip_loaded', 'whatsapp', 'en', 'Loaded {{ref}}')) = 'You cannot edit templates', 'lead reads only';

  -- What a text may contain.
  perform pg_temp.tp_as('1');
  assert pg_temp.tp_err(format(save, a, 'trip_loaded', 'whatsapp', 'en', 'Loaded {{fare}} now')) like 'This message has no value called "fare"%', 'unknown value';
  assert pg_temp.tp_err(format(save, a, 'trip_loaded', 'whatsapp', 'en', 'Loaded {{Ref}} now')) like 'Write values as%', 'bad placeholder';
  assert pg_temp.tp_err(format(save, a, 'trip_loaded', 'whatsapp', 'en', 'Loaded {ref} now')) like 'Write values as%', 'single braces';
  assert pg_temp.tp_err(format(save, a, 'trip_loaded', 'sms', 'en', repeat('x', 161))) like 'The text must have 5 to 160%', 'SMS length';
  assert pg_temp.tp_err(format(save, a, 'trip_loaded', 'whatsapp', 'en', repeat('x', 1025))) like 'The text must have 5 to 1024%', 'WhatsApp length';
  assert pg_temp.tp_err(format(save, a, 'Trip', 'whatsapp', 'en', 'Hello')) like 'Use small letters%', 'name';

  -- Draft, submitted, approved by a second person with Meta's name.
  t := public.ops_save_template(a, 'trip_loaded', 'whatsapp', 'en', 'On {{vehicle}}: {{ref}} is loaded.');
  select * into v from public.message_templates where id = t;
  assert v.status = 'draft' and v.variables = array['vehicle', 'ref'], 'draft with derived values';
  assert pg_temp.tp_err(format('select public.ops_set_template_status(%L, %L)', t, 'approved')) like 'A template that is draft%', 'no shortcut';
  perform public.ops_set_template_status(t, 'submitted');
  assert pg_temp.tp_err(format('select public.ops_set_template_status(%L, %L, null, %L)', t, 'approved', 'trip_loaded_v1'))
    = 'Someone else must approve the text you wrote', 'maker-checker';
  perform pg_temp.tp_as('2');
  assert pg_temp.tp_err(format('select public.ops_set_template_status(%L, %L)', t, 'approved')) like 'Enter the approved Meta%', 'name needed';
  perform public.ops_set_template_status(t, 'approved', null, 'trip_loaded_v1');

  -- A change to an approved one waits beside it; the approved text stays in use.
  perform public.ops_save_template(a, 'trip_loaded', 'whatsapp', 'en', 'TruckBuck {{ref}} is loaded.');
  select * into v from public.message_templates where id = t;
  assert v.status = 'approved' and v.body like 'On {{vehicle}}%' and v.proposed ->> 'status' = 'draft', 'proposal beside the live text';
  perform public.ops_set_template_status(t, 'submitted');
  assert pg_temp.tp_err(format('select public.ops_set_template_status(%L, %L)', t, 'approved')) like 'Someone else%', 'maker-checker on changes';
  perform pg_temp.tp_as('1');
  assert pg_temp.tp_err(format('select public.ops_set_template_status(%L, %L)', t, 'rejected')) = 'Give a reason', 'why rejected';
  perform public.ops_set_template_status(t, 'rejected', 'Meta: sounds like marketing');
  perform public.ops_set_template_status(t, 'submitted');
  perform public.ops_set_template_status(t, 'approved');
  select * into v from public.message_templates where id = t;
  assert v.status = 'approved' and v.body = 'TruckBuck {{ref}} is loaded.' and v.variables = array['ref'] and v.proposed is null
    and v.provider_template = 'trip_loaded_v1', 'the change goes live';
  perform public.ops_save_template(a, 'trip_loaded', 'whatsapp', 'en', 'Never mind {{ref}}');
  perform public.ops_set_template_status(t, 'discard', 'Not needed');
  assert (select proposed is null and body = 'TruckBuck {{ref}} is loaded.' from public.message_templates where id = t), 'discarded';
  perform public.ops_set_template_status(t, 'disabled', 'Too many messages');
  perform public.ops_set_template_status(t, 'enabled', 'Needed again');

  -- SMS needs the DLT id.
  s := public.ops_save_template(a, 'my_note', 'sms', 'en', 'Hello {{anything}}');
  perform public.ops_set_template_status(s, 'submitted');
  perform pg_temp.tp_as('2');
  assert pg_temp.tp_err(format('select public.ops_set_template_status(%L, %L, null, %L)', s, 'approved', 'abc')) like 'Enter the DLT%', 'DLT id';
  perform public.ops_set_template_status(s, 'approved', null, '1107161234567890123');

  -- Another account.
  perform pg_temp.tp_as('4');
  assert pg_temp.tp_err(format('select public.ops_set_template_status(%L, %L, %L)', t, 'disabled', 'mine now')) = 'Template not found', 'other account';
  assert (select count(*) from public.message_templates where id = t) = 0, 'other account reads nothing';
  execute 'reset role';
  assert (select count(*) from audit.log where table_name = 'message_templates' and row_id = t::text) >= 8, 'every step audited';
end $$;

rollback;
