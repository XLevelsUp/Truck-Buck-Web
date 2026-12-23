-- FR8 parity phase 8 tests: phone alerts. Proves: only registered people and the
-- browsers' own push services are accepted; nobody reads or switches off another
-- person's browser; alerts reach the right roles, never the person who acted, and
-- carry nothing private; each is claimed once and given up after three tries; and
-- nothing is queued while the setting is off. One transaction, rolled back.
-- Needs the mobile project's mobile_profiles.
begin;
select set_config('app.reason', 'push test', true);
insert into public.client_accounts (id, slug, name, is_sandbox) values ('000008aa-0000-4000-a000-000000000001', 'push-sandbox', 'Push sandbox', true);
insert into public.settings (client_account_id, key, value) values ('000008aa-0000-4000-a000-000000000001', 'push', '{"enabled": true}')
on conflict (client_account_id, key) do update set value = excluded.value;
insert into public.shippers (id, client_account_id, name) values ('000008ad-0000-4000-a000-000000000001', '000008aa-0000-4000-a000-000000000001', 'Push Co');
insert into public.transporters (id, client_account_id, name, status) values ('000008af-0000-4000-a000-000000000001', '000008aa-0000-4000-a000-000000000001', 'Push Carriers', 'documents_pending');
select set_config('app.transporter_status', 'on', true);
update public.transporters set status = 'active' where id = '000008af-0000-4000-a000-000000000001';
select set_config('app.transporter_status', 'off', true);
insert into auth.users (id, phone, aud, role, instance_id)
select ('000008ab-0000-4000-a000-00000000000' || n)::uuid, '+91980000009' || n, 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000' from generate_series(1, 5) n;
insert into public.mobile_profiles (user_id, phone_e164, full_name, roles, signup_source, status)
select ('000008ab-0000-4000-a000-00000000000' || n)::uuid, '+91980000009' || n, 'Push ' || n, array[case when n = 4 then 'transporter' else 'shipper' end], 'app', 'active' from generate_series(1, 5) n;
insert into public.portal_memberships (client_account_id, user_id, shipper_id, role) values
  ('000008aa-0000-4000-a000-000000000001', '000008ab-0000-4000-a000-000000000001', '000008ad-0000-4000-a000-000000000001', 'owner'),
  ('000008aa-0000-4000-a000-000000000001', '000008ab-0000-4000-a000-000000000002', '000008ad-0000-4000-a000-000000000001', 'accounts'),
  ('000008aa-0000-4000-a000-000000000001', '000008ab-0000-4000-a000-000000000003', '000008ad-0000-4000-a000-000000000001', 'booker');
insert into public.transporter_portal_access (client_account_id, transporter_id, phone_e164, user_id)
values ('000008aa-0000-4000-a000-000000000001', '000008af-0000-4000-a000-000000000001', '+919800000094', '000008ab-0000-4000-a000-000000000004');
create function pg_temp.act(n int) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', case when n is null then '' else json_build_object('sub', '000008ab-0000-4000-a000-00000000000' || n,
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text end, true);
  if n is not null then execute 'set local role authenticated'; end if;
end $$;
create function pg_temp.hint_of(p_sql text) returns text language plpgsql as $$
declare h text; s text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics h = pg_exception_hint, s = returned_sqlstate;
  return case when h ~ '^[a-z_]+$' then h else s end;
end $$;
create function pg_temp.save(p_url text) returns text language sql as $$
  select pg_temp.hint_of(format('select public.portal_save_device(%L, %L, %L)', p_url, repeat('A', 87), repeat('B', 22)));
$$;
create function pg_temp.move(p_b uuid, p_to text) returns void language plpgsql as $$
begin
  perform set_config('app.booking_transition', 'on', true);
  update public.bookings set status = p_to, status_reason = 'push test' where id = p_b;
  perform set_config('app.booking_transition', 'off', true);
end $$;
do $$
declare
  a constant uuid := '000008aa-0000-4000-a000-000000000001';
  u constant text := 'https://fcm.googleapis.com/fcm/send/push-test-';
  b uuid; r text; v jsonb; n int; i int;
