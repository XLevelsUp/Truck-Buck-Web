-- Phase 7, F1: the outbox. Messages queued by phases 3-6 get sent.
--
-- Until now, document, quote, dispatch and trip functions inserted
-- `interactions` rows with delivery_status 'queued' and the template packed in
-- `disposition` ('template:<key>:<lang>'), with no recipient and no template
-- values. This migration:
--
-- 1. Adds outbox columns to interactions (template, language, values,
--    recipient row, media, attempts, retry time, last error, sent time) and
--    the statuses 'held' (needs a person) and 'cancelled'.
-- 2. Fills them in a BEFORE INSERT trigger, so every existing queue writer
--    keeps working unchanged: the recipient contact, consent and the template
--    values are taken from the booking, offer, quote, trip, POD or document
--    the row points to. A row that can't be sent is 'held' with the reason.
-- 3. Cancels rows queued before sending existed (days old, no values).
-- 4. Gives the sender (Edge Function `comms-send`, service role only) a
--    claim / result pair with retries at 1, 5 and 30 minutes, then 'failed'
--    plus a task for the desk.
-- 5. Runs the sender every minute from pg_cron through pg_net. The URL and
--    secret live in Vault (`comms_send_url`, `comms_cron_secret`), set per
--    project after this migration; comms-send checks the secret through
--    svc_cron_secret_ok, so it never has to be copied anywhere else.
-- 6. Console RPCs: list a party's or booking's messages, retry, cancel.
--
-- Staff never see a raw number: the recipient phone is read only inside
-- svc_claim_outbox, which only the service role can run.
--
-- Rollback: supabase/rollbacks/20261209090000_ops_comms_outbox.down.sql

create extension if not exists pg_net with schema extensions;

-- ---------------------------------------------------------------------------
-- 1. Columns and statuses.
-- ---------------------------------------------------------------------------
alter table public.interactions
  add column template_key     text,
  add column language         text check (language is null or language in ('en', 'hi', 'ta')),
  add column variables        jsonb,
  add column recipient_table  text check (recipient_table is null or recipient_table in
                                ('shipper_contacts', 'transporter_contacts', 'drivers', 'enquiries')),
  add column recipient_id     uuid,
  add column media_path       text,
  add column attempts         integer not null default 0 check (attempts >= 0),
  add column next_attempt_at  timestamptz,
  add column last_error       text,
  add column sent_at          timestamptz,
  add column claimed_at       timestamptz;  -- set while the sender holds it; stale after 10 minutes

alter table public.interactions drop constraint interactions_delivery_status_check;
alter table public.interactions add constraint interactions_delivery_status_check check (
  delivery_status is null or delivery_status in ('queued', 'sent', 'delivered', 'read', 'failed', 'held', 'cancelled'));

create index interactions_outbox_idx on public.interactions (next_attempt_at)
  where direction = 'outbound' and delivery_status = 'queued';

-- Drivers: operational contact, so WhatsApp is on by default (client decision,
-- see docs/ops-console/manual-inputs-and-follow-ups.md).
alter table public.drivers add column whatsapp_opt_in boolean not null default true;

-- ---------------------------------------------------------------------------
-- 2. Helpers.
-- ---------------------------------------------------------------------------
create or replace function app.fmt_ist(p_at timestamptz)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_at is null then null
    else to_char(p_at at time zone 'Asia/Kolkata', 'DD Mon, HH12:MI am') end
$$;

create or replace function app.fmt_rupees(p_paise bigint)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_paise is null then null else to_char(p_paise / 100.0, 'FM99,99,99,990') end
$$;

/**
 * Renders a template body: {{name}} from p_vars. Falls back to English when
 * the language has no row. Raises when the template is missing or a declared
 * variable has no value (an empty string is a value).
 */
create or replace function app.render_template(p_account uuid, p_key text, p_channel text, p_lang text,
  p_vars jsonb)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_t public.message_templates;
  v_body text;
  v_var text;
begin
  select * into v_t from public.message_templates t
  where t.client_account_id = p_account and t.key = p_key and t.channel = p_channel
    and t.language in (coalesce(p_lang, 'en'), 'en')
  order by (t.language = coalesce(p_lang, 'en')) desc
  limit 1;
  if v_t.id is null then
    raise exception 'No % template "%"', p_channel, p_key using errcode = 'P0002';
  end if;
  v_body := v_t.body;
  foreach v_var in array v_t.variables loop
    if p_vars is null or not (p_vars ? v_var) or p_vars ->> v_var is null then
      raise exception 'Template "%" needs a value for {{%}}', p_key, v_var using errcode = '22023';
    end if;
    v_body := replace(v_body, '{{' || v_var || '}}', p_vars ->> v_var);
  end loop;
  return btrim(regexp_replace(v_body, '\s{2,}', ' ', 'g'));
