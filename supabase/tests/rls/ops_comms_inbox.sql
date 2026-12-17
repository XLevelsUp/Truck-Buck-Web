-- Phase 7 F3 tests: the shared inbox. One transaction, rolled back.
--   Automatic threads stay out of the inbox; take, hand over, release and
--   close follow the ownership rules; the 24-hour window is enforced on send
--   and on retry; templates need approval outside the sandbox and all their
--   values; replies to unknown senders reach the sender function only; QA
--   reads but cannot act; another account sees nothing.

begin;

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('0000008a-0000-4000-a000-000000000001', 'inbox-a', 'Inbox A', true),
  ('0000008a-0000-4000-a000-000000000002', 'inbox-b', 'Inbox B', true);
insert into public.message_templates (client_account_id, key, channel, language, body, variables, status) values
  ('0000008a-0000-4000-a000-000000000001', 'hello_again', 'whatsapp', 'en', 'Hello {{name}}, about {{topic}}.', array['name', 'topic'], 'draft');

create temporary table ib_users (user_id uuid, staff_id uuid, account uuid, role_key text) on commit drop;
insert into ib_users values
  ('0000008b-0000-4000-a000-000000000001', '0000008c-0000-4000-a000-000000000001', '0000008a-0000-4000-a000-000000000001', 'dispatch_agent'),
  ('0000008b-0000-4000-a000-000000000002', '0000008c-0000-4000-a000-000000000002', '0000008a-0000-4000-a000-000000000001', 'shipper_agent'),
  ('0000008b-0000-4000-a000-000000000003', '0000008c-0000-4000-a000-000000000003', '0000008a-0000-4000-a000-000000000001', 'qa_auditor'),
  ('0000008b-0000-4000-a000-000000000004', '0000008c-0000-4000-a000-000000000004', '0000008a-0000-4000-a000-000000000001', 'team_lead'),
  ('0000008b-0000-4000-a000-000000000005', '0000008c-0000-4000-a000-000000000005', '0000008a-0000-4000-a000-000000000002', 'team_lead');
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'ib-' || right(staff_id::text, 1) || '@inbox.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from ib_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, u.account, u.user_id, 'ib-' || right(u.staff_id::text, 1) || '@inbox.test', u.role_key,
  (select id from public.roles r where r.client_account_id = u.account and r.key = u.role_key)
from ib_users u;
grant select on ib_users to authenticated;

