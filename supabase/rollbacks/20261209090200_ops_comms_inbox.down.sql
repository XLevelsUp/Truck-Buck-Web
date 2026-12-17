-- Rollback for 20261209090200_ops_comms_inbox.sql (Phase 7 F3: shared inbox).
-- Removes the inbox functions, the live updates and the free-text column, and
-- restores the F1 / F2 versions of the sender queue and attachment access.
-- Deploy the F2 comms-send and document-url right after this. Free-text
-- messages keep their summary. Files in the outbound-media bucket and the
-- bucket itself are left for a manual clean-up (Storage forbids deleting a
-- bucket that has files). Replies still waiting to go out are cancelled.

select set_config('app.reason', 'Phase 7 F3 rollback', true);
update public.interactions set delivery_status = 'cancelled', last_error = 'Cancelled: inbox rolled back'
where delivery_status in ('queued', 'held') and (message_body is not null or recipient_table = 'conversations');

drop function if exists public.ops_send_message(uuid, text, text, text, jsonb, text);
drop function if exists public.ops_template_values(uuid, text);
drop function if exists public.ops_link_conversation(uuid, uuid);
drop function if exists public.ops_close_conversation(uuid, text);
drop function if exists public.ops_assign_conversation(uuid, uuid, text);
drop function if exists public.ops_mark_conversation_read(uuid);
drop function if exists public.ops_conversation_context(uuid);
drop function if exists public.ops_conversation_messages(uuid, integer);
drop function if exists public.ops_inbox(uuid, text, text, text, uuid, integer);
drop function if exists app.conversation_for_update(uuid);

drop trigger if exists conversations_starts_closed on public.conversations;
drop function if exists app.conversation_starts_closed();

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

drop function if exists public.svc_claim_outbox(integer, uuid);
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
revoke all on function public.svc_claim_outbox(integer, uuid) from public, anon, authenticated;
grant execute on function public.svc_claim_outbox(integer, uuid) to service_role;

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

drop function if exists app.contact_language(text, uuid);
drop function if exists app.contact_opted_in(text, uuid);
drop function if exists app.conversation_window_open(timestamptz);

do $$
begin
  if exists (select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversations') then
    alter publication supabase_realtime drop table public.conversations;
  end if;
end;
$$;

drop policy if exists outbound_media_upload on storage.objects;
delete from public.settings where key = 'inbox_reply_minutes';
drop index if exists public.conversations_assigned_idx;
drop index if exists public.interactions_recipient_idx;
update public.interactions set recipient_table = null, recipient_id = null where recipient_table = 'conversations';
alter table public.interactions drop constraint interactions_recipient_table_check;
alter table public.interactions add constraint interactions_recipient_table_check check (
  recipient_table is null or recipient_table in
    ('shipper_contacts', 'transporter_contacts', 'drivers', 'enquiries'));
alter table public.interactions drop column if exists message_body;