end;
$$;

/** render_template that returns null instead of raising (the sender holds the row). */
create or replace function app.try_render(p_account uuid, p_key text, p_channel text, p_lang text, p_vars jsonb)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return app.render_template(p_account, p_key, p_channel, p_lang, p_vars);
exception when others then
  return null;
end;
$$;

/** Who gets a message to a party: the opted-in primary contact first. */
create or replace function app.resolve_recipient(p_party_type text, p_party_id uuid, p_enquiry uuid)
returns table (recipient_table text, recipient_id uuid, opted_in boolean, lang text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_party_type = 'shipper' and p_party_id is not null then
    return query
      select 'shipper_contacts'::text, c.id, c.whatsapp_opt_in, coalesce(c.preferred_language, s.preferred_language)
      from public.shipper_contacts c join public.shippers s on s.id = c.shipper_id
      where c.shipper_id = p_party_id
      order by c.whatsapp_opt_in desc, c.is_primary desc, c.created_at
      limit 1;
  elsif p_party_type = 'transporter' and p_party_id is not null then
    return query
      select 'transporter_contacts'::text, c.id, c.whatsapp_opt_in, c.preferred_language
      from public.transporter_contacts c
      where c.transporter_id = p_party_id
      order by c.whatsapp_opt_in desc, c.is_primary desc, c.created_at
      limit 1;
  elsif p_party_type = 'driver' and p_party_id is not null then
    return query
      select 'drivers'::text, d.id, d.whatsapp_opt_in, d.languages[1]
      from public.drivers d where d.id = p_party_id;
  elsif p_enquiry is not null then
    -- A website enquiry that asked for a quote (consent given on the form).
    return query
      select 'enquiries'::text, e.id, true, null::text
      from public.enquiries e where e.id = p_enquiry and e.phone_e164 is not null;
  end if;
end;
$$;

/**
 * Template values for a queued row, from what it points to. Each key returns
 * exactly the variables its template declares (see message_templates).
 */
create or replace function app.message_variables(p_row public.interactions)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_r record;
  v_tr public.trips;
  v_truck public.trucks;
  v_d public.drivers;
  v_type text;
  v_q public.quotes;
  v_text text := coalesce(p_row.summary, '');
begin
  if p_row.booking_id is not null then
    select * into v_b from public.bookings where id = p_row.booking_id;
    select * into v_r from app.booking_route(p_row.booking_id);
    select * into v_tr from public.trips where booking_id = p_row.booking_id;
    select * into v_truck from public.trucks where id = v_b.truck_id;
    select * into v_d from public.drivers where id = v_b.driver_id;
    select coalesce(tt.name, v_b.truck_type_slug) into v_type
    from public.truck_types tt where tt.slug = v_b.truck_type_slug;
    v_type := coalesce(v_type, v_b.truck_type_slug);
  end if;

  case p_row.template_key
    when 'load_offer' then
      return jsonb_build_object(
        'ref', v_b.ref,
        'route', coalesce(v_r.from_city, '?') || ' to ' || coalesce(v_r.to_city, '?'),
        'truck', v_type,
        'pickup', app.fmt_ist(v_b.pickup_window_start),
        'rate', app.fmt_rupees((select o.offered_rate_paise from public.booking_offers o
          where o.booking_id = p_row.booking_id and o.transporter_id = p_row.party_id
          order by o.created_at desc limit 1)));
    when 'load_taken' then
      return jsonb_build_object('ref', v_b.ref);
    when 'truck_assigned', 'truck_changed' then
      return jsonb_build_object(
        'ref', v_b.ref, 'vehicle', v_truck.vehicle_number, 'driver', v_d.name,
        -- Shippers talk to TruckBuck, not the driver: the number stays masked.
        'driver_phone', v_d.phone_masked,
        'eta', coalesce(app.fmt_ist(v_tr.eta), 'to be confirmed'));
    when 'driver_assigned', 'driver_changed' then
      return jsonb_build_object(
        'ref', v_b.ref,
        'pickup_time', app.fmt_ist(v_b.pickup_window_start),
        'address', coalesce(v_r.pickup_address, v_r.from_city, ''),
        'map_link', coalesce('https://www.google.com/maps/search/?api=1&query=' || v_r.from_lat || ',' || v_r.from_lng, ''),
        'contact', coalesce(v_r.pickup_contact, ''),
        'instructions', coalesce(nullif(btrim(v_b.instructions), ''), ''));
    when 'driver_quick_replies' then
      return jsonb_build_object('ref', v_b.ref);
    when 'trip_reached_pickup', 'trip_reached_drop' then
      return jsonb_build_object('ref', v_b.ref, 'vehicle', v_truck.vehicle_number);
    when 'trip_loaded' then
      return jsonb_build_object('ref', v_b.ref, 'vehicle', v_truck.vehicle_number,
        'eta', coalesce(app.fmt_ist(v_tr.eta), 'to be confirmed'));
    when 'trip_in_transit_daily' then
      return jsonb_build_object('ref', v_b.ref,
        'location', coalesce(v_tr.last_location_text, 'on the highway'),
        'eta', coalesce(app.fmt_ist(v_tr.eta), 'to be confirmed'));
    when 'delay_notice' then
      return jsonb_build_object('ref', v_b.ref,
        'reason', coalesce((select replace(x.exception_type, '_', ' ') from public.trip_exceptions x
          where x.booking_id = p_row.booking_id order by x.created_at desc limit 1), 'a delay on the road'),
        'eta', coalesce(app.fmt_ist(v_tr.eta), 'to be confirmed'));
    when 'trip_delivered_pod' then
      return jsonb_build_object('ref', v_b.ref,
        'received_by', coalesce((select p.received_by from public.pods p
          where p.booking_id = p_row.booking_id order by p.created_at desc limit 1), 'the consignee'));
    when 'trip_tracking_link' then
      return jsonb_build_object('ref', v_b.ref, 'url', substring(v_text from 'https?://\S+'));
    when 'quote_sent' then
      select * into v_q from public.quotes q
      where q.client_account_id = p_row.client_account_id and q.ref = substring(v_text from 'TB-QT-[0-9]+');
      return jsonb_build_object(
        'name', coalesce((select s.name from public.shippers s where s.id = coalesce(v_q.shipper_id, p_row.party_id)),
          (select e.contact_name from public.enquiries e where e.id = coalesce(v_q.enquiry_id, p_row.enquiry_id)),
          'there'),
        'route', coalesce(v_q.from_city, v_q.pickup_label, '?') || ' to ' || coalesce(v_q.to_city, v_q.drop_label, '?'),
        'truck', coalesce((select tt.name from public.truck_types tt where tt.slug = v_q.truck_type_slug), v_q.truck_type_slug),
        'fare', app.fmt_rupees(v_q.shipper_fare_paise),
        'valid_until', app.fmt_ist(v_q.valid_until));
    when 'document_reupload' then
      -- Written by ops_review_document as 'Please re-upload your <label>: <reason>'.
      return jsonb_build_object(
        'document', coalesce(substring(v_text from 'your (.*?): '), 'document'),
        'reason', coalesce(substring(v_text from ': (.*)$'), v_text));
    else
      raise exception 'No values known for template "%"', p_row.template_key using errcode = '22023';
  end case;
end;
$$;

/** Media sent with a template, as '<bucket>/<path>'. */
create or replace function app.message_media(p_row public.interactions)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case p_row.template_key
    when 'quote_sent' then
      (select 'quote-pdfs/' || q.pdf_path from public.quotes q
       where q.client_account_id = p_row.client_account_id
         and q.ref = substring(coalesce(p_row.summary, '') from 'TB-QT-[0-9]+') and q.pdf_path is not null)
    when 'trip_delivered_pod' then
      (select 'pod-files/' || f.storage_path from public.pod_files f join public.pods p on p.id = f.pod_id
       where p.booking_id = p_row.booking_id order by p.created_at desc, f.created_at limit 1)
  end
$$;

/**
 * Makes a queued outbound row sendable: template and language, recipient,
 * consent, values and media. Never raises: a row that can't be sent is
 * returned 'held' with the reason, so the action that queued it still works.
 */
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
begin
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

create or replace function app.interactions_prepare_outbound()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.direction = 'outbound' and new.channel in ('whatsapp', 'sms') and new.delivery_status = 'queued' then
    new := app.prepare_message(new);
  end if;
  return new;
end;
$$;

create trigger interactions_prepare_outbound before insert on public.interactions
  for each row execute function app.interactions_prepare_outbound();

-- ---------------------------------------------------------------------------
-- 3. Backfill: rows queued before sending existed are not sent days late.
-- ---------------------------------------------------------------------------
select set_config('app.reason', 'Phase 7: messages queued before sending existed are not sent late', true);
update public.interactions
set template_key = split_part(disposition, ':', 2),
    language = nullif(split_part(disposition, ':', 3), ''),
    delivery_status = case when delivery_status = 'queued' then 'cancelled' else delivery_status end,
    last_error = case when delivery_status = 'queued' then 'Queued before sending existed' else last_error end
where disposition like 'template:%';

-- ---------------------------------------------------------------------------
-- 4. Sender queue (service role only).
-- ---------------------------------------------------------------------------
/**
 * Claims up to p_limit due messages for sending (or one row by id), locking
 * them for 10 minutes. Returns everything the sender needs, including the
 * recipient's number, which no staff role can read.
 */
create or replace function public.svc_claim_outbox(p_limit integer default 25, p_id uuid default null)
returns table (id uuid, client_account_id uuid, channel text, template_key text, language text,
  body text, params text[], provider_template text, template_status text, to_e164 text,
  media_path text, attempts integer)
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
      app.try_render(i.client_account_id, i.template_key, i.channel, i.language, i.variables),
      array(select i.variables ->> v from unnest(t.variables) with ordinality as u (v, n) order by u.n),
      t.provider_template, t.status,
      case i.recipient_table
        when 'shipper_contacts' then (select c.phone_e164 from public.shipper_contacts c where c.id = i.recipient_id)
        when 'transporter_contacts' then (select c.phone_e164 from public.transporter_contacts c where c.id = i.recipient_id)
        when 'drivers' then (select d.phone_e164 from public.drivers d where d.id = i.recipient_id)
        when 'enquiries' then (select e.phone_e164 from public.enquiries e where e.id = i.recipient_id)
      end,
      i.media_path, i.attempts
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

/**
 * Records a send attempt. 'failed' retries at 1, 5 and 30 minutes; after
 * the third attempt the row stays failed and the desk gets a task.
 */
create or replace function public.svc_record_send_result(p_id uuid, p_status text, p_provider text,
  p_provider_ref text default null, p_error text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i public.interactions;
  v_status text;
begin
  if p_status not in ('sent', 'held', 'failed') then
    raise exception 'Unknown send status %', p_status using errcode = '23514';
  end if;
  select * into v_i from public.interactions where id = p_id for update;
  if not found then
    raise exception 'Message not found' using errcode = 'P0002';
  end if;

  perform set_config('app.reason', 'Send result: ' || p_status, true);
  if p_status = 'sent' then
    v_status := 'sent';
    update public.interactions
    set delivery_status = 'sent', provider = p_provider, provider_ref = p_provider_ref, sent_at = now(),
      next_attempt_at = null, last_error = null, claimed_at = null
    where id = p_id;
  elsif p_status = 'held' then
    v_status := 'held';
    update public.interactions
    set delivery_status = 'held', provider = p_provider, next_attempt_at = null, last_error = left(p_error, 500),
      claimed_at = null
    where id = p_id;
  elsif v_i.attempts < 3 then
    v_status := 'queued';
    update public.interactions
    set delivery_status = 'queued', provider = p_provider, last_error = left(p_error, 500), claimed_at = null,
      next_attempt_at = now() + case v_i.attempts when 1 then interval '1 minute' when 2 then interval '5 minutes'
        else interval '30 minutes' end
    where id = p_id;
  else
    v_status := 'failed';
    update public.interactions
    set delivery_status = 'failed', provider = p_provider, next_attempt_at = null, last_error = left(p_error, 500),
      claimed_at = null
    where id = p_id;
    insert into public.tasks (client_account_id, kind, title, related_type, related_id, priority, due_at)
    values (v_i.client_account_id, case when v_i.booking_id is not null then 'dispatch' else 'other' end,
      'Message not delivered: ' || coalesce(v_i.template_key, 'message') || ' (' || coalesce(v_i.summary, '') || ')',
      'interactions', v_i.id, 'high', now() + interval '30 minutes');
  end if;
  return v_status;
end;
$$;

revoke all on function public.svc_claim_outbox(integer, uuid) from public, anon, authenticated;
revoke all on function public.svc_record_send_result(uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.svc_claim_outbox(integer, uuid) to service_role;
grant execute on function public.svc_record_send_result(uuid, text, text, text, text) to service_role;
revoke all on function app.prepare_message(public.interactions) from public, anon, authenticated;
revoke all on function app.message_variables(public.interactions) from public, anon, authenticated;
revoke all on function app.resolve_recipient(text, uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Schedule: every minute, cron asks the sender to drain the outbox.
-- ---------------------------------------------------------------------------
create or replace function app.kick_comms_sender()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  if not exists (select 1 from public.interactions
                 where direction = 'outbound' and delivery_status = 'queued'
                   and coalesce(next_attempt_at, created_at) <= now()) then
    return;
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'comms_send_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'comms_cron_secret';
  if v_url is null or v_secret is null then
    return; -- not configured on this project yet
  end if;
  perform net.http_post(url := v_url, body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    timeout_milliseconds := 55000);
end;
$$;
revoke all on function app.kick_comms_sender() from public, anon, authenticated;

/** Lets comms-send check the cron caller's secret against Vault (service role only). */
create or replace function public.svc_cron_secret_ok(p_secret text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_secret, '') <> '' and exists (
    select 1 from vault.decrypted_secrets where name = 'comms_cron_secret' and decrypted_secret = p_secret)
$$;
revoke all on function public.svc_cron_secret_ok(text) from public, anon, authenticated;
grant execute on function public.svc_cron_secret_ok(text) to service_role;

select cron.schedule('ops-comms-send', '* * * * *', 'select app.kick_comms_sender()');

-- ---------------------------------------------------------------------------
-- 6. Console RPCs.
-- ---------------------------------------------------------------------------
/** Outbound and inbound messages for a booking or a party, newest first. */
create or replace function public.ops_messages(p_account uuid, p_booking uuid default null,
  p_party_type text default null, p_party_id uuid default null, p_limit integer default 50)
returns table (id uuid, occurred_at timestamptz, channel text, direction text, template_key text,
  language text, summary text, delivery_status text, last_error text, attempts integer, sent_at timestamptz,
  recipient_masked text, booking_id uuid, booking_ref text, staff_name text, has_media boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_permission(p_account, 'interactions.view') then
    raise exception 'You cannot see messages' using errcode = '42501';
  end if;
  if p_booking is null and p_party_id is null then
    raise exception 'Pick a booking or a party' using errcode = '22023';
  end if;
  return query
    select i.id, i.occurred_at, i.channel, i.direction, i.template_key, i.language, i.summary,
      i.delivery_status, i.last_error, i.attempts, i.sent_at,
      case i.recipient_table
        when 'shipper_contacts' then (select c.phone_masked from public.shipper_contacts c where c.id = i.recipient_id)
        when 'transporter_contacts' then (select c.phone_masked from public.transporter_contacts c where c.id = i.recipient_id)
        when 'drivers' then (select d.phone_masked from public.drivers d where d.id = i.recipient_id)
        when 'enquiries' then (select e.phone_masked from public.enquiries e where e.id = i.recipient_id)
      end,
      i.booking_id, b.ref, s.full_name, i.media_path is not null
    from public.interactions i
    left join public.bookings b on b.id = i.booking_id
    left join public.staff s on s.id = i.staff_id
    where i.client_account_id = p_account
      and i.channel in ('whatsapp', 'sms')
      and (p_booking is null or i.booking_id = p_booking)
      and (p_party_id is null or (i.party_type = p_party_type and i.party_id = p_party_id))
    order by i.occurred_at desc
    limit greatest(1, least(coalesce(p_limit, 50), 200));
end;
$$;
revoke all on function public.ops_messages(uuid, uuid, text, uuid, integer) from public, anon;
grant execute on function public.ops_messages(uuid, uuid, text, uuid, integer) to authenticated;

/** Sends a held, failed or cancelled message again (re-checks contact, consent and values). */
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
  v_i.variables := null;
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
revoke all on function public.ops_retry_message(uuid, text) from public, anon;
grant execute on function public.ops_retry_message(uuid, text) to authenticated;

create or replace function public.ops_cancel_message(p_id uuid, p_reason text)
returns void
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
  if v_i.direction <> 'outbound' or v_i.delivery_status not in ('queued', 'held') then
    raise exception 'Only queued or held messages can be cancelled' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Give a reason' using errcode = '22023';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  update public.interactions
  set delivery_status = 'cancelled', next_attempt_at = null, last_error = 'Cancelled: ' || btrim(p_reason)
  where id = p_id;
end;
$$;
revoke all on function public.ops_cancel_message(uuid, text) from public, anon;
grant execute on function public.ops_cancel_message(uuid, text) to authenticated;

/** Lets the console ask the sender to send one row now (checked again by comms-send). */
create or replace function public.ops_can_send_message(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.interactions i
    where i.id = p_id and i.direction = 'outbound' and i.delivery_status = 'queued'
      and (i.claimed_at is null or i.claimed_at < now() - interval '10 minutes')
      and app.has_permission(i.client_account_id, 'interactions.create'))
$$;
revoke all on function public.ops_can_send_message(uuid) from public, anon;
grant execute on function public.ops_can_send_message(uuid) to authenticated;
