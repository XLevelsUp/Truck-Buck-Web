-- Pilot tools: who can change the limits, invited-only sign-up, pilot lanes and
-- problem reports. Runs in a transaction and rolls back.
begin;
create temporary table pu (k text, user_id uuid, phone text, email text, role text) on commit drop;
insert into pu values
  ('in', '0000011b-0000-4000-a000-000000000001', '+919800000081', null, 'shipper'),
  ('out', '0000011b-0000-4000-a000-000000000002', '+919800000082', null, 'shipper'),
  ('own', '0000011b-0000-4000-a000-000000000003', '+919800000083', null, 'transporter'),
  ('agent', '0000011b-0000-4000-a000-000000000004', null, 'agent@pilot.test', null),
  ('lead', '0000011b-0000-4000-a000-000000000005', null, 'lead@pilot.test', null),
  ('admin', '0000011b-0000-4000-a000-000000000006', null, 'admin@pilot.test', null);
grant select on pu to authenticated;
insert into auth.users (id, email, phone, aud, role, instance_id)
select user_id, email, phone, 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000' from pu;
insert into public.mobile_profiles (user_id, phone_e164, full_name, roles, signup_source, status)
select user_id, phone, 'Pilot ' || k, array[role], 'app', 'active' from pu where phone is not null;
insert into public.staff (client_account_id, user_id, email, full_name, role_id)
select app.default_client_account_id(), pu.user_id, pu.email, 'Pilot ' || pu.k,
  (select r.id from public.roles r where r.client_account_id = app.default_client_account_id()
    and r.key = case pu.k when 'agent' then 'shipper_agent' when 'lead' then 'team_lead' else 'super_admin' end)
from pu where email is not null;
insert into public.service_areas (slug, name, state, lat, lng, radius_km, active, is_sample) values
  ('pilot-a', 'Pilot A', 'Tamil Nadu', 11, 77, 20, true, false),
  ('pilot-b', 'Pilot B', 'Tamil Nadu', 12, 78, 20, true, false);
