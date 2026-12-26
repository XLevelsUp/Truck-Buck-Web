-- Phase 7 F5 tests: calls. One transaction, rolled back.
--   An agent needs a number, one call at a time, an outcome before the next;
--   numbers never reach staff; provider events are safe to repeat; incoming
--   calls find the contact and the right agent; missed calls wait to be called
--   back; recordings need interactions.listen and are audited.

begin;

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('0000007a-0000-4000-a000-000000000001', 'tel-a', 'Calls A', true),
  ('0000007a-0000-4000-a000-000000000002', 'tel-b', 'Calls B', true);
create temporary table tl_users (user_id uuid, staff_id uuid, account uuid, role_key text, langs text[]) on commit drop;
insert into tl_users values
  ('0000007b-0000-4000-a000-000000000001', '0000007c-0000-4000-a000-000000000001', '0000007a-0000-4000-a000-000000000001', 'shipper_agent', '{en,hi}'),
  ('0000007b-0000-4000-a000-000000000002', '0000007c-0000-4000-a000-000000000002', '0000007a-0000-4000-a000-000000000001', 'dispatch_agent', '{ta}'),
  ('0000007b-0000-4000-a000-000000000003', '0000007c-0000-4000-a000-000000000003', '0000007a-0000-4000-a000-000000000001', 'ops_manager', '{}'),
  ('0000007b-0000-4000-a000-000000000004', '0000007c-0000-4000-a000-000000000004', '0000007a-0000-4000-a000-000000000001', 'qa_auditor', '{}'),
  ('0000007b-0000-4000-a000-000000000005', '0000007c-0000-4000-a000-000000000005', '0000007a-0000-4000-a000-000000000002', 'super_admin', '{}');
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'tl-' || right(staff_id::text, 1) || '@tel.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from tl_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id, languages)
select u.staff_id, u.account, u.user_id, 'tl-' || right(u.staff_id::text, 1) || '@tel.test', u.role_key,
  (select id from public.roles r where r.client_account_id = u.account and r.key = u.role_key), u.langs
from tl_users u;
grant select on tl_users to authenticated;

insert into public.settings (client_account_id, key, value) values ('0000007a-0000-4000-a000-000000000001',
  'call_dispositions', '[{"key":"booked","label":"Booked"},{"key":"callback","label":"Call back"}]')
on conflict (client_account_id, key) do update set value = excluded.value;
insert into public.shippers (id, client_account_id, name)
values ('0000007d-0000-4000-a000-000000000001', '0000007a-0000-4000-a000-000000000001', 'Tel Shipper');
insert into public.shipper_contacts (id, client_account_id, shipper_id, name, phone_e164, is_primary, preferred_language)
values ('0000007d-0000-4000-a000-000000000002', '0000007a-0000-4000-a000-000000000001',
  '0000007d-0000-4000-a000-000000000001', 'Asha', '+917000000701', true, 'hi');
insert into public.transporters (id, client_account_id, name)
values ('0000007d-0000-4000-a000-000000000003', '0000007a-0000-4000-a000-000000000001', 'Tel Transporter');
insert into public.transporter_contacts (id, client_account_id, transporter_id, name, phone_e164, is_primary, preferred_language)
values ('0000007d-0000-4000-a000-000000000004', '0000007a-0000-4000-a000-000000000001',
  '0000007d-0000-4000-a000-000000000003', 'Murugan', '+917000000702', true, 'ta');

insert into public.drivers (id, client_account_id, transporter_id, name, phone_e164)
values ('0000007d-0000-4000-a000-000000000009', '0000007a-0000-4000-a000-000000000001',
  '0000007d-0000-4000-a000-000000000003', 'Tel Driver', '+917000000703');
insert into public.bookings (id, client_account_id, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise,
  driver_id, transporter_id)
select '0000007d-0000-4000-a000-00000000000a', '0000007a-0000-4000-a000-000000000001',
  '0000007d-0000-4000-a000-000000000001', slug, now(), 100000, '0000007d-0000-4000-a000-000000000009',
  '0000007d-0000-4000-a000-000000000003' from public.truck_types limit 1;