create function pg_temp.ib_as(p_staff text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from ib_users where staff_id = ('0000008c-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
/** Runs a statement as the current role and returns the error it raises. */
create function pg_temp.ib_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;

select set_config('app.reason', 'inbox test data', true);
insert into public.shippers (id, client_account_id, name) values
  ('0000008d-0000-4000-a000-000000000001', '0000008a-0000-4000-a000-000000000001', 'Inbox Mills');
insert into public.shipper_contacts (client_account_id, shipper_id, name, phone_e164, whatsapp_opt_in, is_primary, preferred_language) values
  ('0000008a-0000-4000-a000-000000000001', '0000008d-0000-4000-a000-000000000001', 'Priya', '+919000080001', false, true, 'ta');
insert into private.whatsapp_numbers values ('pn-inbox', '0000008a-0000-4000-a000-000000000001', 'test');

do $$
declare
  a constant uuid := '0000008a-0000-4000-a000-000000000001';
  s1 constant uuid := '0000008c-0000-4000-a000-000000000001';
  s2 constant uuid := '0000008c-0000-4000-a000-000000000002';
  s3 constant uuid := '0000008c-0000-4000-a000-000000000003';
  c1 uuid; c2 uuid; c3 uuid; r jsonb; v record; m uuid;
begin
  -- Two messages that need a person: a known shipper, and a stranger.
  c1 := (public.svc_ingest_whatsapp('mock', 'pn-inbox', '919000080001', 'ib-1', 'Where is my truck?',
    null, null, now() - interval '20 minutes') ->> 'conversation_id')::uuid;
  c2 := (public.svc_ingest_whatsapp('mock', 'pn-inbox', '919811155566', 'ib-2', 'Need a truck') ->> 'conversation_id')::uuid;
  -- A thread the system dealt with alone.
  insert into public.conversations (client_account_id, party_type, contact_key, from_masked)
  values (a, 'driver', 'auto', 'x') returning id into c3;
  assert (select status from public.conversations where id = c3) = 'closed', 'automatic threads start closed';

  perform pg_temp.ib_as('1');
  assert (select count(*) from public.ops_inbox(a, 'unassigned')) = 2, 'two waiting';
  select * into v from public.ops_inbox(a, 'open') limit 1;
  assert v.id = c1 and v.party_name = 'Inbox Mills' and v.contact_name = 'Priya', 'longest wait first, with names';
  assert v.language = 'ta' and v.window_open and v.unread_count = 1 and v.reply_due_at < now(), 'language, window, overdue';
  assert (select count(*) from public.ops_inbox(a, 'open', p_language => 'ta')) = 1, 'language filter';
  assert (select count(*) from public.ops_inbox(a, 'open', 'unknown')) = 1, 'party filter';

  -- Reading clears the count; it keeps waiting until someone replies.
  perform public.ops_mark_conversation_read(c1);
  select * into v from public.ops_inbox(a, p_id => c1);
  assert v.unread_count = 0 and v.waiting_since is not null, 'read is not answered';

  -- Free text inside the window; replying takes the conversation.
  r := public.ops_send_message(c1, 'Reaching by 6 pm');
  assert r ->> 'status' = 'queued', 'queued without consent: they wrote to us first';
  m := (r ->> 'id')::uuid;
  select * into v from public.ops_inbox(a, p_id => c1);
  assert v.status = 'pending' and v.assigned_to = s1 and v.waiting_since is null, 'ours, waiting for them';
  assert (select count(*) from public.ops_conversation_messages(c1)) = 2, 'thread has both';
  assert (select body from public.ops_conversation_messages(c1) limit 1) = 'Reaching by 6 pm', 'newest first';
  assert pg_temp.ib_err(format('select public.ops_send_message(%L, %L)', c1, '  ')) = 'Write a message', 'empty refused';
  assert pg_temp.ib_err(format('select public.ops_send_message(%L, %L, p_media_path => %L)', c1, 'x', 'kyc-documents/a/b'))
    = 'Upload the attachment first', 'only uploaded attachments of this thread';

  -- Ownership.
  perform pg_temp.ib_as('2');
  assert pg_temp.ib_err(format('select public.ops_send_message(%L, %L)', c1, 'hi')) like 'Someone else is handling%', 'owned';
  assert pg_temp.ib_err(format('select public.ops_assign_conversation(%L, %L)', c1, s2)) like 'Someone else has%', 'cannot grab';
  assert pg_temp.ib_err(format('select public.ops_close_conversation(%L, %L)', c1, 'done')) like 'Someone else has%', 'cannot close';
  perform pg_temp.ib_as('1');
  assert pg_temp.ib_err(format('select public.ops_assign_conversation(%L, %L)', c1, s2)) = 'Give a reason', 'reason to hand over';
  assert pg_temp.ib_err(format('select public.ops_assign_conversation(%L, %L, %L)', c1, s3, 'shift over'))
    = 'That person cannot reply to messages', 'not to QA';
  perform public.ops_assign_conversation(c1, s2, 'Shift over');
  perform pg_temp.ib_as('4');
  perform public.ops_assign_conversation(c1, s1, 'Back to dispatch');
  assert (select count(*) from public.ops_inbox(a, 'mine')) = 0, 'not the lead''s';

  -- QA reads, cannot act; another account sees nothing.
  perform pg_temp.ib_as('3');
  assert (select count(*) from public.ops_conversation_messages(c1)) = 2, 'QA reads';
  assert pg_temp.ib_err(format('select public.ops_send_message(%L, %L)', c1, 'hi')) = 'Conversation not found', 'QA cannot send';
  assert pg_temp.ib_err(format('select public.ops_mark_conversation_read(%L)', c1)) = 'Conversation not found', 'QA leaves unread';
  perform pg_temp.ib_as('5');
  assert pg_temp.ib_err(format('select * from public.ops_inbox(%L)', a)) = 'You cannot see the inbox', 'other account';
  assert pg_temp.ib_err(format('select * from public.ops_conversation_messages(%L)', c1)) = 'Conversation not found', 'other thread';
  assert pg_temp.ib_err(format('select public.ops_conversation_context(%L)', c1)) = 'Conversation not found', 'other card';

  -- A reply to a stranger: only the sender function learns the number.
  perform pg_temp.ib_as('1');
  r := public.ops_send_message(c2, 'Which city?');
  execute 'reset role';
  select * into v from public.svc_claim_outbox(1, (r ->> 'id')::uuid);
  assert v.to_e164 = '+919811155566' and v.free_text and v.body = 'Which city?', 'sender gets the number and text';

  -- 25 hours later.
  update public.interactions set delivery_status = 'held' where id = m;
  update public.conversations set last_inbound_at = now() - interval '25 hours' where id in (c1, c2);
  perform pg_temp.ib_as('1');
  assert pg_temp.ib_err(format('select public.ops_send_message(%L, %L)', c1, 'hi')) like 'More than 24 hours%', 'window closed';
  assert public.ops_retry_message(m, 'try again') = 'held', 'retry re-checks the window';
  assert pg_temp.ib_err(format('select public.ops_send_message(%L, p_template_key => %L)', c1, 'hello_again'))
    like 'This template has no version%', 'no Tamil version';
  assert pg_temp.ib_err(format('select public.ops_send_message(%L, p_template_key => %L, p_language => %L, p_vars => %L)',
    c1, 'hello_again', 'en', '{"name":"Priya"}')) = 'Fill in "topic"', 'every value';
  r := public.ops_send_message(c1, p_template_key => 'hello_again', p_language => 'en', p_vars => '{"name":"Priya","topic":"your load"}');
  assert r ->> 'status' = 'held' and r ->> 'error' like 'No WhatsApp consent%', 'outside the window consent is needed';
  execute 'reset role';
  update public.shipper_contacts set whatsapp_opt_in = true where phone_e164 = '+919000080001';
  perform pg_temp.ib_as('1');
  r := public.ops_send_message(c1, p_template_key => 'hello_again', p_language => 'en', p_vars => '{"name":"Priya","topic":"your load"}');
  assert r ->> 'status' = 'queued', 'template with consent';
  assert (select body from public.ops_conversation_messages(c1) where id = (r ->> 'id')::uuid)
    = 'Hello Priya, about your load.', 'thread shows the filled text';
  execute 'reset role';
  update public.interactions set delivery_status = 'failed' where id = (r ->> 'id')::uuid;
  perform pg_temp.ib_as('1');
  assert public.ops_retry_message((r ->> 'id')::uuid, 'again') = 'queued', 'retry keeps the typed values';
  execute 'reset role';
  update public.client_accounts set is_sandbox = false where id = a;
  perform pg_temp.ib_as('1');
  assert pg_temp.ib_err(format('select public.ops_send_message(%L, p_template_key => %L, p_language => %L, p_vars => %L)',
    c1, 'hello_again', 'en', '{"name":"P","topic":"t"}')) = 'This template is not approved yet', 'drafts only in the sandbox';

  -- Close, then their next message reopens it.
  perform public.ops_close_conversation(c1, 'Resolved');
  execute 'reset role';
  perform public.svc_ingest_whatsapp('mock', 'pn-inbox', '919000080001', 'ib-3', 'One more thing');
  assert (select status = 'open' and closed_reason is null and assigned_to is null from public.conversations where id = c1), 'reopened';
end $$;

rollback;
