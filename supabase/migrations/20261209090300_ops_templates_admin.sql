-- Phase 7 F4: the template manager.
--
-- 1. Templates are written only through ops_save_template and
--    ops_set_template_status (direct insert / update is revoked), so the
--    rules below can't be skipped.
-- 2. Maker-checker: draft -> submitted -> approved or rejected, and the person
--    who wrote the text cannot approve it. Meta (WhatsApp) and the DLT
--    registry (SMS) approve on their side first; approving here records their
--    template name or id.
-- 3. Editing an approved template keeps the approved text in use and stores
--    the change as a proposal until it is approved. A typo fix never stops
--    live messages.
-- 4. Placeholders are read from the text, in the order they appear, which is
--    the order Meta numbers them. Templates the system sends on its own may
--    only use the values it can fill in.
--
-- Rollback: supabase/rollbacks/20261209090300_ops_templates_admin.down.sql

alter table public.message_templates
  add column edited_by     uuid references public.staff (id),
  add column reject_reason text,
  add column proposed      jsonb;
comment on column public.message_templates.proposed is
  'A change to an approved template, waiting for approval: body, variables, provider_template, status, edited_by, reject_reason.';
grant select (edited_by, reject_reason, proposed) on public.message_templates to authenticated;

drop policy "staff with templates.create insert" on public.message_templates;
drop policy "staff with templates.edit update" on public.message_templates;
revoke insert, update on public.message_templates from authenticated;
do $$
declare
  v_cols text;
begin
  -- Column-level grants (setup_ops_table) are revoked by column.
  select string_agg(quote_ident(attname), ', ') into v_cols from pg_attribute
  where attrelid = 'public.message_templates'::regclass and attnum > 0 and not attisdropped;
  execute format('revoke insert (%1$s), update (%1$s) on public.message_templates from authenticated', v_cols);
end;
$$;

/** {{names}} in a text, each once, in order of first appearance. */
create or replace function app.template_placeholders(p_body text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(x.name order by x.pos), '{}') from (
    select m[1] as name, min(n) as pos
    from regexp_matches(p_body, '\{\{([a-z][a-z0-9_]*)\}\}', 'g') with ordinality as t (m, n)
    group by m[1]) x
$$;

