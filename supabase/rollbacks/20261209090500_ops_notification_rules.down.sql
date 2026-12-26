-- Rollback for 20261209090500_ops_notification_rules.sql (Phase 7 F6).
-- Messages go by WhatsApp only, at any hour, as after F5. SMS copies already
-- sent stay in the history without their link to the WhatsApp message. The
-- seeded SMS texts are removed unless someone has worked on them.

select set_config('app.reason', 'Rollback of ops_notification_rules', true);

drop function if exists public.ops_save_notification_rule(uuid, boolean, text, boolean, text);
drop function if exists public.ops_notification_rules(uuid);

do $do$
declare
  f text;
begin
  foreach f in array array['public.svc_record_send_result(uuid, text, text, text, text)',
      'public.svc_update_delivery_status(text, text, text, text, timestamptz)'] loop
    execute replace(pg_get_functiondef(f::regprocedure), 'if app.queue_sms_fallback(v_i.id) then
      return ''failed'';
    end if;
    insert into public.tasks', 'insert into public.tasks');
  end loop;
  execute replace(pg_get_functiondef('public.ops_retry_message(uuid, text)'::regprocedure),
    ' channel = v_i.channel,', '');
end;
$do$;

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

drop function if exists app.queue_sms_fallback(uuid);
drop function if exists app.sms_ready(uuid, text, text);
drop function if exists app.template_status(uuid, text, text, text);
drop function if exists app.quiet_until(uuid, timestamptz);

alter table public.interactions drop column if exists fallback_for;
drop table if exists public.notification_rules;
delete from public.settings where key = 'quiet_hours';
delete from public.message_templates
where channel = 'sms' and status = 'draft' and edited_by is null and created_by is null
  and key in ('load_offer', 'driver_assigned', 'driver_changed', 'truck_assigned', 'truck_changed',
    'trip_tracking_link', 'delay_notice');