create function pg_temp.tl_as(p_staff text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from tl_users where staff_id = ('0000007c-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.tl_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;

do $$
declare
  a constant uuid := '0000007a-0000-4000-a000-000000000001';
  shipper constant uuid := '0000007d-0000-4000-a000-000000000001';
  transporter constant uuid := '0000007d-0000-4000-a000-000000000003';
  s1 constant uuid := '0000007c-0000-4000-a000-000000000001';
  s2 constant uuid := '0000007c-0000-4000-a000-000000000002';
  start_shipper constant text := format('select public.ops_start_call(''shipper'', %L)', shipper);
  c uuid; c2 uuid; r record; j jsonb;
begin
  -- Who may play recordings.
  assert (select array_agg(ro.key order by ro.key) from public.role_permissions rp join public.roles ro on ro.id = rp.role_id
    where ro.client_account_id = a and rp.permission_key = 'interactions.listen')
    = array['ops_manager', 'qa_auditor', 'super_admin', 'team_lead'], 'who can listen';

  -- Agents' phones: only staff managers set them, shown masked.
  perform pg_temp.tl_as('1');
  assert pg_temp.tl_err(start_shipper) like 'Your phone number is not set up%', 'a number is needed';
  assert pg_temp.tl_err(format('select public.ops_set_agent_phone(%L, ''9000000701'')', s1)) = 'Staff member not found', 'agents cannot set it';
  assert pg_temp.tl_err('select * from private.staff_phones') like 'permission denied%', 'numbers are private';
  perform pg_temp.tl_as('3');
  perform public.ops_set_agent_phone(s1, '70000 00711');
  perform public.ops_set_agent_phone(s2, '+917000000712');
  assert pg_temp.tl_err(format('select public.ops_set_agent_phone(%L, ''7000000711'')', s2)) = 'Another staff member has this number', 'unique';
  assert pg_temp.tl_err(format('select public.ops_set_agent_phone(%L, ''12345'')', s2)) = 'Enter a 10-digit number', 'format';
  assert (select phone_masked from public.ops_agent_phones(a) where staff_id = s1) = '+91 •••••• 0711', 'masked';
  perform pg_temp.tl_as('1');
  assert (select count(*) from public.ops_agent_phones(a)) = 0, 'agents do not see them';

  -- One call at a time; nobody writes the table; numbers stay private.
  c := public.ops_start_call('shipper', shipper);
  assert pg_temp.tl_err(start_shipper) = 'You are already on a call', 'one at a time';
  assert pg_temp.tl_err(format('update public.call_sessions set state = ''ended'' where id = %L', c)) like 'permission denied%', 'no direct update';
  assert pg_temp.tl_err('select from_e164 from public.call_sessions') like 'permission denied%', 'caller number hidden';
  assert pg_temp.tl_err(format('select * from public.svc_call_to_place(%L, ''mock'')', c)) like 'permission denied%', 'service only';
  assert pg_temp.tl_err(format('select public.svc_call_event(''ended'', %L)', c)) like 'permission denied%', 'service only';
  assert public.ops_can_end_call(c), 'my call';
  j := public.ops_my_call(a);
  assert j ->> 'party_name' = 'Tel Shipper' and j ->> 'contact_name' = 'Asha' and j ->> 'state' = 'starting', 'call bar';
  assert j::text not like '%7000000701%', 'no raw number';
  assert pg_temp.tl_err(format('select public.ops_set_call_disposition(%L, ''booked'')', c)) = 'The call is still going', 'not yet';
  perform pg_temp.tl_as('2');
  assert not public.ops_can_end_call(c), 'not a colleague''s call';

  -- Provider events, with repeats.
  reset role;
  select * into r from public.svc_call_to_place(c, 'mock');
  assert r.agent_e164 = '+917000000711' and r.customer_e164 = '+917000000701', 'both numbers, server side';
  assert not exists (select 1 from public.svc_call_to_place(c, 'mock')), 'placed once';
  perform public.svc_call_event('placed', c, 'mock', 'ref-1');
  assert public.svc_call_event('answered', null, 'mock', 'ref-1') = 'answered', 'found by reference';
  update public.call_sessions set started_at = now() - interval '100 seconds', answered_at = now() - interval '90 seconds' where id = c;
  assert public.svc_call_event('ended', c) = 'ended', 'ended';
  assert public.svc_call_event('answered', c) = 'ended', 'late events change nothing';
  assert public.svc_call_event('ended', null, 'mock', 'no-such') is null, 'unknown call';
  assert (select duration_seconds from public.interactions i join public.call_sessions s on s.interaction_id = i.id where s.id = c) = 90, 'duration';

  -- The outcome gate.
  perform pg_temp.tl_as('1');
  assert pg_temp.tl_err(start_shipper) = 'Choose an outcome for your last call first', 'gate';
  assert pg_temp.tl_err(format('select public.ops_set_call_disposition(%L, ''nonsense'')', c)) = 'Choose an outcome', 'known outcomes';
  assert pg_temp.tl_err(format('select public.ops_set_call_disposition(%L, ''callback'')', c)) = 'Choose when to call back', 'time needed';
  perform pg_temp.tl_as('2');
  assert pg_temp.tl_err(format('select public.ops_set_call_disposition(%L, ''booked'')', c)) = 'Call not found', 'own calls';
  perform pg_temp.tl_as('1');
  perform public.ops_set_call_disposition(c, 'callback', 'Wants a rate', null, now() + interval '1 hour');
  assert public.ops_my_call(a) is null, 'nothing open';
  assert (select count(*) from public.ops_calls(a, 'callback')) = 1, 'waits in To call back';
  assert (select note from public.ops_calls(a, 'mine')) = 'Wants a rate', 'note kept';
  c2 := public.ops_start_call('shipper', shipper);
  assert (select count(*) from public.ops_calls(a, 'callback')) = 0, 'calling them clears it';

  -- A call that could not be placed needs no outcome; a lost one does not block.
  reset role;
  perform public.svc_call_event('ended', c2, p_reason => 'failed');
  perform pg_temp.tl_as('1');
  c2 := public.ops_start_call('shipper', shipper);
  reset role;
  update public.call_sessions set started_at = now() - interval '4 minutes' where id = c2;
  perform pg_temp.tl_as('1');
  assert public.ops_my_call(a) is null, 'expired after three minutes of ringing';

  -- Incoming: matched to the contact, language and desk decide the agent.
  reset role;
  insert into public.agent_presence (staff_id, client_account_id, status) values (s1, a, 'available'), (s2, a, 'available')
  on conflict (staff_id) do update set status = 'available';
  j := public.svc_call_incoming('mock', 'in-1', '917000000702');
  assert j ->> 'agent_e164' = '+917000000712', 'Tamil transporter goes to the Tamil dispatcher';
  assert (public.svc_call_incoming('mock', 'in-1', '917000000702') ->> 'duplicate')::boolean, 'repeat ignored';
  assert public.svc_call_incoming('mock', 'in-2', '917000000701') ->> 'agent_e164' = '+917000000711', 'shipper to the shipper desk';
  perform pg_temp.tl_as('2');
  assert public.ops_my_call(a) ->> 'direction' = 'inbound' and public.ops_my_call(a) ->> 'party_name' = 'Tel Transporter', 'screen-pop';
  reset role;
  j := public.svc_call_incoming('mock', 'in-3', '917000000799', null, '7000000711');
  assert (select from_e164 = '+917000000799' and target_id is null and staff_id = s1 and client_account_id = a
    from public.call_sessions where id = (j ->> 'call_id')::uuid), 'unknown caller, agent chosen by the provider';

  -- Missed: no outcome needed, agent told, waits to be called back.
  perform public.svc_call_event('ended', null, 'mock', 'in-1');
  assert (select disposition from public.call_sessions where provider_ref = 'in-1') = 'missed', 'missed';
  assert exists (select 1 from public.notifications where recipient_id = s2 and title = 'Missed call' and body = 'Tel Transporter'), 'told';
  perform pg_temp.tl_as('2');
  assert public.ops_my_call(a) is null and (select count(*) from public.ops_calls(a, 'callback') where party_id = transporter) = 1, 'to call back';

  -- From the trip panel: rings the booking's driver and links the booking.
  perform pg_temp.tl_as('2');
  perform public.ops_start_call('trip', '0000007d-0000-4000-a000-00000000000a');
  j := public.ops_my_call(a);
  assert j ->> 'party_name' = 'Tel Driver' and j ->> 'booking_id' = '0000007d-0000-4000-a000-00000000000a', 'trip driver';

  -- Recordings.
  reset role;
  perform public.svc_call_event('recording', c, p_recording_path => 'kyc-documents/x.pdf');
  assert (select recording_path from public.interactions i join public.call_sessions s on s.interaction_id = i.id where s.id = c) is null, 'only our bucket';
  perform public.svc_call_event('recording', c, p_recording_path => 'call-recordings/a/1.mp3');
  perform pg_temp.tl_as('1');
  assert pg_temp.tl_err(format('select * from public.ops_call_recording_access(%L)', c)) like 'Not found or you cannot play%', 'agents cannot listen';
  perform pg_temp.tl_as('4');
  assert (select bucket || '|' || storage_path from public.ops_call_recording_access(c)) = 'call-recordings|a/1.mp3', 'QA can';
  assert pg_temp.tl_err(start_shipper) like 'No number to call%', 'QA cannot call';
  perform pg_temp.tl_as('5');
  assert pg_temp.tl_err(format('select * from public.ops_calls(%L)', a)) = 'You cannot see calls', 'other company';
  assert (select count(*) from public.call_sessions where client_account_id = a) = 0, 'RLS';
  assert pg_temp.tl_err(start_shipper) like 'No number to call%', 'other company cannot call';
  reset role;
  assert exists (select 1 from audit.log l join public.call_sessions s on s.interaction_id::text = l.row_id
    where s.id = c and l.action = 'REVEAL' and l.reason = 'Played a call recording'), 'audited';
  assert not exists (select 1 from audit.log where table_name = 'call_sessions' and (after ->> 'from_e164' = '+917000000799')), 'audit masks the number';
end;
$$;

rollback;