/** Values the system can fill in for its own templates (see app.message_variables); null for others. */
create or replace function app.template_known_variables(p_key text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_key
    when 'load_offer' then array['ref', 'route', 'truck', 'pickup', 'rate']
    when 'load_taken' then array['ref']
    when 'truck_assigned' then array['ref', 'vehicle', 'driver', 'driver_phone', 'eta']
    when 'truck_changed' then array['ref', 'vehicle', 'driver', 'driver_phone', 'eta']
    when 'driver_assigned' then array['ref', 'pickup_time', 'address', 'map_link', 'contact', 'instructions']
    when 'driver_changed' then array['ref', 'pickup_time', 'address', 'map_link', 'contact', 'instructions']
    when 'driver_quick_replies' then array['ref']
    when 'trip_reached_pickup' then array['ref', 'vehicle']
    when 'trip_reached_drop' then array['ref', 'vehicle']
    when 'trip_loaded' then array['ref', 'vehicle', 'eta']
    when 'trip_in_transit_daily' then array['ref', 'location', 'eta']
    when 'delay_notice' then array['ref', 'reason', 'eta']
    when 'trip_delivered_pod' then array['ref', 'received_by']
    when 'trip_tracking_link' then array['ref', 'url']
    when 'quote_sent' then array['name', 'route', 'truck', 'fare', 'valid_until']
    when 'document_reupload' then array['document', 'reason']
  end
$$;

-- Existing rows: the declared order must match the text, or Meta would put
-- values in the wrong places (Hindi and Tamil word order differs).
select set_config('app.reason', 'Phase 7 F4: placeholders in the order they appear', true);
update public.message_templates t set variables = app.template_placeholders(t.body)
where t.variables is distinct from app.template_placeholders(t.body);

/**
 * Creates or edits a template. Returns its id. A draft, submitted or rejected
 * one is changed in place and goes back to draft; an approved or switched-off
 * one keeps its text and gets a proposal.
 */
create or replace function public.ops_save_template(p_account uuid, p_key text, p_channel text, p_language text,
  p_body text, p_provider_template text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := app.my_staff_id(p_account);
  v_t public.message_templates;
  v_body text := btrim(coalesce(p_body, ''));
  v_name text := nullif(btrim(coalesce(p_provider_template, '')), '');
  v_vars text[] := app.template_placeholders(v_body);
  v_known text[] := app.template_known_variables(p_key);
  v_max integer := case p_channel when 'sms' then 160 else 1024 end;
  v_bad text;
begin
  if not app.has_permission(p_account, 'templates.edit') then
    raise exception 'You cannot edit templates' using errcode = '42501';
  end if;
  if p_channel not in ('whatsapp', 'sms') or p_language not in ('en', 'hi', 'ta') then
    raise exception 'Choose WhatsApp or SMS, and a language' using errcode = '22023';
  end if;
  if p_key !~ '^[a-z][a-z0-9_]{2,60}$' then
    raise exception 'Use small letters, digits and _ in the name' using errcode = '22023';
  end if;
  if char_length(v_body) < 5 or char_length(v_body) > v_max then
    raise exception 'The text must have 5 to % characters', v_max using errcode = '22023';
  end if;
  -- Anything in braces that is not a clean placeholder would be sent as is.
  if regexp_replace(v_body, '\{\{[a-z][a-z0-9_]*\}\}', '', 'g') ~ '[{}]' then
    raise exception 'Write values as {{name}}, in small letters' using errcode = '22023';
  end if;
  if v_known is not null then
    select x into v_bad from unnest(v_vars) x where x <> all (v_known) limit 1;
    if v_bad is not null then
      raise exception 'This message has no value called "%". It can use: %', v_bad, array_to_string(v_known, ', ')
        using errcode = '22023';
    end if;
  end if;
  if v_name is not null and ((p_channel = 'whatsapp' and v_name !~ '^[a-z0-9_]{1,255}$')
      or (p_channel = 'sms' and v_name !~ '^[0-9]{10,25}$')) then
    raise exception '%', case p_channel when 'sms' then 'The DLT template id has digits only'
      else 'The Meta template name has small letters, digits and _ only' end using errcode = '22023';
  end if;

  perform set_config('app.reason', 'Template text edited', true);
  select * into v_t from public.message_templates t
  where t.client_account_id = p_account and t.key = p_key and t.channel = p_channel and t.language = p_language
  for update;
  if not found then
    insert into public.message_templates (client_account_id, key, channel, language, body, variables,
      provider_template, status, edited_by)
    values (p_account, p_key, p_channel, p_language, v_body, v_vars, v_name, 'draft', v_me)
    returning * into v_t;
  elsif v_t.status in ('approved', 'disabled') then
    update public.message_templates set proposed = jsonb_build_object('body', v_body, 'variables', to_jsonb(v_vars),
      'provider_template', coalesce(v_name, provider_template), 'status', 'draft', 'edited_by', v_me)
    where id = v_t.id;
  else
    update public.message_templates set body = v_body, variables = v_vars,
      provider_template = coalesce(v_name, provider_template), status = 'draft', edited_by = v_me, reject_reason = null
    where id = v_t.id;
  end if;
  return v_t.id;
end;
$$;

/**
 * Moves a template (or the proposal on an approved one) along:
 *   submitted  the text is with Meta / DLT
 *   approved   they approved it: needs their name or id, and a second person
 *   rejected   with the reason they gave
 *   discard    drops a proposal
 *   disabled / enabled   switches an approved template off and on
 */
create or replace function public.ops_set_template_status(p_id uuid, p_to text, p_reason text default null,
  p_provider_template text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.message_templates;
  v_me uuid;
  v_is_proposal boolean;
  v_status text;
  v_editor uuid;
  v_name text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into v_t from public.message_templates where id = p_id for update;
  if v_t.id is null or not app.has_permission(v_t.client_account_id, 'templates.edit') then
    raise exception 'Template not found' using errcode = '42501';
  end if;
  v_me := app.my_staff_id(v_t.client_account_id);
  v_is_proposal := v_t.proposed is not null;
  v_status := case when v_is_proposal then v_t.proposed ->> 'status' else v_t.status end;
  v_editor := case when v_is_proposal then (v_t.proposed ->> 'edited_by')::uuid else v_t.edited_by end;
  v_name := coalesce(nullif(btrim(coalesce(p_provider_template, '')), ''),
    case when v_is_proposal then v_t.proposed ->> 'provider_template' else v_t.provider_template end);

  if p_to in ('rejected', 'disabled', 'enabled', 'discard') and char_length(coalesce(v_reason, '')) < 3 then
    raise exception 'Give a reason' using errcode = '22023';
  end if;
  perform set_config('app.reason', coalesce(v_reason, case p_to when 'submitted' then 'Sent for approval'
    when 'approved' then 'Approved' end), true);

  if p_to = 'submitted' and v_status in ('draft', 'rejected') then
    if v_is_proposal then
      update public.message_templates set proposed = (proposed || '{"status":"submitted"}') - 'reject_reason' where id = p_id;
    else
      update public.message_templates set status = 'submitted', reject_reason = null where id = p_id;
    end if;
  elsif p_to = 'approved' and v_status = 'submitted' then
    if v_editor = v_me then
      raise exception 'Someone else must approve the text you wrote' using errcode = '42501', hint = 'maker_checker';
    end if;
    if v_name is null or (v_t.channel = 'whatsapp' and v_name !~ '^[a-z0-9_]{1,255}$')
       or (v_t.channel = 'sms' and v_name !~ '^[0-9]{10,25}$') then
      raise exception '%', case v_t.channel when 'sms' then 'Enter the DLT template id (digits only)'
        else 'Enter the approved Meta template name (small letters, digits and _)' end using errcode = '22023';
    end if;
    if v_is_proposal then
      update public.message_templates set body = proposed ->> 'body',
        variables = array(select jsonb_array_elements_text(proposed -> 'variables')),
        provider_template = v_name, status = 'approved', edited_by = v_editor, reject_reason = null, proposed = null
      where id = p_id;
    else
      update public.message_templates set status = 'approved', provider_template = v_name, reject_reason = null where id = p_id;
    end if;
  elsif p_to = 'rejected' and v_status = 'submitted' then
    if v_is_proposal then
      update public.message_templates
      set proposed = proposed || jsonb_build_object('status', 'rejected', 'reject_reason', v_reason) where id = p_id;
    else
      update public.message_templates set status = 'rejected', reject_reason = v_reason where id = p_id;
    end if;
  elsif p_to = 'discard' and v_is_proposal then
    update public.message_templates set proposed = null where id = p_id;
  elsif p_to = 'disabled' and v_t.status = 'approved' then
    update public.message_templates set status = 'disabled' where id = p_id;
  elsif p_to = 'enabled' and v_t.status = 'disabled' then
    update public.message_templates set status = 'approved' where id = p_id;
  else
    raise exception 'A template that is % cannot become %', v_status, p_to using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.ops_save_template(uuid, text, text, text, text, text) from public, anon;
revoke all on function public.ops_set_template_status(uuid, text, text, text) from public, anon;
grant execute on function public.ops_save_template(uuid, text, text, text, text, text) to authenticated;
grant execute on function public.ops_set_template_status(uuid, text, text, text) to authenticated;
