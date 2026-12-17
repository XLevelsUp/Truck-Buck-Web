-- Phase 7 F6: what gets sent, how, and when.
--
-- 1. notification_rules: per automatic message, on or off, WhatsApp or SMS
--    or WhatsApp with SMS as the fallback, and whether it may go out at night.
-- 2. SMS fallback: when the contact gave no WhatsApp consent, or WhatsApp
--    fails for good, the same message goes by SMS once, if there is an
--    approved SMS text (drafts count in the sandbox).
-- 3. Quiet hours (setting quiet_hours, 21:00 to 08:00 IST): messages that are
--    not urgent wait until the morning.
-- 4. A template that was switched off ('disabled') is held, not sent.
--
-- Replies an agent writes in the inbox follow none of these rules except 4.
-- Rollback: supabase/rollbacks/20261209090500_ops_notification_rules.down.sql

-- ---------------------------------------------------------------------------
-- 1. Rules and settings.
-- ---------------------------------------------------------------------------
create table public.notification_rules (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  template_key        text not null check (template_key ~ '^[a-z][a-z0-9_]{2,60}$'),
  party_type          text not null check (party_type in ('shipper', 'transporter', 'driver')),
  enabled             boolean not null default true,
  channels            text not null default 'whatsapp' check (channels in ('whatsapp', 'whatsapp_then_sms', 'sms')),
  urgent              boolean not null default false,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, template_key)
);
comment on table public.notification_rules is
  'PROVISIONAL defaults until the client decides. No row: WhatsApp only, at any hour.';
select app.setup_ops_table('public.notification_rules', 'settings');
-- Written only through ops_save_notification_rule.
revoke insert, update on public.notification_rules from authenticated;

select set_config('app.reason', 'Phase 7 F6: notification rules', true);
insert into public.notification_rules (client_account_id, template_key, party_type, channels, urgent)
select a.id, r.key, r.party, case when r.sms then 'whatsapp_then_sms' else 'whatsapp' end, r.urgent
from public.client_accounts a
cross join (values
  ('load_offer', 'transporter', true, true),
  ('load_taken', 'transporter', false, true),
  ('document_reupload', 'transporter', false, false),
  ('driver_assigned', 'driver', true, true),
  ('driver_changed', 'driver', true, true),
  ('driver_quick_replies', 'driver', false, true),
  ('quote_sent', 'shipper', false, true),
  ('truck_assigned', 'shipper', true, false),
  ('truck_changed', 'shipper', true, true),
  ('trip_tracking_link', 'shipper', true, true),
  ('trip_reached_pickup', 'shipper', false, false),
  ('trip_loaded', 'shipper', false, false),
  ('trip_in_transit_daily', 'shipper', false, false),
  ('delay_notice', 'shipper', true, false),
  ('trip_reached_drop', 'shipper', false, false),
  ('trip_delivered_pod', 'shipper', false, false)
) as r (key, party, sms, urgent);

insert into public.settings (client_account_id, key, value, description)
select a.id, 'quiet_hours', '{"start": "21:00", "end": "08:00"}'::jsonb,
  'PROVISIONAL. IST. Automatic messages that are not urgent wait until the end time. Same start and end: no quiet hours.'
from public.client_accounts a
on conflict (client_account_id, key) do nothing;

