-- Phase 7 F6 tests: notification rules, SMS fallback, quiet hours, templates
-- switched off. One transaction, rolled back.

begin;

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('0000008a-0000-4000-a000-000000000001', 'ntf-a', 'Rules A', true);
create temporary table nr_users (user_id uuid, staff_id uuid, role_key text) on commit drop;
insert into nr_users values
  ('0000008b-0000-4000-a000-000000000001', '0000008c-0000-4000-a000-000000000001', 'super_admin'),
  ('0000008b-0000-4000-a000-000000000002', '0000008c-0000-4000-a000-000000000002', 'ops_manager'),
  ('0000008b-0000-4000-a000-000000000003', '0000008c-0000-4000-a000-000000000003', 'shipper_agent');
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'nr-' || right(staff_id::text, 1) || '@ntf.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from nr_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, '0000008a-0000-4000-a000-000000000001', u.user_id, 'nr-' || right(u.staff_id::text, 1) || '@ntf.test',
  u.role_key, (select id from public.roles r where r.client_account_id = '0000008a-0000-4000-a000-000000000001' and r.key = u.role_key)
from nr_users u;
grant select on nr_users to authenticated;

insert into public.message_templates (client_account_id, key, channel, language, body, variables)
values ('0000008a-0000-4000-a000-000000000001', 'load_taken', 'whatsapp', 'en', 'Load {{ref}} is taken.', '{ref}'),
  ('0000008a-0000-4000-a000-000000000001', 'load_taken', 'sms', 'en', 'TruckBuck {{ref}} is taken.', '{ref}');
insert into public.notification_rules (id, client_account_id, template_key, party_type, channels, urgent)
values ('0000008d-0000-4000-a000-000000000001', '0000008a-0000-4000-a000-000000000001', 'load_taken', 'transporter',
  'whatsapp_then_sms', true);
insert into public.transporters (id, client_account_id, name) values
  ('0000008e-0000-4000-a000-000000000001', '0000008a-0000-4000-a000-000000000001', 'Says Yes'),
  ('0000008e-0000-4000-a000-000000000002', '0000008a-0000-4000-a000-000000000001', 'Says No');
insert into public.transporter_contacts (client_account_id, transporter_id, name, phone_e164, whatsapp_opt_in, is_primary) values
  ('0000008a-0000-4000-a000-000000000001', '0000008e-0000-4000-a000-000000000001', 'Yes', '+917000000801', true, true),
  ('0000008a-0000-4000-a000-000000000001', '0000008e-0000-4000-a000-000000000002', 'No', '+917000000802', false, true);