begin
  perform pg_temp.act(5);
  assert pg_temp.save(u || 'x') = 'not_registered', 'no company yet';
  perform pg_temp.act(1);
  assert pg_temp.save('https://evil.example/push') = 'invalid_device', 'other host';
  assert pg_temp.save('https://fcm.googleapis.com.evil.example/x') = 'invalid_device', 'lookalike host';
  assert pg_temp.save('https://fcm.googleapis.com@evil.example/x') = 'invalid_device', 'userinfo host';
  assert pg_temp.save('http://fcm.googleapis.com/x') = 'invalid_device', 'http';
  assert pg_temp.save('https://wns2-pn1p.notify.windows.com/w/?token=abc') = 'ok', 'edge';
  for i in 1..6 loop assert pg_temp.save(u || '1-' || i) = 'ok', 'chrome'; end loop;
  assert pg_temp.hint_of('select count(*) from public.portal_devices') = '42501', 'no direct reads';
  assert pg_temp.hint_of('select count(*) from public.push_messages') = '42501', 'no direct reads of messages';
  assert pg_temp.hint_of('select public.svc_claim_push(1)') = '42501', 'users cannot claim';
  assert pg_temp.hint_of('select public.svc_finish_push(null, null)') = '42501', 'users cannot finish';
  perform pg_temp.act(2); assert pg_temp.save(u || '2') = 'ok', 'accounts';
  perform pg_temp.act(null);
  select endpoint into r from public.portal_devices where user_id = '000008ab-0000-4000-a000-000000000001' order by endpoint limit 1;
  perform pg_temp.act(2);
  assert not public.portal_has_device(r), 'not mine';
  perform public.portal_remove_device(r);
  perform pg_temp.act(1); assert public.portal_has_device(r), 'another person cannot switch mine off';
  perform pg_temp.act(3); assert pg_temp.save(u || '3') = 'ok', 'booker';
  perform pg_temp.act(4); assert pg_temp.save(u || '4') = 'ok', 'truck owner';
  perform pg_temp.act(null);
  assert (select count(*) from public.portal_devices where user_id = '000008ab-0000-4000-a000-000000000001') = 5, 'five browsers';

  perform set_config('app.booking_transition', 'on', true);
  insert into public.bookings (client_account_id, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise, status)
  values (a, '000008ad-0000-4000-a000-000000000001', 'mcv-20ft', now(), 1234500, 'requested') returning id, ref into b, r;
  perform set_config('app.booking_transition', 'off', true);
  perform pg_temp.move(b, 'confirmed');
  assert (select array_agg(right(user_id::text, 1) order by user_id) from public.push_messages where title = r) = array['1', '3'], 'owner and booker told';
  assert (select bool_and(link = '/bookings/' || r and body = 'Your booking is confirmed.') from public.push_messages where title = r), 'text and link';
  insert into public.booking_offers (client_account_id, booking_id, transporter_id, offered_rate_paise, channel, expires_at)
  values (a, b, '000008af-0000-4000-a000-000000000001', 1000000, 'whatsapp', now() + interval '1 hour');
  assert (select count(*) from public.push_messages where link = '/loads' and user_id = '000008ab-0000-4000-a000-000000000004') = 1, 'offer alert';
  perform set_config('request.jwt.claims', json_build_object('sub', '000008ab-0000-4000-a000-000000000001')::text, true);
  perform pg_temp.move(b, 'cancelled');
  perform set_config('request.jwt.claims', '', true);
  assert (select array_agg(right(user_id::text, 1)) from public.push_messages where title = r and body like '%cancelled%') = array['3'], 'not the actor';
  assert not exists (select 1 from public.push_messages where body ~ '12,?345|1234500|Push Co|98000'), 'nothing private';

  select count(*) into n from public.push_messages m where m.user_id::text like '000008ab%';
  v := public.svc_claim_push(200);
  assert (select count(*) from jsonb_array_elements(v) x where x ->> 'title' in (r, 'New load for you')) = n, 'all claimed';
  assert public.svc_claim_push(200) = '[]'::jsonb, 'not claimed twice';
  perform public.svc_finish_push(array(select m.id from public.push_messages m where m.link = '/loads'), array[u || '3']);
  assert not exists (select 1 from public.portal_devices where endpoint = u || '3'), 'gone browser forgotten';
  update public.push_messages set claimed_at = now() - interval '6 minutes' where status = 'sending';
  assert jsonb_array_length(public.svc_claim_push(200)) = n - 1, 'unfinished ones again';
  update public.push_messages set claimed_at = now() - interval '6 minutes', attempts = 3 where status = 'sending';
  assert public.svc_claim_push(200) = '[]'::jsonb, 'three tries';
  assert (select bool_and(status = 'failed') from public.push_messages where link <> '/loads'), 'given up';

  update public.settings set value = '{"enabled": false}' where client_account_id = a and key = 'push';
  select count(*) into n from public.push_messages;
  perform set_config('app.booking_transition', 'on', true);
  insert into public.bookings (client_account_id, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise, status)
  values (a, '000008ad-0000-4000-a000-000000000001', 'mcv-20ft', now(), 1234500, 'requested') returning id into b;
  perform pg_temp.move(b, 'confirmed');
  assert (select count(*) from public.push_messages) = n, 'off means off';
end $$;
select 'push tests passed' as result;
rollback;
