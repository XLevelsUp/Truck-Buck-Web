-- Phase 7 F2: inbound WhatsApp and delivery statuses.
--
-- 1. conversations: one thread per contact and channel. An inbound message
--    opens it (or reopens a closed one), counts as unread and starts the
--    24-hour reply window (last_inbound_at).
-- 2. Inbound messages (svc_ingest_whatsapp, called by the whatsapp-webhook
--    Edge Function with the service role) are deduplicated on the provider's
--    message id, matched to a driver, transporter contact or shipper contact
--    by number, and routed:
--      a. a clear ACCEPT or DECLINE from a transporter, either replying to the
--         load offer or with exactly one open offer, records the answer
--         (the same app.accept_offer as an agent's click, so the first accept
--         wins);
--      b. a driver on an active trip goes to app.ingest_driver_message;
--      c. anything else waits in the inbox (F3).
-- 3. Delivery statuses (svc_update_delivery_status) only move forward:
--    sent -> delivered -> read. A failure after it was sent marks the message
--    failed and gives the desk a task.
-- 4. Inbound media is kept in the private bucket `inbound-media`, opened
--    through document-url with an audited REVEAL (ops_message_media_access).
--
-- Unknown senders' numbers are kept on the conversation (from_e164), which no
-- staff role can read; the console shows from_masked.

-- ---------------------------------------------------------------------------
-- 1. Which business number belongs to which account.
-- ---------------------------------------------------------------------------
create table private.whatsapp_numbers (
  phone_number_id     text primary key,
  client_account_id   uuid not null references public.client_accounts (id),
  label               text
);
revoke all on private.whatsapp_numbers from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Conversations.
-- ---------------------------------------------------------------------------
create table public.conversations (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  channel             text not null default 'whatsapp' check (channel in ('whatsapp', 'sms')),
  party_type          text not null check (party_type in ('shipper', 'transporter', 'driver', 'unknown')),
  party_id            uuid,
  contact_table       text check (contact_table is null or contact_table in
                        ('shipper_contacts', 'transporter_contacts', 'drivers')),
  contact_id          uuid,
  -- Only for senders who match nobody; never granted to staff.
  from_e164           text,
  from_masked         text,
  contact_key         text not null,
  booking_id          uuid,
  status              text not null default 'open' check (status in ('open', 'pending', 'closed')),
  assigned_to         uuid references public.staff (id),
  last_inbound_at     timestamptz,
  last_message_at     timestamptz,
  unread_count        integer not null default 0 check (unread_count >= 0),
  closed_reason       text,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (id, client_account_id),
  unique (client_account_id, channel, contact_key),
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id)
);
create index conversations_inbox_idx on public.conversations (client_account_id, status, last_message_at desc);
select app.setup_ops_table('public.conversations', 'interactions', array['from_e164']);
-- Written only through functions.
revoke insert, update on public.conversations from authenticated;

alter table public.interactions add column conversation_id uuid references public.conversations (id);
create index interactions_conversation_idx on public.interactions (conversation_id, occurred_at desc)
  where conversation_id is not null;

-- ---------------------------------------------------------------------------
-- 3. Private bucket for media customers send.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('inbound-media', 'inbound-media', false, 16777216,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'audio/ogg', 'audio/mpeg', 'audio/aac',
    'audio/mp4', 'video/mp4'])
on conflict (id) do nothing;
-- No staff policies: files are written by the webhook (service role) and read
-- through document-url only.