create function pg_temp.nr_as(p_staff text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from nr_users where staff_id = ('0000008c-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.nr_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
/** Queues "load taken" to a transporter (1 agreed to WhatsApp, 2 did not). */
create function pg_temp.nr_send(p_to text) returns public.interactions language plpgsql as $$
declare
  v public.interactions;
begin
  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, template_key, variables, delivery_status)
  values ('0000008a-0000-4000-a000-000000000001', 'whatsapp', 'outbound', 'transporter',
    ('0000008e-0000-4000-a000-00000000000' || p_to)::uuid, 'load_taken', '{"ref":"TB-1"}', 'queued')
  returning * into v;
  return v;
end $$;

do $$
declare
  a constant uuid := '0000008a-0000-4000-a000-000000000001';
  rule constant uuid := '0000008d-0000-4000-a000-000000000001';
  m public.interactions; s public.interactions; n integer;
  at constant text := '2026-12-15 %s Asia/Kolkata';
begin
  perform set_config('app.reason', 'rules test', true);

  -- The shipped defaults make sense: every fallback has its SMS text, in order of its values.
  assert not exists (select 1 from public.notification_rules r where r.channels <> 'whatsapp'
    and app.template_status(r.client_account_id, r.template_key, 'sms', 'en') is null), 'fallbacks have a text';
  assert not exists (select 1 from public.message_templates t where t.channel = 'sms' and app.template_known_variables(t.key) is not null
    and not (t.variables <@ app.template_known_variables(t.key) and char_length(t.body) <= 160)), 'SMS texts are valid';

  -- Quiet hours.
  assert app.quiet_until(a, now()) is null, 'no setting, no quiet hours';
  insert into public.settings (client_account_id, key, value) values (a, 'quiet_hours', '{"start":"21:00","end":"08:00"}');
  assert app.quiet_until(a, format(at, '22:30')::timestamptz) = '2026-12-16 08:00 Asia/Kolkata'::timestamptz, 'evening waits for tomorrow';
  assert app.quiet_until(a, format(at, '06:00')::timestamptz) = format(at, '08:00')::timestamptz, 'early morning waits for today';
  assert app.quiet_until(a, format(at, '08:00')::timestamptz) is null and app.quiet_until(a, format(at, '20:59')::timestamptz) is null, 'day time';
  update public.settings set value = '"late"' where client_account_id = a and key = 'quiet_hours';
  assert app.quiet_until(a, now()) is null, 'a broken setting stops nothing';
  update public.settings set value = '{"start":"00:00","end":"23:59:59"}' where client_account_id = a and key = 'quiet_hours';
  m := pg_temp.nr_send('1');
  assert m.delivery_status = 'queued' and m.next_attempt_at <= now(), 'urgent goes at once';
  update public.notification_rules set urgent = false where id = rule;
  m := pg_temp.nr_send('1');
  assert m.delivery_status = 'queued' and m.next_attempt_at > now() and m.last_error like 'Quiet hours%', 'the rest waits';
  assert not exists (select 1 from public.svc_claim_outbox(100) c where c.id = m.id), 'the sender leaves it';
  update public.notification_rules set urgent = true where id = rule;

  -- No WhatsApp consent: by SMS when the rule says so, else held.
  m := pg_temp.nr_send('2');
  assert m.channel = 'sms' and m.delivery_status = 'queued', 'SMS instead';
  assert (select c.body = 'TruckBuck TB-1 is taken.' and c.to_e164 = '+917000000802' from public.svc_claim_outbox(1, m.id) c), 'the SMS text';
  update public.notification_rules set channels = 'whatsapp' where id = rule;
  m := pg_temp.nr_send('2');
  assert m.delivery_status = 'held' and m.last_error like 'No WhatsApp consent%', 'held';
  update public.notification_rules set channels = 'sms' where id = rule;
  assert (pg_temp.nr_send('1')).channel = 'sms', 'SMS only';
  update public.notification_rules set channels = 'whatsapp_then_sms' where id = rule;

  -- WhatsApp fails for good: one SMS copy, and a task only when that fails too.
  m := pg_temp.nr_send('1');
  assert m.channel = 'whatsapp', 'WhatsApp first';
  for n in 1..3 loop
    update public.interactions set claimed_at = null, next_attempt_at = now() where id = m.id;
    perform public.svc_claim_outbox(1, m.id);
    perform public.svc_record_send_result(m.id, 'failed', 'mock', null, 'down');
  end loop;
  select * into s from public.interactions where fallback_for = m.id;
  assert s.channel = 'sms' and s.delivery_status = 'queued' and s.recipient_id = m.recipient_id, 'SMS copy queued';
  assert not exists (select 1 from public.tasks where related_id = m.id), 'nobody is bothered yet';
  assert not app.queue_sms_fallback(m.id), 'only once';
  for n in 1..3 loop
    update public.interactions set claimed_at = null, next_attempt_at = now() where id = s.id;
    perform public.svc_claim_outbox(1, s.id);
    perform public.svc_record_send_result(s.id, 'failed', 'mock', null, 'down');
  end loop;
  assert (select count(*) from public.tasks where related_id = s.id) = 1, 'now a person';
  m := pg_temp.nr_send('1');
  update public.interactions set delivery_status = 'sent', provider = 'mock', provider_ref = 'nr-1' where id = m.id;
  assert public.svc_update_delivery_status('mock', 'nr-1', 'failed') = 'failed', 'reported later';
  assert exists (select 1 from public.interactions where fallback_for = m.id), 'SMS then too';

  -- A real company's SMS text must be approved first.
  update public.client_accounts set is_sandbox = false where id = a;
  assert (pg_temp.nr_send('2')).delivery_status = 'held', 'a draft is not enough';
  update public.message_templates set status = 'approved', provider_template = 'DLT1' where client_account_id = a and channel = 'sms';
  assert (pg_temp.nr_send('2')).channel = 'sms', 'approved';

  -- A real company's message is never "sent" by the mock, which sends nothing.
  m := pg_temp.nr_send('1');
  perform public.svc_claim_outbox(1, m.id);
  assert public.svc_record_send_result(m.id, 'sent', 'mock', 'x') = 'held', 'the mock never sends for a real account';
  assert (select last_error like 'Not sent: no WhatsApp provider%' and sent_at is null from public.interactions where id = m.id), 'and says so';
  m := pg_temp.nr_send('1');
  perform public.svc_claim_outbox(1, m.id);
  assert public.svc_record_send_result(m.id, 'sent', 'meta', 'y') = 'sent', 'a real provider does';

  -- Templates and rules switched off.
  update public.message_templates set status = 'disabled' where client_account_id = a and channel = 'whatsapp';
  m := pg_temp.nr_send('1');
  assert m.delivery_status = 'held' and m.last_error = 'This template is switched off', 'template off';
  update public.message_templates set status = 'approved' where client_account_id = a and channel = 'whatsapp';
  update public.notification_rules set enabled = false where id = rule;
  m := pg_temp.nr_send('1');
  assert m.delivery_status = 'cancelled' and m.last_error like 'Switched off%', 'rule off';

  -- Who changes rules.
  perform pg_temp.nr_as('3');
  assert pg_temp.nr_err(format('select * from public.ops_notification_rules(%L)', a)) = 'You cannot see settings', 'agents do not see them';
  perform pg_temp.nr_as('2');
  assert (select whatsapp_status || '|' || sms_status from public.ops_notification_rules(a)) = 'approved|approved', 'managers read';
  assert pg_temp.nr_err(format('select public.ops_save_notification_rule(%L, true, ''sms'', true, ''because'')', rule)) = 'Rule not found', 'but do not change';
  perform pg_temp.nr_as('1');
  assert pg_temp.nr_err(format('update public.notification_rules set enabled = true where id = %L', rule)) like 'permission denied%', 'no direct write';
  assert pg_temp.nr_err(format('select public.ops_save_notification_rule(%L, true, ''sms'', true, '''')', rule)) = 'A reason is required', 'reason';
  assert pg_temp.nr_err(format('select public.ops_save_notification_rule(%L, true, ''fax'', true, ''because'')', rule)) = 'Choose how it is sent', 'channels';
  perform public.ops_save_notification_rule(rule, true, 'whatsapp', false, 'Fewer SMS');
  reset role;
  assert (select enabled and channels = 'whatsapp' and not urgent from public.notification_rules where id = rule), 'saved';
  assert exists (select 1 from audit.log where row_id = rule::text and reason = 'Fewer SMS'), 'audited';
  delete from public.message_templates where client_account_id = a and channel = 'sms';
  perform pg_temp.nr_as('1');
  assert pg_temp.nr_err(format('select public.ops_save_notification_rule(%L, true, ''sms'', true, ''because'')', rule)) like 'Write an English SMS text%', 'a text is needed';
end;
$$;

rollback;
