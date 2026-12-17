-- Phase 7 F3: the shared WhatsApp inbox.
--
-- 1. A conversation is 'open' (waiting for us), 'pending' (we replied, waiting
--    for them) or 'closed'. Threads the system handled on its own (a clear
--    ACCEPT, a driver's numbered reply) start closed, so the inbox holds only
--    what needs a person. The next message for a person reopens them.
-- 2. Console RPCs: the list with the reply deadline, the thread (every message
--    to and from that contact, automatic ones too), the party's open bookings,
--    take / assign / release, close, link to a booking, and send.
-- 3. The 24-hour rule, enforced here: free text and attachments only within
--    24 hours of their last message. Outside it only a template goes, and only
--    to a contact who agreed to WhatsApp. Checked when the agent sends and
--    again when a held message is retried.
-- 4. Only approved templates can be picked (the sandbox account may use
--    drafts, so flows can be tested before Meta approves them).
-- 5. Attachments agents send go to the private bucket `outbound-media`:
--    upload only, opened through document-url with an audited REVEAL.
--
-- Staff never see a raw number: replies to unknown senders are addressed
-- inside svc_claim_outbox, which only the service role can run.
--
-- Rollback: supabase/rollbacks/20261209090200_ops_comms_inbox.down.sql

-- ---------------------------------------------------------------------------
-- 1. Columns, settings, bucket, live updates.
-- ---------------------------------------------------------------------------
alter table public.interactions add column message_body text
  check (message_body is null or char_length(message_body) between 1 and 4096);
comment on column public.interactions.message_body is
  'Free text an agent wrote in the inbox (no template). Sent only inside the 24-hour window.';

alter table public.interactions drop constraint interactions_recipient_table_check;
alter table public.interactions add constraint interactions_recipient_table_check check (
  recipient_table is null or recipient_table in
    ('shipper_contacts', 'transporter_contacts', 'drivers', 'enquiries', 'conversations'));

create index interactions_recipient_idx on public.interactions (recipient_id, occurred_at desc)
  where recipient_id is not null;
create index conversations_assigned_idx on public.conversations (assigned_to) where status <> 'closed';

insert into public.settings (client_account_id, key, value, description)
select a.id, 'inbox_reply_minutes', '15'::jsonb,
  'PROVISIONAL. Minutes to reply to a WhatsApp message before it shows as overdue in the inbox.'
from public.client_accounts a
on conflict (client_account_id, key) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('outbound-media', 'outbound-media', false, 16777216,
  array['image/jpeg', 'image/png', 'application/pdf'])
on conflict (id) do nothing;
-- Upload into <account>/<conversation>/... with interactions.create; nobody reads directly.
create policy outbound_media_upload on storage.objects for insert to authenticated
  with check (
    bucket_id = 'outbound-media'
    and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
    and (storage.foldername(name))[2] ~ '^[0-9a-f-]{36}$'
    and app.has_permission(((storage.foldername(name))[1])::uuid, 'interactions.create')
  );

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.conversations;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Threads the system handled on its own start closed.
-- ---------------------------------------------------------------------------
create or replace function app.conversation_starts_closed()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'open' and new.unread_count = 0 then
    new.status := 'closed';
    new.closed_reason := 'Handled automatically';
  end if;
  return new;
end;
$$;
create trigger conversations_starts_closed before insert on public.conversations
  for each row execute function app.conversation_starts_closed();

select set_config('app.reason', 'Phase 7 F3: threads with nothing for a person start closed', true);
update public.conversations set status = 'closed', closed_reason = 'Handled automatically'
where status = 'open' and unread_count = 0;

-- ---------------------------------------------------------------------------
-- 3. Sending inside a conversation.
-- ---------------------------------------------------------------------------
/** Within 24 hours of their last message, so free text is allowed. */
create or replace function app.conversation_window_open(p_last_inbound timestamptz)
returns boolean
language sql
stable
set search_path = ''
as $$
  select coalesce(p_last_inbound > now() - interval '24 hours', false)
$$;

create or replace function app.contact_opted_in(p_table text, p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(case p_table
    when 'shipper_contacts' then (select c.whatsapp_opt_in from public.shipper_contacts c where c.id = p_id)
    when 'transporter_contacts' then (select c.whatsapp_opt_in from public.transporter_contacts c where c.id = p_id)
    when 'drivers' then (select d.whatsapp_opt_in from public.drivers d where d.id = p_id)
  end, false)
$$;

create or replace function app.contact_language(p_table text, p_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(case p_table
    when 'shipper_contacts' then (select coalesce(c.preferred_language, s.preferred_language)
      from public.shipper_contacts c join public.shippers s on s.id = c.shipper_id where c.id = p_id)
    when 'transporter_contacts' then (select c.preferred_language from public.transporter_contacts c where c.id = p_id)
    when 'drivers' then (select d.languages[1] from public.drivers d where d.id = p_id)
  end, 'en')
$$;

/** F1 prepare_message, now also for messages written in a conversation. */
create or replace function app.prepare_message(p_row public.interactions)
returns public.interactions
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row public.interactions := p_row;
  v_rcp record;
  v_c public.conversations;
begin
  -- A reply in the inbox goes to the person who wrote, not the primary contact.
  if v_row.conversation_id is not null then
    select * into v_c from public.conversations where id = v_row.conversation_id;
    v_row.recipient_table := coalesce(v_c.contact_table, 'conversations');
    v_row.recipient_id := coalesce(v_c.contact_id, v_c.id);
    v_row.language := coalesce(v_row.language, app.contact_language(v_c.contact_table, v_c.contact_id));
    if not app.conversation_window_open(v_c.last_inbound_at) then
      if v_row.message_body is not null then
        v_row.delivery_status := 'held';
        v_row.last_error := 'More than 24 hours since their last message: send a template instead';
        return v_row;
      elsif not app.contact_opted_in(v_c.contact_table, v_c.contact_id) then
        v_row.delivery_status := 'held';
        v_row.last_error := 'No WhatsApp consent from this contact';
        return v_row;
      end if;
    end if;
    if v_row.message_body is not null then
      v_row.delivery_status := 'queued';
      v_row.last_error := null;
      v_row.next_attempt_at := coalesce(v_row.next_attempt_at, now());
      return v_row;
    end if;
  end if;

  if v_row.template_key is null and v_row.disposition like 'template:%' then
    v_row.template_key := split_part(v_row.disposition, ':', 2);
    v_row.language := nullif(split_part(v_row.disposition, ':', 3), '');
  end if;
  if v_row.template_key is null then
    v_row.delivery_status := 'held';
    v_row.last_error := 'No template';
    return v_row;
  end if;

  if v_row.recipient_id is null then
    select * into v_rcp from app.resolve_recipient(v_row.party_type, v_row.party_id, v_row.enquiry_id);
    if v_rcp.recipient_id is null then
      v_row.delivery_status := 'held';
      v_row.last_error := 'No contact number on file';
      return v_row;
    end if;
    v_row.recipient_table := v_rcp.recipient_table;
    v_row.recipient_id := v_rcp.recipient_id;
    v_row.language := coalesce(v_row.language, v_rcp.lang, 'en');
    if v_row.channel = 'whatsapp' and not v_rcp.opted_in then
      v_row.delivery_status := 'held';
      v_row.last_error := 'No WhatsApp consent from this contact';
      return v_row;
    end if;
  end if;

  begin
    v_row.variables := coalesce(v_row.variables, app.message_variables(v_row));
    perform app.render_template(v_row.client_account_id, v_row.template_key, v_row.channel, v_row.language,
      v_row.variables);
    v_row.media_path := coalesce(v_row.media_path, app.message_media(v_row));
  exception when others then
    v_row.delivery_status := 'held';
    v_row.last_error := sqlerrm;
    return v_row;
  end;

  v_row.delivery_status := 'queued';
  v_row.last_error := null;
  v_row.next_attempt_at := coalesce(v_row.next_attempt_at, now());
  return v_row;
end;
$$;

/** F1 retry; values an agent typed in the inbox are kept, automatic ones are read again. */
create or replace function public.ops_retry_message(p_id uuid, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i public.interactions;
begin
  select * into v_i from public.interactions where id = p_id;
  if not found or not app.has_permission(v_i.client_account_id, 'interactions.create') then
    raise exception 'Message not found' using errcode = '42501';
  end if;
  if v_i.direction <> 'outbound' or v_i.delivery_status not in ('held', 'failed', 'cancelled') then
    raise exception 'Only held, failed or cancelled messages can be sent again' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Give a reason' using errcode = '22023';
  end if;

  v_i.delivery_status := 'queued';
  v_i.recipient_table := null;
  v_i.recipient_id := null;
  if v_i.conversation_id is null then
    v_i.variables := null;
  end if;
  v_i.next_attempt_at := now();
  v_i := app.prepare_message(v_i);

  perform set_config('app.reason', btrim(p_reason), true);
  update public.interactions
  set delivery_status = v_i.delivery_status, recipient_table = v_i.recipient_table,
    recipient_id = v_i.recipient_id, language = v_i.language, variables = v_i.variables,
    media_path = v_i.media_path, last_error = v_i.last_error, next_attempt_at = v_i.next_attempt_at,
    attempts = 0, template_key = v_i.template_key
  where id = p_id;
  return v_i.delivery_status;
end;
$$;

/** F1 claim, plus free text and replies to unknown senders. */
drop function public.svc_claim_outbox(integer, uuid);
create function public.svc_claim_outbox(p_limit integer default 25, p_id uuid default null)
returns table (id uuid, client_account_id uuid, channel text, template_key text, language text,
  body text, params text[], provider_template text, template_status text, to_e164 text,
  media_path text, attempts integer, free_text boolean)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_ids uuid[];
begin
  select array_agg(i.id) into v_ids from (
    select i.id from public.interactions i
    where i.direction = 'outbound' and i.delivery_status = 'queued'
      and (p_id is null or i.id = p_id)
      and (p_id is not null or coalesce(i.next_attempt_at, i.created_at) <= now())
      -- Never two senders at once (cron and "Send now", or two clicks).
      and (i.claimed_at is null or i.claimed_at < now() - interval '10 minutes')
    order by coalesce(i.next_attempt_at, i.created_at)
    limit greatest(1, least(coalesce(p_limit, 25), 100))
    for update skip locked
  ) i;
  if v_ids is null then
    return;
  end if;

  perform set_config('app.reason', 'Sending', true);
  update public.interactions i
  set attempts = i.attempts + 1, claimed_at = now()
  where i.id = any (v_ids);

  return query
    select i.id, i.client_account_id, i.channel, i.template_key, i.language,
      coalesce(i.message_body,
        app.try_render(i.client_account_id, i.template_key, i.channel, i.language, i.variables)),
      array(select i.variables ->> v from unnest(t.variables) with ordinality as u (v, n) order by u.n),
      t.provider_template, t.status,
      case i.recipient_table
        when 'shipper_contacts' then (select c.phone_e164 from public.shipper_contacts c where c.id = i.recipient_id)
        when 'transporter_contacts' then (select c.phone_e164 from public.transporter_contacts c where c.id = i.recipient_id)
        when 'drivers' then (select d.phone_e164 from public.drivers d where d.id = i.recipient_id)
        when 'enquiries' then (select e.phone_e164 from public.enquiries e where e.id = i.recipient_id)
        when 'conversations' then (select c.from_e164 from public.conversations c where c.id = i.recipient_id)
      end,
      i.media_path, i.attempts, i.message_body is not null
    from public.interactions i
    left join lateral (
      select mt.* from public.message_templates mt
      where mt.client_account_id = i.client_account_id and mt.key = i.template_key and mt.channel = i.channel
        and mt.language in (i.language, 'en')
      order by (mt.language = i.language) desc limit 1
    ) t on true
    where i.id = any (v_ids);
end;
$$;
revoke all on function public.svc_claim_outbox(integer, uuid) from public, anon, authenticated;
grant execute on function public.svc_claim_outbox(integer, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Console: the list and the thread.
-- ---------------------------------------------------------------------------
/**
 * Conversations for the inbox. Scope: mine, unassigned, open (everyone's, not
 * closed) or closed. With p_id, just that conversation whatever its status.
 * Waiting longest first, then the rest by latest message.
 */
create or replace function public.ops_inbox(p_account uuid, p_scope text default 'open',
  p_party_type text default null, p_language text default null, p_id uuid default null,
  p_limit integer default 100)
returns table (id uuid, party_type text, party_id uuid, party_name text, contact_name text, from_masked text,
  language text, status text, assigned_to uuid, assignee_name text, last_inbound_at timestamptz,
  last_message_at timestamptz, window_open boolean, unread_count integer, waiting_since timestamptz,
  reply_due_at timestamptz, booking_id uuid, booking_ref text, last_text text, last_direction text,
  closed_reason text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_me uuid;
  v_sla numeric;
begin
  if not app.has_permission(p_account, 'interactions.view') then
    raise exception 'You cannot see the inbox' using errcode = '42501';
  end if;
  if p_scope not in ('mine', 'unassigned', 'open', 'closed') then
    raise exception 'Unknown inbox %', p_scope using errcode = '22023';
  end if;
  v_me := app.my_staff_id(p_account);
  v_sla := app.setting_num(p_account, 'inbox_reply_minutes', 15);

  return query
    with picked as (
      select c.*, app.contact_language(c.contact_table, c.contact_id) as lang,
        case when c.status = 'open' then (
          select min(i.occurred_at) from public.interactions i
          where i.conversation_id = c.id and i.direction = 'inbound'
            and i.disposition in ('routed:inbox', 'routed:offer_taken')
            and i.occurred_at > coalesce((select max(o.occurred_at) from public.interactions o
              where o.conversation_id = c.id and o.direction = 'outbound'
                and o.delivery_status not in ('held', 'failed', 'cancelled')), '-infinity'::timestamptz)
        ) end as waiting
      from public.conversations c
      where c.client_account_id = p_account
        and (p_id is null or c.id = p_id)
        and (p_id is not null or case p_scope
          when 'mine' then c.assigned_to = v_me and c.status <> 'closed'
          when 'unassigned' then c.assigned_to is null and c.status <> 'closed'
          when 'open' then c.status <> 'closed'
          else c.status = 'closed' end)
        and (p_party_type is null or c.party_type = p_party_type)
    )
    select c.id, c.party_type, c.party_id,
      case c.party_type
        when 'shipper' then (select s.name from public.shippers s where s.id = c.party_id)
        when 'transporter' then (select t.name from public.transporters t where t.id = c.party_id)
        when 'driver' then (select d.name from public.drivers d where d.id = c.party_id)
      end,
      case c.contact_table
        when 'shipper_contacts' then (select x.name from public.shipper_contacts x where x.id = c.contact_id)
        when 'transporter_contacts' then (select x.name from public.transporter_contacts x where x.id = c.contact_id)
      end,
      c.from_masked, c.lang, c.status, c.assigned_to, st.full_name, c.last_inbound_at, c.last_message_at,
      app.conversation_window_open(c.last_inbound_at), c.unread_count, c.waiting,
      c.waiting + make_interval(mins => v_sla::int), c.booking_id, b.ref, m.txt, m.direction, c.closed_reason
    from picked c
    left join public.staff st on st.id = c.assigned_to
    left join public.bookings b on b.id = c.booking_id
    left join lateral (
      select left(coalesce(i.message_body, i.summary, ''), 160) as txt, i.direction
      from public.interactions i where i.conversation_id = c.id
      order by i.occurred_at desc limit 1
    ) m on true
    where p_language is null or c.lang = p_language
    order by c.waiting nulls last, c.last_message_at desc nulls last
    limit greatest(1, least(coalesce(p_limit, 100), 200));
end;
$$;
revoke all on function public.ops_inbox(uuid, text, text, text, uuid, integer) from public, anon;
grant execute on function public.ops_inbox(uuid, text, text, text, uuid, integer) to authenticated;

/** Every WhatsApp and SMS to or from this contact, newest first: the thread. */
create or replace function public.ops_conversation_messages(p_id uuid, p_limit integer default 100)
returns table (id uuid, occurred_at timestamptz, channel text, direction text, template_key text,
  language text, body text, delivery_status text, last_error text, staff_name text, booking_ref text,
  has_media boolean, can_open_media boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_c public.conversations;
begin
  select * into v_c from public.conversations c where c.id = p_id;
  if v_c.id is null or not app.has_permission(v_c.client_account_id, 'interactions.view') then
    raise exception 'Conversation not found' using errcode = '42501';
  end if;
  return query
    select i.id, i.occurred_at, i.channel, i.direction, i.template_key, i.language,
      coalesce(i.message_body, i.summary), i.delivery_status, i.last_error, s.full_name, b.ref,
      i.media_path is not null,
      coalesce(split_part(i.media_path, '/', 1) = 'outbound-media', false)
        or (i.direction = 'inbound' and i.media_path is not null)
    from public.interactions i
    left join public.staff s on s.id = i.staff_id
    left join public.bookings b on b.id = i.booking_id
    where i.client_account_id = v_c.client_account_id and i.channel in ('whatsapp', 'sms')
      and (i.conversation_id = v_c.id
        or (v_c.contact_id is not null and i.recipient_id = v_c.contact_id and i.recipient_table = v_c.contact_table))
    order by i.occurred_at desc
    limit greatest(1, least(coalesce(p_limit, 100), 300));
end;
$$;
revoke all on function public.ops_conversation_messages(uuid, integer) from public, anon;
grant execute on function public.ops_conversation_messages(uuid, integer) to authenticated;

/** The party's live bookings and last calls, for the card beside the thread. */
create or replace function public.ops_conversation_context(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_c public.conversations;
begin
  select * into v_c from public.conversations c where c.id = p_id;
  if v_c.id is null or not app.has_permission(v_c.client_account_id, 'interactions.view') then
    raise exception 'Conversation not found' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'bookings', case when not app.has_permission(v_c.client_account_id, 'bookings.view') then '[]'::jsonb else
      coalesce((select jsonb_agg(x order by x.pickup desc) from (
        select b.id, b.ref, b.status, r.from_city, r.to_city, b.pickup_window_start as pickup
        from public.bookings b left join lateral app.booking_route(b.id) r on true
        where b.client_account_id = v_c.client_account_id and b.status not in ('closed', 'cancelled', 'settled')
          and case v_c.party_type
            when 'shipper' then b.shipper_id = v_c.party_id
            when 'transporter' then b.transporter_id = v_c.party_id or exists (
              select 1 from public.booking_offers o where o.booking_id = b.id and o.transporter_id = v_c.party_id
                and o.status in ('pending', 'countered'))
            when 'driver' then b.driver_id = v_c.party_id
            else false end
        order by b.pickup_window_start desc limit 10) x), '[]'::jsonb) end,
    'calls', coalesce((select jsonb_agg(x order by x.at desc) from (
      select i.id, i.occurred_at as at, i.direction, i.disposition, i.summary, s.full_name as staff
      from public.interactions i left join public.staff s on s.id = i.staff_id
      where i.client_account_id = v_c.client_account_id and i.channel = 'call'
        and v_c.party_id is not null and i.party_type = v_c.party_type and i.party_id = v_c.party_id
      order by i.occurred_at desc limit 5) x), '[]'::jsonb));
end;
$$;
revoke all on function public.ops_conversation_context(uuid) from public, anon;
grant execute on function public.ops_conversation_context(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Console: working a conversation.
-- ---------------------------------------------------------------------------
/** The conversation, locked, when the caller may act on it. */
create or replace function app.conversation_for_update(p_id uuid)
returns public.conversations
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.conversations;
begin
  select * into v_c from public.conversations where id = p_id for update;
  if v_c.id is null or not app.has_permission(v_c.client_account_id, 'interactions.create') then
    raise exception 'Conversation not found' using errcode = '42501';
  end if;
  return v_c;
end;
$$;
revoke all on function app.conversation_for_update(uuid) from public, anon, authenticated;

/** Opening a thread clears its unread count (readers without send rights leave it). */
create or replace function public.ops_mark_conversation_read(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.conversations := app.conversation_for_update(p_id);
begin
  if v_c.unread_count > 0 then
    perform set_config('app.reason', 'Read', true);
    update public.conversations set unread_count = 0 where id = p_id;
  end if;
end;
$$;

/**
 * Takes, hands over or releases (p_staff null) a conversation. Anyone may take
 * an unassigned one and hand over or release their own; a team lead may move
 * anyone's. Giving it to someone else needs a reason.
 */
create or replace function public.ops_assign_conversation(p_id uuid, p_staff uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.conversations := app.conversation_for_update(p_id);
  v_me uuid := app.my_staff_id(v_c.client_account_id);
begin
  if v_c.assigned_to is not null and v_c.assigned_to <> v_me
     and not app.has_permission(v_c.client_account_id, 'bookings.approve') then
    raise exception 'Someone else has this conversation; a team lead can move it' using errcode = '42501';
  end if;
  if p_staff is not null and p_staff <> v_me then
    if char_length(btrim(coalesce(p_reason, ''))) < 3 then
      raise exception 'Give a reason' using errcode = '22023';
    end if;
    if not exists (select 1 from public.staff s where s.id = p_staff and s.active
        and s.client_account_id = v_c.client_account_id and app.role_has_permission(s.role_id, 'interactions.create')) then
      raise exception 'That person cannot reply to messages' using errcode = '23514';
    end if;
  end if;
  perform set_config('app.reason', coalesce(nullif(btrim(p_reason), ''),
    case when p_staff is null then 'Released to everyone' else 'Taken' end), true);
  update public.conversations set assigned_to = p_staff where id = p_id;
end;
$$;

/** Closes and releases it, so their next message is open to whoever is on shift. */
create or replace function public.ops_close_conversation(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.conversations := app.conversation_for_update(p_id);
begin
  if v_c.assigned_to is not null and v_c.assigned_to <> app.my_staff_id(v_c.client_account_id)
     and not app.has_permission(v_c.client_account_id, 'bookings.approve') then
    raise exception 'Someone else has this conversation; a team lead can close it' using errcode = '42501';
  end if;
  if v_c.status = 'closed' then
    raise exception 'Already closed' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Give a reason' using errcode = '22023';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  update public.conversations set status = 'closed', closed_reason = btrim(p_reason), unread_count = 0,
    assigned_to = null where id = p_id;
end;
$$;

/** Links the thread (and what is sent next) to a booking; null unlinks it. */
create or replace function public.ops_link_conversation(p_id uuid, p_booking uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.conversations := app.conversation_for_update(p_id);
begin
  if p_booking is not null and (not app.has_permission(v_c.client_account_id, 'bookings.view')
      or not exists (select 1 from public.bookings b
        where b.id = p_booking and b.client_account_id = v_c.client_account_id)) then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  perform set_config('app.reason', case when p_booking is null then 'Unlinked from booking' else 'Linked to booking' end, true);
  update public.conversations set booking_id = p_booking where id = p_id;
end;
$$;

/** Values for a template, filled in from the linked booking where known. */
create or replace function public.ops_template_values(p_conversation uuid, p_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_c public.conversations;
  v_row public.interactions;
begin
  select * into v_c from public.conversations where id = p_conversation;
  if v_c.id is null or not app.has_permission(v_c.client_account_id, 'interactions.create') then
    raise exception 'Conversation not found' using errcode = '42501';
  end if;
  if v_c.booking_id is null or not app.has_permission(v_c.client_account_id, 'bookings.view') then
    return '{}'::jsonb;
  end if;
  v_row.client_account_id := v_c.client_account_id;
  v_row.booking_id := v_c.booking_id;
  v_row.party_type := v_c.party_type;
  v_row.party_id := v_c.party_id;
  v_row.template_key := p_key;
  return jsonb_strip_nulls(app.message_variables(v_row));
exception when invalid_parameter_value then
  return '{}'::jsonb;
end;
$$;

/**
 * Sends a reply: free text and / or an attachment inside the 24-hour window,
 * or a template with its values at any time. An unassigned conversation is
 * taken by whoever replies. Returns { id, status, error }; the console then
 * asks comms-send to send it at once.
 */
create or replace function public.ops_send_message(p_conversation uuid, p_text text default null,
  p_template_key text default null, p_language text default null, p_vars jsonb default null,
  p_media_path text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.conversations := app.conversation_for_update(p_conversation);
  v_me uuid := app.my_staff_id(v_c.client_account_id);
  v_text text := nullif(btrim(coalesce(p_text, '')), '');
  v_t public.message_templates;
  v_lang text := coalesce(p_language, app.contact_language(v_c.contact_table, v_c.contact_id));
  v_sandbox boolean;
  v_var text;
  v_i public.interactions;
begin
  if v_c.assigned_to is not null and v_c.assigned_to <> v_me
     and not app.has_permission(v_c.client_account_id, 'bookings.approve') then
    raise exception 'Someone else is handling this conversation' using errcode = '42501';
  end if;

  if p_template_key is null then
    if v_text is null and p_media_path is null then
      raise exception 'Write a message' using errcode = '22023';
    end if;
    if char_length(v_text) > 4096 then
      raise exception 'A WhatsApp message can have at most 4096 characters' using errcode = '22023';
    end if;
    if not app.conversation_window_open(v_c.last_inbound_at) then
      raise exception 'More than 24 hours since their last message: send a template instead'
        using errcode = '23514', hint = 'window_closed';
    end if;
    if p_media_path is not null and (
        left(p_media_path, 89) <> 'outbound-media/' || v_c.client_account_id || '/' || v_c.id || '/'
        or not exists (select 1 from storage.objects o
          where o.bucket_id = 'outbound-media' and o.name = substr(p_media_path, 16))) then
      raise exception 'Upload the attachment first' using errcode = '22023';
    end if;
  else
    if v_text is not null or p_media_path is not null then
      raise exception 'Send a template or your own text, not both' using errcode = '22023';
    end if;
    select a.is_sandbox into v_sandbox from public.client_accounts a where a.id = v_c.client_account_id;
    select * into v_t from public.message_templates t
    where t.client_account_id = v_c.client_account_id and t.key = p_template_key and t.channel = 'whatsapp'
      and t.language = v_lang;
    if v_t.id is null then
      raise exception 'This template has no version in that language' using errcode = '23514';
    end if;
    if v_t.status <> 'approved' and not (v_sandbox and v_t.status in ('draft', 'submitted')) then
      raise exception 'This template is not approved yet' using errcode = '23514', hint = 'template_not_approved';
    end if;
    foreach v_var in array v_t.variables loop
      if btrim(coalesce(p_vars ->> v_var, '')) = '' then
        raise exception 'Fill in "%"', replace(v_var, '_', ' ') using errcode = '22023';
      end if;
    end loop;
  end if;

  perform set_config('app.reason', 'Reply from the inbox', true);
  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id, staff_id,
    summary, disposition, delivery_status, conversation_id, message_body, template_key, language, variables, media_path)
  values (v_c.client_account_id, 'whatsapp', 'outbound', v_c.party_type, v_c.party_id, v_c.booking_id, v_me,
    left(case when p_template_key is not null
      then app.render_template(v_c.client_account_id, p_template_key, 'whatsapp', v_lang, p_vars)
      else coalesce(v_text, '(attachment)') end, 1000),
    'inbox', 'queued', v_c.id,
    case when p_template_key is null then coalesce(v_text, '(attachment)') end, p_template_key, v_lang,
    case when p_template_key is not null then p_vars end, p_media_path)
  returning * into v_i;

  if v_i.delivery_status = 'queued' then
    update public.conversations set status = 'pending', closed_reason = null, unread_count = 0,
      last_message_at = now(), assigned_to = coalesce(assigned_to, v_me)
    where id = v_c.id;
  end if;
  return jsonb_build_object('id', v_i.id, 'status', v_i.delivery_status, 'error', v_i.last_error);
end;
$$;

revoke all on function public.ops_mark_conversation_read(uuid) from public, anon;
revoke all on function public.ops_assign_conversation(uuid, uuid, text) from public, anon;
revoke all on function public.ops_close_conversation(uuid, text) from public, anon;
revoke all on function public.ops_link_conversation(uuid, uuid) from public, anon;
revoke all on function public.ops_template_values(uuid, text) from public, anon;
revoke all on function public.ops_send_message(uuid, text, text, text, jsonb, text) from public, anon;
grant execute on function public.ops_mark_conversation_read(uuid) to authenticated;
grant execute on function public.ops_assign_conversation(uuid, uuid, text) to authenticated;
grant execute on function public.ops_close_conversation(uuid, text) to authenticated;
grant execute on function public.ops_link_conversation(uuid, uuid) to authenticated;
grant execute on function public.ops_template_values(uuid, text) to authenticated;
grant execute on function public.ops_send_message(uuid, text, text, text, jsonb, text) to authenticated;
revoke all on function app.contact_opted_in(text, uuid) from public, anon, authenticated;
revoke all on function app.contact_language(text, uuid) from public, anon, authenticated;

/** F2 media access, now also for attachments agents sent. */
create or replace function public.ops_message_media_access(p_id uuid)
returns table (bucket text, storage_path text, file_name text, mime_type text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i public.interactions;
  v_bucket text;
begin
  select * into v_i from public.interactions where id = p_id;
  v_bucket := case when v_i.direction = 'inbound' then 'inbound-media' else split_part(v_i.media_path, '/', 1) end;
  if v_i.id is null or v_i.media_path is null or v_bucket not in ('inbound-media', 'outbound-media')
     or not app.has_permission(v_i.client_account_id, 'interactions.view') then
    raise exception 'Not found or you cannot open this file' using errcode = '42501';
  end if;
  perform audit.record(v_i.client_account_id, 'interactions', v_i.id::text, 'REVEAL',
    array['media_path'], null, jsonb_build_object('booking_id', v_i.booking_id), 'Opened a message attachment');
  return query select v_bucket, substr(v_i.media_path, char_length(v_bucket) + 2),
    regexp_replace(v_i.media_path, '^.*/', ''), null::text;
end;
$$;