-- ---------------------------------------------------------------------------
-- 4. Helpers.
-- ---------------------------------------------------------------------------
/** '919876543210', '+91 98765 43210' or '9876543210' -> '+919876543210'. */
create or replace function app.normalise_e164(p_raw text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when d is null or d = '' then null
    when char_length(d) = 10 then '+91' || d
    else '+' || d end
  from (select regexp_replace(coalesce(p_raw, ''), '\D', '', 'g') as d) x
$$;

/**
 * Reads a transporter's reply to a load offer. Only clear words count;
 * anything else ('ok', 'call me') is left for a person.
 */
create or replace function app.parse_offer_reply(p_text text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when t in ('accept', 'accepted', 'yes accept', 'स्वीकार', 'ஏற்கிறேன்', 'ஏற்பு') then 'accepted'
    when t in ('decline', 'declined', 'reject', 'rejected', 'मना', 'नहीं', 'மறுப்பு', 'வேண்டாம்') then 'declined'
  end
  from (select lower(btrim(regexp_replace(coalesce(p_text, ''), '[[:punct:]।]+', ' ', 'g'))) as t) x
$$;

/**
 * The 'offered' -> 'accepted' move without a staff session (a transporter's
 * WhatsApp reply). Same rule row as an agent's move; no permission check
 * because no person is acting.
 */
create or replace function app.system_accept_booking(p_booking uuid, p_transporter uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if not exists (select 1 from public.booking_transitions t where t.from_state = v_b.status and t.to_state = 'accepted') then
    raise exception 'A booking cannot move from % to accepted', v_b.status using errcode = '23514',
      hint = 'invalid_transition';
  end if;
  perform set_config('app.booking_transition', 'on', true);
  perform set_config('app.reason', p_reason, true);
  update public.bookings set status = 'accepted', transporter_id = p_transporter, status_changed_at = now(),
    status_reason = p_reason,
    sla_due_at = now() + make_interval(mins => (select s.sla_minutes from public.booking_states s where s.key = 'accepted'))
  where id = p_booking;
  perform set_config('app.booking_transition', 'off', true);
end;
$$;
revoke all on function app.system_accept_booking(uuid, uuid, text) from public, anon, authenticated;

/** Phase 5 accept_offer, now also callable without a staff session (WhatsApp replies). */
create or replace function app.accept_offer(p_offer uuid, p_rate bigint, p_via text, p_staff uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_o public.booking_offers;
  v_b public.bookings;
  v_other record;
begin
  select * into v_o from public.booking_offers where id = p_offer;
  select * into v_b from public.bookings where id = v_o.booking_id for update;
  -- Re-read the offer under the booking lock.
  select * into v_o from public.booking_offers where id = p_offer;
  if v_b.status <> 'offered' or exists (select 1 from public.booking_offers o
       where o.booking_id = v_b.id and o.status = 'accepted') then
    raise exception 'This load is already assigned to another transporter' using errcode = 'P0001',
      hint = 'already_accepted';
  end if;
  if v_o.status not in ('pending', 'countered') then
    raise exception 'This offer is % and can''t be accepted', v_o.status using errcode = '23514', hint = 'invalid_state';
  end if;

  perform set_config('app.reason', 'Offer accepted at Rs ' || to_char(p_rate / 100.0, 'FM99,99,99,990'), true);
  update public.booking_offers set status = 'accepted', accepted_rate_paise = p_rate,
    responded_at = coalesce(responded_at, now()), responded_via = coalesce(p_via, responded_via)
  where id = p_offer;
  if p_staff is null and auth.uid() is null then
    perform app.system_accept_booking(v_b.id, v_o.transporter_id, 'Transporter accepted on ' || coalesce(p_via, 'WhatsApp'));
  else
    perform public.ops_transition_booking(v_b.id, 'accepted', null,
      jsonb_build_object('transporter_id', v_o.transporter_id));
  end if;
  perform set_config('app.reason', 'Transporter cost from the accepted offer', true);
  update public.bookings set transporter_cost_paise = p_rate,
    accepted_at = now()
  where id = v_b.id;

  for v_other in
    select o.id, o.transporter_id from public.booking_offers o
    where o.booking_id = v_b.id and o.id <> p_offer and o.status in ('pending', 'countered')
  loop
    perform set_config('app.reason', 'Load assigned to another transporter', true);
    update public.booking_offers set status = 'withdrawn', decline_reason = 'Already assigned' where id = v_other.id;
    perform app.queue_transporter_message(v_b.client_account_id, v_other.transporter_id, v_b.id, 'load_taken',
      'Load ' || v_b.ref || ' is already assigned. Thank you.', p_staff);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Inbound messages.
-- ---------------------------------------------------------------------------
/**
 * Records one inbound WhatsApp message and routes it. Returns
 * { interaction_id, conversation_id, routed } where routed is 'duplicate',
 * 'offer_accepted', 'offer_declined', 'offer_taken', 'driver' or 'inbox'.
 * Service role only (the whatsapp-webhook Edge Function).
 */
create or replace function public.svc_ingest_whatsapp(p_provider text, p_phone_number_id text, p_from text,
  p_msg_id text, p_text text default null, p_media jsonb default null, p_context_id text default null,
  p_at timestamptz default now())
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from text := app.normalise_e164(p_from);
  v_account uuid;
  v_party_type text := 'unknown';
  v_party_id uuid;
  v_contact_table text;
  v_contact_id uuid;
  v_lang text;
  v_booking uuid;
  v_conv uuid;
  v_int uuid;
  v_routed text := 'inbox';
  v_outcome text;
  v_offer public.booking_offers;
  v_ctx public.interactions;
  v_event uuid;
  v_summary text;
  v_match record;
begin
  if p_msg_id is null or v_from is null then
    raise exception 'Message id and sender are required' using errcode = '22023';
  end if;
  if exists (select 1 from public.interactions where provider = p_provider and provider_ref = p_msg_id) then
    return jsonb_build_object('routed', 'duplicate');
  end if;

  -- The account: the business number's owner, else the sender's.
  select client_account_id into v_account from private.whatsapp_numbers where phone_number_id = p_phone_number_id;

  -- The sender: a driver, then a transporter contact, then a shipper contact.
  -- (Into a record: a SELECT INTO that finds nothing would null v_account.)
  select 'driver' as party_type, d.id as party_id, 'drivers' as contact_table, d.id as contact_id,
    d.client_account_id as account, coalesce(d.languages[1], 'en') as lang
  into v_match
  from public.drivers d join public.client_accounts ca on ca.id = d.client_account_id
  where d.phone_e164 = v_from and d.status = 'active' and (v_account is null or d.client_account_id = v_account)
  order by ca.is_sandbox, d.created_at limit 1;
  if v_match.party_id is null then
    select 'transporter' as party_type, c.transporter_id as party_id, 'transporter_contacts' as contact_table,
      c.id as contact_id, c.client_account_id as account, c.preferred_language as lang
    into v_match
    from public.transporter_contacts c join public.client_accounts ca on ca.id = c.client_account_id
    where c.phone_e164 = v_from and (v_account is null or c.client_account_id = v_account)
    order by ca.is_sandbox, c.is_primary desc, c.created_at limit 1;
  end if;
  if v_match.party_id is null then
    select 'shipper' as party_type, c.shipper_id as party_id, 'shipper_contacts' as contact_table,
      c.id as contact_id, c.client_account_id as account, c.preferred_language as lang
    into v_match
    from public.shipper_contacts c join public.client_accounts ca on ca.id = c.client_account_id
    where c.phone_e164 = v_from and (v_account is null or c.client_account_id = v_account)
    order by ca.is_sandbox, c.is_primary desc, c.created_at limit 1;
  end if;
  if v_match.party_id is not null then
    v_party_type := v_match.party_type;
    v_party_id := v_match.party_id;
    v_contact_table := v_match.contact_table;
    v_contact_id := v_match.contact_id;
    v_account := v_match.account;
    v_lang := v_match.lang;
  elsif v_account is null then
    select id into v_account from public.client_accounts order by is_sandbox, created_at limit 1;
  end if;

  -- Routing a: a transporter answering a load offer.
  if v_party_type = 'transporter' then
    v_outcome := app.parse_offer_reply(p_text);
    if p_context_id is not null then
      select * into v_ctx from public.interactions
      where provider_ref = p_context_id and direction = 'outbound' and client_account_id = v_account;
      v_booking := v_ctx.booking_id;
      if v_ctx.template_key = 'load_offer' then
        select * into v_offer from public.booking_offers
        where booking_id = v_ctx.booking_id and transporter_id = v_party_id
        order by created_at desc limit 1;
      end if;
    end if;
    if v_offer.id is null and v_outcome is not null then
      -- Without a quoted message, only when exactly one offer is open.
      select * into v_offer from public.booking_offers
      where transporter_id = v_party_id and client_account_id = v_account and status in ('pending', 'countered')
      order by created_at desc limit 1;
      if (select count(*) from public.booking_offers where transporter_id = v_party_id
            and client_account_id = v_account and status in ('pending', 'countered')) <> 1 then
        v_offer := null;
      end if;
    end if;
    if v_offer.id is not null then
      v_booking := v_offer.booking_id;
      if v_outcome = 'accepted' and v_offer.status in ('pending', 'countered') then
        begin
          perform app.accept_offer(v_offer.id, v_offer.offered_rate_paise, 'whatsapp', null);
          v_routed := 'offer_accepted';
        exception when sqlstate 'P0001' or sqlstate '23514' then
          v_routed := 'offer_taken';
          perform app.queue_transporter_message(v_account, v_party_id, v_offer.booking_id, 'load_taken',
            'Load is already assigned. Thank you.', null);
        end;
      elsif v_outcome = 'declined' and v_offer.status in ('pending', 'countered') then
        perform set_config('app.reason', 'Declined on WhatsApp', true);
        update public.booking_offers set status = 'declined', decline_reason = 'Declined on WhatsApp',
          responded_at = now(), responded_via = 'whatsapp', call_outcome = null
        where id = v_offer.id;
        v_routed := 'offer_declined';
      end if;
    end if;
  end if;

  -- Routing b: a driver on an active trip.
  if v_party_type = 'driver' then
    v_event := app.ingest_driver_message(v_from, coalesce(p_text, ''), p_media);
    if v_event is not null then
      v_routed := 'driver';
      select tr.booking_id into v_booking from public.trip_events e join public.trips tr on tr.id = e.trip_id
      where e.id = v_event;
    end if;
  end if;

  -- The conversation.
  perform set_config('app.reason', 'WhatsApp message received', true);
  insert into public.conversations as c (client_account_id, channel, party_type, party_id, contact_table, contact_id,
    from_e164, from_masked, contact_key, booking_id, status, last_inbound_at, last_message_at, unread_count)
  values (v_account, 'whatsapp', v_party_type, v_party_id, v_contact_table, v_contact_id,
    case when v_contact_id is null then v_from end, '+91 •••••• ' || right(v_from, 4),
    coalesce(v_contact_table || ':' || v_contact_id, v_from), v_booking, 'open', p_at, p_at,
    case when v_routed in ('inbox', 'offer_taken') then 1 else 0 end)
  on conflict (client_account_id, channel, contact_key) do update
  set status = case when v_routed in ('inbox', 'offer_taken') then 'open' else c.status end,
    closed_reason = case when v_routed in ('inbox', 'offer_taken') then null else c.closed_reason end,
    last_inbound_at = greatest(c.last_inbound_at, excluded.last_inbound_at),
    last_message_at = greatest(c.last_message_at, excluded.last_message_at),
    unread_count = c.unread_count + excluded.unread_count,
    booking_id = coalesce(excluded.booking_id, c.booking_id)
  returning id into v_conv;

  v_summary := left(coalesce(nullif(btrim(p_text), ''), case when p_media is not null then '(attachment)' end, ''), 1000);
  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id,
    summary, disposition, provider, provider_ref, occurred_at, language, recipient_table, recipient_id,
    media_path, conversation_id)
  values (v_account, 'whatsapp', 'inbound', v_party_type, v_party_id, v_booking, v_summary,
    'routed:' || v_routed, p_provider, p_msg_id, p_at, v_lang, v_contact_table, v_contact_id,
    p_media ->> 'path', v_conv)
  returning id into v_int;

  return jsonb_build_object('interaction_id', v_int, 'conversation_id', v_conv, 'routed', v_routed);
end;
$$;

/**
 * A provider's delivery report. Moves forward only: sent < delivered < read.
 * A failure after sending marks the message failed and gives the desk a task
 * (unless it was already delivered or read). Returns the new status, or null
 * when the message is unknown.
 */
create or replace function public.svc_update_delivery_status(p_provider text, p_ref text, p_status text,
  p_error text default null, p_at timestamptz default now())
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i public.interactions;
  v_rank_old integer;
  v_rank_new integer;
begin
  if p_status not in ('sent', 'delivered', 'read', 'failed') then
    raise exception 'Unknown delivery status %', p_status using errcode = '23514';
  end if;
  select * into v_i from public.interactions
  where provider = p_provider and provider_ref = p_ref and direction = 'outbound' for update;
  if not found then
    return null;
  end if;
  v_rank_old := case v_i.delivery_status when 'sent' then 1 when 'delivered' then 2 when 'read' then 3 else 0 end;
  v_rank_new := case p_status when 'sent' then 1 when 'delivered' then 2 when 'read' then 3 else 0 end;

  if p_status = 'failed' then
    if v_i.delivery_status in ('delivered', 'read', 'failed') then
      return v_i.delivery_status;
    end if;
    perform set_config('app.reason', 'Provider reported: not delivered', true);
    update public.interactions set delivery_status = 'failed', last_error = left(coalesce(p_error, 'Not delivered'), 500)
    where id = v_i.id;
    insert into public.tasks (client_account_id, kind, title, related_type, related_id, priority, due_at)
    values (v_i.client_account_id, case when v_i.booking_id is not null then 'dispatch' else 'other' end,
      'Message not delivered: ' || coalesce(v_i.template_key, 'message') || ' (' || coalesce(v_i.summary, '') || ')',
      'interactions', v_i.id, 'high', now() + interval '30 minutes');
    return 'failed';
  end if;

  if v_i.delivery_status not in ('sent', 'delivered', 'read') or v_rank_new <= v_rank_old then
    return v_i.delivery_status;
  end if;
  perform set_config('app.reason', 'Provider reported: ' || p_status, true);
  update public.interactions set delivery_status = p_status where id = v_i.id;
  return p_status;
end;
$$;

revoke all on function public.svc_ingest_whatsapp(text, text, text, text, text, jsonb, text, timestamptz)
  from public, anon, authenticated;
revoke all on function public.svc_update_delivery_status(text, text, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function public.svc_ingest_whatsapp(text, text, text, text, text, jsonb, text, timestamptz)
  to service_role;
grant execute on function public.svc_update_delivery_status(text, text, text, text, timestamptz) to service_role;
revoke all on function app.parse_offer_reply(text) from public, anon, authenticated;

/** The mock webhook's signing key (Vault comms_webhook_secret). Service role only. */
create or replace function public.svc_webhook_secret()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'comms_webhook_secret' limit 1
$$;
revoke all on function public.svc_webhook_secret() from public, anon, authenticated;
grant execute on function public.svc_webhook_secret() to service_role;
revoke all on function app.normalise_e164(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Console: inbound attachments, audited.
-- ---------------------------------------------------------------------------
/**
 * Lets document-url sign an inbound attachment: checks interactions.view on
 * the message's account, writes a REVEAL row, and returns the bucket and path.
 */
create or replace function public.ops_message_media_access(p_id uuid)
returns table (bucket text, storage_path text, file_name text, mime_type text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i public.interactions;
begin
  select * into v_i from public.interactions where id = p_id;
  if v_i.id is null or v_i.direction <> 'inbound' or v_i.media_path is null
     or not app.has_permission(v_i.client_account_id, 'interactions.view') then
    raise exception 'Not found or you cannot open this file' using errcode = '42501';
  end if;
  perform audit.record(v_i.client_account_id, 'interactions', v_i.id::text, 'REVEAL',
    array['media_path'], null, jsonb_build_object('booking_id', v_i.booking_id), 'Opened a message attachment');
  return query select 'inbound-media'::text, substr(v_i.media_path, char_length('inbound-media/') + 1),
    regexp_replace(v_i.media_path, '^.*/', ''), null::text;
end;
$$;
revoke all on function public.ops_message_media_access(uuid) from public, anon;
grant execute on function public.ops_message_media_access(uuid) to authenticated, service_role;