create function pg_temp.act(p_k text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', (select user_id from pu where k = p_k),
    'role', 'authenticated', 'aal', 'aal2', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
-- 'ok', our own hint, or the error code. Postgres adds its own hint to "permission denied".
create function pg_temp.hint_of(p_sql text) returns text language plpgsql as $$
declare h text; s text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics h = pg_exception_hint, s = returned_sqlstate;
  return case when h ~ '^[a-z_]+$' then h else s end;
end $$;
grant execute on function pg_temp.hint_of(text) to authenticated;

do $$
declare a uuid := app.default_client_account_id(); v jsonb; r uuid; n bigint;
begin
  -- Only settings.edit changes the pilot; agents may look; outsiders may not.
  perform pg_temp.act('agent');
  assert pg_temp.hint_of(format('select public.ops_save_pilot(%L, true, ''[]'', ''Start the pilot'')', a)) = '42501', 'agent changed the pilot';
  assert pg_temp.hint_of(format('select public.ops_add_pilot_number(%L, ''shipper'', ''Asha'', ''9800000081'')', a)) = '42501', 'agent invited';
  assert public.ops_pilot(a) ? 'reports', 'agent can look';
  execute 'reset role';
  perform pg_temp.act('out');
  assert pg_temp.hint_of(format('select public.ops_pilot(%L)', a)) = '42501', 'customer read the pilot page';
  execute 'reset role';

  perform pg_temp.act('admin');
  assert pg_temp.hint_of(format('select public.ops_save_pilot(%L, true, ''[]'', '''')', a)) = 'reason_required', 'reason';
  assert pg_temp.hint_of(format('select public.ops_save_pilot(%L, true, ''[{"from":"pilot-a","to":"pilot-a"}]'', ''Start the pilot'')', a)) = 'invalid_route', 'same city';
  assert pg_temp.hint_of(format('select public.ops_save_pilot(%L, true, ''[{"from":"pilot-a"}]'', ''Start the pilot'')', a)) = 'invalid_route', 'missing city';
  v := public.ops_save_pilot(a, true, '[{"from":"pilot-a","to":"pilot-b"}]', 'Start the pilot');
  assert (v ->> 'enabled')::boolean and jsonb_array_length(v -> 'lanes') = 1, 'saved';
  assert pg_temp.hint_of(format('select public.ops_add_pilot_number(%L, ''shipper'', ''Asha'', ''12345'')', a)) = 'invalid_phone', 'bad phone';
  v := public.ops_add_pilot_number(a, 'shipper', 'Asha', '+91 98000 00081');
  assert v::text not like '%9800000081%' and v::text like '%Asha%', 'phone is masked';
  assert pg_temp.hint_of(format('select public.ops_add_pilot_number(%L, ''shipper'', ''Again'', ''09800000081'')', a)) = 'duplicate', 'duplicate';
  execute 'reset role';

  -- Sign-up: the invited customer yes, others no; an owner needs an owner invitation.
  perform pg_temp.act('out');
  assert pg_temp.hint_of('select public.portal_register_shipper(''Out Traders'', ''Salem'')') = 'pilot_only', 'uninvited customer';
  execute 'reset role';
  perform pg_temp.act('own');
  assert pg_temp.hint_of('select public.portal_register_transporter(''{"name":"Own Roadways","owner_name":"Owner","city":"Salem","pan":"AAPFU0939F","truck_types":["lcv-14ft"]}'')') = 'pilot_only', 'uninvited owner';
  assert pg_temp.hint_of('select public.portal_report_problem(''The page is broken'')') = 'not_registered', 'report before sign-up';
  execute 'reset role';
  perform pg_temp.act('in');
  perform public.portal_register_shipper('Asha Pilot Textiles', 'Coimbatore');
  -- Lanes: the pilot lane one way only.
  assert pg_temp.hint_of('select public.portal_quote_inputs(''lcv-14ft'', ''pilot-a'', ''pilot-b'')') = 'ok', 'pilot lane';
  assert pg_temp.hint_of('select public.portal_quote_inputs(''lcv-14ft'', ''pilot-b'', ''pilot-a'')') = 'pilot_lane', 'other lane';

  -- Reports: length, limit, no direct reads or writes.
  assert pg_temp.hint_of('select public.portal_report_problem(''bad'')') = 'message_required', 'short report';
  perform public.portal_report_problem('The booking button does nothing', '/book', 'Test phone');
  for i in 1..9 loop perform public.portal_report_problem('Another problem ' || i); end loop;
  assert pg_temp.hint_of('select public.portal_report_problem(''One too many'')') = 'too_many_today', 'daily limit';
  select count(*) into n from public.problem_reports;
  assert n = 0, 'customer read reports';
  select count(*) into n from public.pilot_numbers;
  assert n = 0, 'customer read invited numbers';
  assert pg_temp.hint_of(format('insert into public.problem_reports (client_account_id, side, message) values (%L, ''shipper'', ''direct insert'')', a)) = '42501', 'direct insert';
  execute 'reset role';
  assert exists (select 1 from public.notifications x join public.staff s on s.id = x.recipient_id
    where s.email = 'lead@pilot.test' and x.link = '/pilot'), 'lead told';
  select id into r from public.problem_reports where page = '/book' and message like 'The booking button%';

  -- Sorting: an agent marks it critical but cannot take it off the list; a lead can, with a note.
  perform pg_temp.act('agent');
  v := public.ops_update_problem_report(r, 'critical', 'open');
  assert (v -> 'counts' ->> 'critical')::int >= 1 and v -> 'reports' -> 0 ->> 'severity' = 'critical', 'critical first';
  assert (select x ->> 'joined' from jsonb_array_elements(v -> 'numbers') x where x ->> 'name' = 'Asha') = 'true', 'joined shows';
  assert pg_temp.hint_of(format('select public.ops_update_problem_report(%L, ''minor'', ''open'')', r)) = 'needs_lead', 'agent downgraded';
  assert pg_temp.hint_of(format('select public.ops_update_problem_report(%L, ''critical'', ''fixed'', ''Fixed it now'')', r)) = 'needs_lead', 'agent closed';
  execute 'reset role';
  perform pg_temp.act('lead');
  assert pg_temp.hint_of(format('select public.ops_update_problem_report(%L, ''critical'', ''fixed'')', r)) = 'note_required', 'note needed';
  perform public.ops_update_problem_report(r, 'critical', 'fixed', 'Button fixed in the morning release');
  execute 'reset role';
  assert (select status = 'fixed' and resolved_at is not null from public.problem_reports where id = r), 'fixed';

  -- Removing an invitation stops nobody who has joined. Switched off, everyone may sign up again.
  perform pg_temp.act('admin');
  perform public.ops_remove_pilot_number((select id from public.pilot_numbers where name = 'Asha'), 'Asked to leave');
  perform public.ops_save_pilot(a, false, '[]', 'Pilot is over');
  execute 'reset role';
  perform pg_temp.act('in');
  assert public.portal_me() ->> 'next' = 'ready', 'member keeps access';
  execute 'reset role';
  perform pg_temp.act('out');
  assert pg_temp.hint_of('select public.portal_register_shipper(''Out Traders'', ''Salem'')') = 'ok', 'open again';
  execute 'reset role';
end $$;
select 'pilot tests passed' as result;
rollback;