-- SMS texts for the messages that may fall back. DLT registration happens
-- outside; the DLT template id is recorded when a text is approved.
insert into public.message_templates (client_account_id, key, channel, language, body, variables)
select a.id, t.key, 'sms', t.lang, t.body, app.template_placeholders(t.body)
from public.client_accounts a
cross join (values
  ('load_offer', 'en', 'TruckBuck load {{ref}}: {{route}}, {{truck}}, pickup {{pickup}}, Rs {{rate}}. Call us to accept.'),
  ('load_offer', 'hi', 'TruckBuck लोड {{ref}}: {{route}}, {{truck}}, पिकअप {{pickup}}, रु {{rate}}. लेने के लिए कॉल करें.'),
  ('load_offer', 'ta', 'TruckBuck லோடு {{ref}}: {{route}}, {{truck}}, பிக்கப் {{pickup}}, ரூ {{rate}}. ஏற்க அழைக்கவும்.'),
  ('driver_assigned', 'en', 'TruckBuck pickup {{ref}}: {{pickup_time}}, {{address}} {{map_link}}'),
  ('driver_assigned', 'hi', 'TruckBuck पिकअप {{ref}}: {{pickup_time}}, {{address}} {{map_link}}'),
  ('driver_assigned', 'ta', 'TruckBuck பிக்கப் {{ref}}: {{pickup_time}}, {{address}} {{map_link}}'),
  ('driver_changed', 'en', 'TruckBuck trip {{ref}} changed. Pickup now: {{pickup_time}}, {{address}} {{map_link}}'),
  ('driver_changed', 'hi', 'TruckBuck ट्रिप {{ref}} बदली है. अब पिकअप: {{pickup_time}}, {{address}} {{map_link}}'),
  ('driver_changed', 'ta', 'TruckBuck பயணம் {{ref}} மாறியது. பிக்கப்: {{pickup_time}}, {{address}} {{map_link}}'),
  ('truck_assigned', 'en', 'TruckBuck {{ref}}: truck {{vehicle}}, driver {{driver}}, ETA {{eta}}.'),
  ('truck_assigned', 'hi', 'TruckBuck {{ref}}: ट्रक {{vehicle}}, ड्राइवर {{driver}}, पहुंचने का समय {{eta}}.'),
  ('truck_assigned', 'ta', 'TruckBuck {{ref}}: லாரி {{vehicle}}, ஓட்டுநர் {{driver}}, வரும் நேரம் {{eta}}.'),
  ('truck_changed', 'en', 'TruckBuck {{ref}} changed: truck {{vehicle}}, driver {{driver}}.'),
  ('truck_changed', 'hi', 'TruckBuck {{ref}} में बदलाव: ट्रक {{vehicle}}, ड्राइवर {{driver}}.'),
  ('truck_changed', 'ta', 'TruckBuck {{ref}} மாற்றம்: லாரி {{vehicle}}, ஓட்டுநர் {{driver}}.'),
  ('trip_tracking_link', 'en', 'Track TruckBuck {{ref}}: {{url}}'),
  ('trip_tracking_link', 'hi', 'TruckBuck {{ref}} ट्रैक करें: {{url}}'),
  ('trip_tracking_link', 'ta', 'TruckBuck {{ref}} கண்காணிக்க: {{url}}'),
  ('delay_notice', 'en', 'TruckBuck {{ref}} is delayed ({{reason}}). New ETA {{eta}}.'),
  ('delay_notice', 'hi', 'TruckBuck {{ref}} में देरी है ({{reason}}). नया समय {{eta}}.'),
  ('delay_notice', 'ta', 'TruckBuck {{ref}} தாமதம் ({{reason}}). புதிய நேரம் {{eta}}.')
) as t (key, lang, body)
on conflict (client_account_id, key, channel, language) do nothing;

-- The SMS sent because this WhatsApp message could not be. At most one.
alter table public.interactions add column fallback_for uuid unique references public.interactions (id);
grant select (fallback_for) on public.interactions to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Helpers.
-- ---------------------------------------------------------------------------
/** The end of the quiet hours p_at falls in, or null. A setting nobody can read means none. */
create or replace function app.quiet_until(p_account uuid, p_at timestamptz)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb := app.setting_json(p_account, 'quiet_hours', null);
  v_start time;
  v_end time;
  v_local timestamp := p_at at time zone 'Asia/Kolkata';
  v_day date := v_local::date;
begin
  v_start := (v ->> 'start')::time;
  v_end := (v ->> 'end')::time;
  if v_start is null or v_end is null or v_start = v_end then
    return null;
  elsif v_start < v_end then
    if v_local::time < v_start or v_local::time >= v_end then
      return null;
    end if;
  elsif v_local::time >= v_start then
    v_day := v_day + 1;
  elsif v_local::time >= v_end then
    return null;
  end if;
  return (v_day + v_end) at time zone 'Asia/Kolkata';
exception when others then
  return null;
end;
$$;
revoke all on function app.quiet_until(uuid, timestamptz) from public, anon, authenticated;

/** The state of the text a message will use (its language, else English); null when there is none. */
create or replace function app.template_status(p_account uuid, p_key text, p_channel text, p_lang text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select t.status from public.message_templates t
  where t.client_account_id = p_account and t.key = p_key and t.channel = p_channel
    and t.language in (coalesce(p_lang, 'en'), 'en')
  order by (t.language = coalesce(p_lang, 'en')) desc
  limit 1
$$;
revoke all on function app.template_status(uuid, text, text, text) from public, anon, authenticated;

/** Is there an SMS text that may be sent? Approved; in the sandbox a draft is enough. */
create or replace function app.sms_ready(p_account uuid, p_key text, p_lang text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(s = 'approved' or (s in ('draft', 'submitted')
    and (select a.is_sandbox from public.client_accounts a where a.id = p_account)), false)
  from (select app.template_status(p_account, p_key, 'sms', p_lang) as s) x
$$;
revoke all on function app.sms_ready(uuid, text, text) from public, anon, authenticated;

/**
 * Makes a queued outbound row sendable: template and language, rule,
 * recipient, consent, values, media and the time it may go. Never raises: a
 * row that can't be sent is returned 'held' (or 'cancelled', when its rule is
 * off) with the reason, so the action that queued it still works.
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
  v_c public.conversations;
  v_rule public.notification_rules;
  v_quiet timestamptz;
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

  -- The rule for this message. Agents' own replies have none.
  if v_row.conversation_id is null then
    select * into v_rule from public.notification_rules r
    where r.client_account_id = v_row.client_account_id and r.template_key = v_row.template_key;
    if v_rule.id is not null then
      if not v_rule.enabled then
        v_row.delivery_status := 'cancelled';
        v_row.last_error := 'Switched off in the notification settings';
        return v_row;
      end if;
      if v_row.fallback_for is null then
        v_row.channel := case v_rule.channels when 'sms' then 'sms' else 'whatsapp' end;
      end if;
    end if;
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
      if v_rule.channels = 'whatsapp_then_sms'
         and app.sms_ready(v_row.client_account_id, v_row.template_key, v_row.language) then
        v_row.channel := 'sms';
      else
        v_row.delivery_status := 'held';
        v_row.last_error := 'No WhatsApp consent from this contact';
        return v_row;
      end if;
    end if;
  end if;

  if app.template_status(v_row.client_account_id, v_row.template_key, v_row.channel, v_row.language) = 'disabled' then
    v_row.delivery_status := 'held';
    v_row.last_error := 'This template is switched off';
    return v_row;
  elsif v_row.channel = 'sms' and not app.sms_ready(v_row.client_account_id, v_row.template_key, v_row.language) then
    v_row.delivery_status := 'held';
    v_row.last_error := 'There is no approved SMS text for this message';
    return v_row;
  end if;

  begin
    v_row.variables := coalesce(v_row.variables, app.message_variables(v_row));
    perform app.render_template(v_row.client_account_id, v_row.template_key, v_row.channel, v_row.language,
      v_row.variables);
    v_row.media_path := case when v_row.channel = 'sms' then null
      else coalesce(v_row.media_path, app.message_media(v_row)) end;
  exception when others then
    v_row.delivery_status := 'held';
    v_row.last_error := sqlerrm;
    return v_row;
  end;

  v_row.delivery_status := 'queued';
  v_row.last_error := null;
  if v_row.next_attempt_at is null then
    v_row.next_attempt_at := now();
    if v_rule.id is not null and not v_rule.urgent then
      v_quiet := app.quiet_until(v_row.client_account_id, now());
      if v_quiet is not null then
        v_row.next_attempt_at := v_quiet;
        v_row.last_error := 'Quiet hours: goes out on ' || app.fmt_ist(v_quiet);
      end if;
    end if;
  end if;
  return v_row;
end;
$$;

/** After WhatsApp failed for good: the same message by SMS, once. False when there is nothing to send. */
create or replace function app.queue_sms_fallback(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i public.interactions;
  v_new uuid;
begin
  select * into v_i from public.interactions where id = p_id;
  if v_i.channel <> 'whatsapp' or v_i.conversation_id is not null or v_i.template_key is null
     or not app.sms_ready(v_i.client_account_id, v_i.template_key, v_i.language)
     or not exists (select 1 from public.notification_rules r where r.client_account_id = v_i.client_account_id
       and r.template_key = v_i.template_key and r.enabled and r.channels = 'whatsapp_then_sms') then
    return false;
  end if;
  perform set_config('app.reason', 'WhatsApp failed, sending by SMS', true);
  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id, enquiry_id,
    staff_id, summary, disposition, template_key, language, variables, recipient_table, recipient_id, delivery_status,
    fallback_for)
  values (v_i.client_account_id, 'sms', 'outbound', v_i.party_type, v_i.party_id, v_i.booking_id, v_i.enquiry_id,
    v_i.staff_id, v_i.summary, v_i.disposition, v_i.template_key, v_i.language, v_i.variables, v_i.recipient_table,
    v_i.recipient_id, 'queued', v_i.id)
  on conflict (fallback_for) do nothing
  returning id into v_new;
  return v_new is not null;
end;
$$;
revoke all on function app.queue_sms_fallback(uuid) from public, anon, authenticated;

-- The two places a message fails for good try the SMS before asking a person
-- (the task), and a retry keeps the channel prepare_message chose.
do $$
declare
  f text;
  d text;
  n text;
begin
  foreach f in array array['public.svc_record_send_result(uuid, text, text, text, text)',
      'public.svc_update_delivery_status(text, text, text, text, timestamptz)'] loop
    d := pg_get_functiondef(f::regprocedure);
    n := replace(d, 'insert into public.tasks', 'if app.queue_sms_fallback(v_i.id) then
      return ''failed'';
    end if;
    insert into public.tasks');
    if (length(n) - length(d)) not between 60 and 120 then
      raise exception '% has changed: add the SMS fallback by hand', f;
    end if;
    execute n;
  end loop;
  d := pg_get_functiondef('public.ops_retry_message(uuid, text)'::regprocedure);
  n := replace(d, 'set delivery_status = v_i.delivery_status,', 'set delivery_status = v_i.delivery_status, channel = v_i.channel,');
  if n = d then
    raise exception 'ops_retry_message has changed: keep the channel by hand';
  end if;
  execute n;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Console.
-- ---------------------------------------------------------------------------
/** Every rule with the state of its texts in English (null: no text). */
create or replace function public.ops_notification_rules(p_account uuid)
returns table (id uuid, template_key text, party_type text, enabled boolean, channels text, urgent boolean,
  whatsapp_status text, sms_status text, updated_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_permission(p_account, 'settings.view') then
    raise exception 'You cannot see settings' using errcode = '42501';
  end if;
  return query select r.id, r.template_key, r.party_type, r.enabled, r.channels, r.urgent,
    app.template_status(p_account, r.template_key, 'whatsapp', 'en'),
    app.template_status(p_account, r.template_key, 'sms', 'en'), r.updated_at
  from public.notification_rules r where r.client_account_id = p_account
  order by array_position(array['shipper', 'transporter', 'driver'], r.party_type), r.template_key;
end;
$$;

create or replace function public.ops_save_notification_rule(p_id uuid, p_enabled boolean, p_channels text,
  p_urgent boolean, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.notification_rules;
begin
  select * into v_r from public.notification_rules where id = p_id for update;
  if v_r.id is null or not app.has_permission(v_r.client_account_id, 'settings.edit') then
    raise exception 'Rule not found' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  if p_channels is null or p_channels not in ('whatsapp', 'whatsapp_then_sms', 'sms') then
    raise exception 'Choose how it is sent' using errcode = '22023';
  end if;
  if p_channels <> 'whatsapp' and app.template_status(v_r.client_account_id, v_r.template_key, 'sms', 'en') is null then
    raise exception 'Write an English SMS text for this message first (Message templates)' using errcode = '22023';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  update public.notification_rules set enabled = coalesce(p_enabled, enabled), channels = p_channels,
    urgent = coalesce(p_urgent, urgent) where id = p_id;
end;
$$;
revoke all on function public.ops_notification_rules(uuid) from public, anon;
revoke all on function public.ops_save_notification_rule(uuid, boolean, text, boolean, text) from public, anon;
grant execute on function public.ops_notification_rules(uuid) to authenticated;
grant execute on function public.ops_save_notification_rule(uuid, boolean, text, boolean, text) to authenticated;
