-- Phase 7 F5: calls inside the console.
--
-- 1. An agent clicks Call; telephony-call (Edge Function) rings the agent's
--    phone and then the customer's. The browser never gets either number:
--    ops_start_call records the call, svc_call_to_place hands both numbers to
--    the service role only.
-- 2. Every call is a call_sessions row (state, times, outcome) with its
--    interactions row (party, booking, duration, note), so calls show in the
--    same history as messages.
-- 3. A finished call needs an outcome before the same agent can start another
--    (setting call_dispositions). Incoming calls nobody answered become
--    'missed' on their own, notify the agent and wait in "To call back".
-- 4. Incoming calls are matched to a contact and routed: the number the
--    provider rang, else an available agent who speaks the caller's language,
--    from the desk that looks after that kind of party.
-- 5. Recordings: private bucket `call-recordings`, new permission
--    interactions.listen (super admin, ops manager, team lead, QA), every
--    play audited.
--
-- Rollback: supabase/rollbacks/20261209090400_ops_telephony.down.sql

-- ---------------------------------------------------------------------------
-- 1. Permission, settings, bucket, agents' phones.
-- ---------------------------------------------------------------------------
alter table public.permissions drop constraint permissions_action_check;
alter table public.permissions add constraint permissions_action_check
  check (action in ('view', 'create', 'edit', 'approve', 'export', 'see_phone', 'manage', 'listen'));
insert into public.permissions (key, module, action, description) values
  ('interactions.listen', 'interactions', 'listen', 'Calls, messages and notes: play call recordings');

-- New accounts get it from the matrix; existing system roles get just this key,
-- so changes made to them since are kept.
do $$
declare
  d text := pg_get_functiondef('app.system_role_matrix()'::regprocedure);
  n text;
begin
  n := replace(d, '''tickets.%'', ''interactions.view'', ''interactions.create'', ''tasks.%''',
    '''tickets.%'', ''interactions.view'', ''interactions.create'', ''interactions.listen'', ''tasks.%''');
  n := replace(n, 'array[''%.view''], array[]::text[]', 'array[''%.view'', ''interactions.listen''], array[]::text[]');
  if n = d or (select count(*) from regexp_matches(n, 'interactions\.listen', 'g')) <> 2 then
    raise exception 'system_role_matrix has changed: add interactions.listen by hand';
  end if;
  execute n;
end;
$$;
select set_config('app.reason', 'Phase 7 F5: who may play call recordings', true);
insert into public.role_permissions (client_account_id, role_id, permission_key)
select r.client_account_id, r.id, 'interactions.listen' from public.roles r
where r.is_system and r.key in ('super_admin', 'ops_manager', 'team_lead', 'qa_auditor')
on conflict (role_id, permission_key) do nothing;

insert into public.settings (client_account_id, key, value, description)
select a.id, 'call_dispositions',
  '[{"key":"booked","label":"Booked"},{"key":"quote","label":"Quote discussed"},{"key":"update","label":"Update given"},{"key":"resolved","label":"Problem solved"},{"key":"callback","label":"Call back later"},{"key":"not_interested","label":"Not interested"},{"key":"no_answer","label":"No answer"},{"key":"busy","label":"Busy"},{"key":"wrong_number","label":"Wrong number"},{"key":"other","label":"Other"}]'::jsonb,
  'PROVISIONAL. Outcomes an agent chooses from after each call. Keep "callback": it asks for a time.'
from public.client_accounts a
on conflict (client_account_id, key) do nothing;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('call-recordings', 'call-recordings', false, 52428800, array['audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4'])
on conflict (id) do nothing;
-- No staff policies: written by telephony-webhook, read through document-url.

create table private.staff_phones (
  staff_id           uuid primary key references public.staff (id) on delete cascade,
  client_account_id  uuid not null references public.client_accounts (id),
  phone_e164         text not null check (phone_e164 ~ '^\+91[0-9]{10}$'),
  updated_at         timestamptz not null default now(),
  unique (client_account_id, phone_e164)
);
revoke all on private.staff_phones from public, anon, authenticated;
comment on table private.staff_phones is
  'The phone each agent''s calls ring on. Set by staff managers; shown masked.';

-- ---------------------------------------------------------------------------
-- 2. Call sessions.
-- ---------------------------------------------------------------------------
create table public.call_sessions (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  interaction_id      uuid not null unique references public.interactions (id),
  staff_id            uuid references public.staff (id),
  direction           text not null check (direction in ('outbound', 'inbound')),
  state               text not null default 'starting' check (state in ('starting', 'ringing', 'answered', 'ended')),
  end_reason          text check (end_reason is null or end_reason in
                        ('completed', 'no_answer', 'busy', 'missed', 'failed', 'timed_out')),
  provider            text,
  provider_ref        text,
  target_table        text check (target_table is null or target_table in ('shipper_contacts', 'transporter_contacts',
                        'drivers', 'enquiries', 'leads', 'conversations')),
  target_id           uuid,
  -- Only for callers who match nobody; never granted to staff.
  from_e164           text,
  other_masked        text,
  language            text,
  started_at          timestamptz not null default now(),
  answered_at         timestamptz,
  ended_at            timestamptz,
  disposition         text,
  disposed_at         timestamptz,
  callback_at         timestamptz,
  followed_up_at      timestamptz,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  check (state <> 'ended' or ended_at is not null)
);
create unique index call_sessions_provider_ref_idx on public.call_sessions (provider, provider_ref)
  where provider_ref is not null;
create index call_sessions_staff_idx on public.call_sessions (staff_id, started_at desc);
create index call_sessions_list_idx on public.call_sessions (client_account_id, started_at desc);
create index call_sessions_target_idx on public.call_sessions (target_id) where target_id is not null;
select app.setup_ops_table('public.call_sessions', 'interactions', array['from_e164', 'provider_ref']);
-- Written only through functions.
revoke insert, update on public.call_sessions from authenticated;
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.call_sessions;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Helpers.
-- ---------------------------------------------------------------------------
/**
 * Closes calls whose provider never reported the end, so a lost event can't
 * block an agent: 3 minutes of ringing, 3 hours of talking.
 */
create or replace function app.expire_calls(p_account uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('app.reason', 'No end reported by the phone provider', true);
  update public.call_sessions
  set state = 'ended', ended_at = now(), end_reason = 'timed_out',
    disposition = case when answered_at is null then case direction when 'inbound' then 'missed' else 'no_answer' end end,
    disposed_at = case when answered_at is null then now() end
  where client_account_id = p_account and state <> 'ended'
    and ((answered_at is null and started_at < now() - interval '3 minutes')
      or started_at < now() - interval '3 hours');
end;
$$;
revoke all on function app.expire_calls(uuid) from public, anon, authenticated;

/** Who a number belongs to: a driver, then a transporter contact, then a shipper contact. */
create or replace function app.match_caller(p_e164 text, p_account uuid)
returns table (account uuid, party_type text, party_id uuid, contact_table text, contact_id uuid, lang text)
language sql
stable
security definer
set search_path = ''
as $$
  select x.account, x.party_type, x.party_id, x.contact_table, x.contact_id, coalesce(x.lang, 'en') from (
    select 1 as n, d.client_account_id as account, 'driver' as party_type, d.id as party_id,
      'drivers' as contact_table, d.id as contact_id, d.languages[1] as lang, true as main
    from public.drivers d where d.phone_e164 = p_e164 and d.status = 'active'
    union all
    select 2, c.client_account_id, 'transporter', c.transporter_id, 'transporter_contacts', c.id, c.preferred_language, c.is_primary
    from public.transporter_contacts c where c.phone_e164 = p_e164
    union all
    select 3, c.client_account_id, 'shipper', c.shipper_id, 'shipper_contacts', c.id, c.preferred_language, c.is_primary
    from public.shipper_contacts c where c.phone_e164 = p_e164
  ) x join public.client_accounts a on a.id = x.account
  where p_account is null or x.account = p_account
  order by a.is_sandbox, x.n, x.main desc
  limit 1
$$;
revoke all on function app.match_caller(text, uuid) from public, anon, authenticated;

/** What a call row points at, for the call bar and the call list. */
create or replace function app.call_names(p_call public.call_sessions)
returns table (party_name text, contact_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select case p_call.target_table
      when 'shipper_contacts' then (select s.name from public.shipper_contacts c join public.shippers s on s.id = c.shipper_id where c.id = p_call.target_id)
      when 'transporter_contacts' then (select t.name from public.transporter_contacts c join public.transporters t on t.id = c.transporter_id where c.id = p_call.target_id)
      when 'drivers' then (select d.name from public.drivers d where d.id = p_call.target_id)
      when 'enquiries' then (select coalesce(e.contact_name, e.ref) from public.enquiries e where e.id = p_call.target_id)
      when 'leads' then (select coalesce(l.name, 'Lead ' || l.ref) from public.leads l where l.id = p_call.target_id)
    end,
    case p_call.target_table
      when 'shipper_contacts' then (select c.name from public.shipper_contacts c where c.id = p_call.target_id)
      when 'transporter_contacts' then (select c.name from public.transporter_contacts c where c.id = p_call.target_id)
    end
$$;
revoke all on function app.call_names(public.call_sessions) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Console: starting, ending and closing off a call.
-- ---------------------------------------------------------------------------
/**
 * Records an outgoing call and returns its id; telephony-call then places it.
 * Target: shipper, transporter, driver, trip (a booking's driver), enquiry, lead
 * or conversation.
 */
create or replace function public.ops_start_call(p_target text, p_id uuid, p_booking uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid;
  v_ok boolean;
  v_party_type text;
  v_party_id uuid;
  v_table text;
  v_tid uuid;
  v_masked text;
  v_lang text;
  v_enquiry uuid;
  v_me uuid;
  v_int uuid;
  v_call uuid;
  v_conv public.conversations;
  v_lead public.leads;
  v_booking uuid := p_booking;
begin
  case p_target
    when 'shipper' then
      select c.client_account_id, 'shipper', c.shipper_id, 'shipper_contacts', c.id, c.phone_masked, c.preferred_language
      into v_account, v_party_type, v_party_id, v_table, v_tid, v_masked, v_lang
      from public.shipper_contacts c where c.shipper_id = p_id order by c.is_primary desc, c.created_at limit 1;
      v_ok := app.has_permission(v_account, 'shippers.view');
    when 'transporter' then
      select c.client_account_id, 'transporter', c.transporter_id, 'transporter_contacts', c.id, c.phone_masked, c.preferred_language
      into v_account, v_party_type, v_party_id, v_table, v_tid, v_masked, v_lang
      from public.transporter_contacts c where c.transporter_id = p_id order by c.is_primary desc, c.created_at limit 1;
      v_ok := app.has_permission(v_account, 'transporters.view');
    when 'driver' then
      select d.client_account_id, 'driver', d.id, 'drivers', d.id, d.phone_masked, d.languages[1]
      into v_account, v_party_type, v_party_id, v_table, v_tid, v_masked, v_lang
      from public.drivers d where d.id = p_id;
      v_ok := app.has_permission(v_account, 'transporters.view') or app.has_permission(v_account, 'trips.view');
    when 'trip' then
      select d.client_account_id, 'driver', d.id, 'drivers', d.id, d.phone_masked, d.languages[1], b.id
      into v_account, v_party_type, v_party_id, v_table, v_tid, v_masked, v_lang, v_booking
      from public.bookings b join public.drivers d on d.id = b.driver_id where b.id = p_id;
      v_ok := app.has_permission(v_account, 'trips.view');
    when 'enquiry' then
      select e.client_account_id, 'unknown', 'enquiries', e.id, e.phone_masked, e.id
      into v_account, v_party_type, v_table, v_tid, v_masked, v_enquiry
      from public.enquiries e where e.id = p_id and e.phone_e164 is not null;
      v_ok := app.has_permission(v_account, 'enquiries.view');
    when 'lead' then
      select * into v_lead from public.leads l where l.id = p_id and l.phone_e164 is not null;
      v_account := v_lead.client_account_id;
      v_party_type := 'unknown'; v_table := 'leads'; v_tid := v_lead.id; v_masked := v_lead.phone_masked;
      v_ok := v_lead.id is not null and app.can_read_lead(v_account, v_lead.type);
    when 'conversation' then
      select * into v_conv from public.conversations c where c.id = p_id;
      v_account := v_conv.client_account_id;
      v_party_type := v_conv.party_type; v_party_id := v_conv.party_id; v_masked := v_conv.from_masked;
      v_table := coalesce(v_conv.contact_table, 'conversations'); v_tid := coalesce(v_conv.contact_id, v_conv.id);
      v_lang := app.contact_language(v_conv.contact_table, v_conv.contact_id);
      v_booking := coalesce(v_booking, v_conv.booking_id);
      v_ok := app.has_permission(v_account, 'interactions.view');
    else
      raise exception 'Unknown call target %', p_target using errcode = '22023';
  end case;
  if v_tid is null or not coalesce(v_ok, false) or not app.has_permission(v_account, 'interactions.create') then
    raise exception 'No number to call, or you cannot call it' using errcode = '42501';
  end if;
  if v_booking is not null and not exists (select 1 from public.bookings b
      where b.id = v_booking and b.client_account_id = v_account) then
    raise exception 'Booking not found' using errcode = '42501';
  end if;

  v_me := app.my_staff_id(v_account);
  -- One call at a time, also for two quick clicks.
  perform pg_advisory_xact_lock(hashtextextended('call:' || v_me::text, 0));
  perform app.expire_calls(v_account);
  if not exists (select 1 from private.staff_phones p where p.staff_id = v_me) then
    raise exception 'Your phone number is not set up. Ask your ops manager to add it under Staff.'
      using errcode = '23514', hint = 'no_agent_phone';
  end if;
  if exists (select 1 from public.call_sessions c where c.staff_id = v_me and c.state <> 'ended') then
    raise exception 'You are already on a call' using errcode = '23514', hint = 'on_call';
  end if;
  if exists (select 1 from public.call_sessions c where c.staff_id = v_me and c.state = 'ended' and c.disposed_at is null) then
    raise exception 'Choose an outcome for your last call first' using errcode = '23514', hint = 'disposition_needed';
  end if;

  perform set_config('app.reason', 'Call started', true);
  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id, enquiry_id, staff_id)
  values (v_account, 'call', 'outbound', v_party_type, v_party_id, v_booking, v_enquiry, v_me)
  returning id into v_int;
  insert into public.call_sessions (client_account_id, interaction_id, staff_id, direction, target_table, target_id,
    other_masked, language)
  values (v_account, v_int, v_me, 'outbound', v_table, v_tid, v_masked, v_lang)
  returning id into v_call;
  -- Earlier missed calls and promised call-backs to this contact are now handled.
  update public.call_sessions set followed_up_at = now()
  where client_account_id = v_account and target_id = v_tid and id <> v_call and followed_up_at is null
    and (callback_at is not null or disposition = 'missed');
  return v_call;
end;
$$;

/** May the caller end this call? (their own, still going) */
create or replace function public.ops_can_end_call(p_call uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.call_sessions c
    where c.id = p_call and c.state <> 'ended' and c.staff_id = app.my_staff_id(c.client_account_id))
$$;

/**
 * The caller's current call, or their last one while it still needs an
 * outcome; null when there is none. With the party's live bookings, so the
 * agent has them on screen before saying hello.
 */
create or replace function public.ops_my_call(p_account uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me uuid := app.my_staff_id(p_account);
  v_c public.call_sessions;
  v_i public.interactions;
  v_n record;
begin
  if v_me is null or not app.has_permission(p_account, 'interactions.create') then
    return null;
  end if;
  if exists (select 1 from public.call_sessions c where c.client_account_id = p_account and c.state <> 'ended'
      and c.started_at < now() - interval '3 minutes') then
    perform app.expire_calls(p_account);
  end if;
  select * into v_c from public.call_sessions c
  where c.staff_id = v_me and (c.state <> 'ended' or c.disposed_at is null)
  order by (c.state <> 'ended') desc, c.started_at desc limit 1;
  if v_c.id is null then
    return null;
  end if;
  select * into v_i from public.interactions where id = v_c.interaction_id;
  select * into v_n from app.call_names(v_c);
  return jsonb_build_object(
    'id', v_c.id, 'direction', v_c.direction, 'state', v_c.state, 'end_reason', v_c.end_reason,
    'started_at', v_c.started_at, 'answered_at', v_c.answered_at, 'ended_at', v_c.ended_at,
    'party_type', v_i.party_type, 'party_id', v_i.party_id, 'party_name', v_n.party_name,
    'contact_name', v_n.contact_name, 'masked', v_c.other_masked, 'language', coalesce(v_c.language, 'en'),
    'booking_id', v_i.booking_id, 'enquiry_id', v_i.enquiry_id,
    'bookings', case when v_i.party_id is null or not app.has_permission(p_account, 'bookings.view') then '[]'::jsonb else
      coalesce((select jsonb_agg(x order by x.pickup desc) from (
        select b.id, b.ref, b.status, r.from_city, r.to_city, b.pickup_window_start as pickup
        from public.bookings b left join lateral app.booking_route(b.id) r on true
        where b.client_account_id = p_account and b.status not in ('closed', 'cancelled', 'settled')
          and case v_i.party_type when 'shipper' then b.shipper_id = v_i.party_id
            when 'transporter' then b.transporter_id = v_i.party_id
            when 'driver' then b.driver_id = v_i.party_id else false end
        order by b.pickup_window_start desc limit 5) x), '[]'::jsonb) end,
    'dispositions', app.setting_json(p_account, 'call_dispositions', '[{"key":"other","label":"Other"}]'::jsonb));
end;
$$;

/** The outcome of a finished call. Required before the next one. */
create or replace function public.ops_set_call_disposition(p_call uuid, p_disposition text, p_note text default null,
  p_booking uuid default null, p_callback_at timestamptz default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.call_sessions;
begin
  select * into v_c from public.call_sessions where id = p_call for update;
  if v_c.id is null or not app.has_permission(v_c.client_account_id, 'interactions.create')
     or (v_c.staff_id is distinct from app.my_staff_id(v_c.client_account_id)
         and not app.has_permission(v_c.client_account_id, 'bookings.approve')) then
    raise exception 'Call not found' using errcode = '42501';
  end if;
  if v_c.state <> 'ended' then
    raise exception 'The call is still going' using errcode = '22023';
  end if;
  if not exists (select 1 from jsonb_array_elements(app.setting_json(v_c.client_account_id, 'call_dispositions',
      '[{"key":"other"}]'::jsonb)) d where d ->> 'key' = p_disposition) then
    raise exception 'Choose an outcome' using errcode = '22023';
  end if;
  if p_disposition = 'callback' and (p_callback_at is null or p_callback_at < now() - interval '5 minutes') then
    raise exception 'Choose when to call back' using errcode = '22023';
  end if;
  if char_length(coalesce(p_note, '')) > 1000 then
    raise exception 'The note can have at most 1000 characters' using errcode = '22023';
  end if;
  if p_booking is not null and not exists (select 1 from public.bookings b
      where b.id = p_booking and b.client_account_id = v_c.client_account_id) then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  perform set_config('app.reason', 'Call outcome', true);
  update public.call_sessions set disposition = p_disposition, disposed_at = now(),
    callback_at = case when p_disposition = 'callback' then p_callback_at end,
    followed_up_at = null
  where id = p_call;
  update public.interactions set disposition = p_disposition, summary = nullif(btrim(coalesce(p_note, '')), ''),
    booking_id = coalesce(p_booking, booking_id)
  where id = v_c.interaction_id;
end;
$$;

/** Calls, newest first. Scope: mine, team or callback (missed and promised, soonest first). */
create or replace function public.ops_calls(p_account uuid, p_scope text default 'mine', p_limit integer default 100)
returns table (id uuid, direction text, state text, end_reason text, started_at timestamptz, duration_seconds integer,
  staff_name text, party_type text, party_id uuid, party_name text, contact_name text, other_masked text,
  booking_id uuid, booking_ref text, disposition text, note text, callback_at timestamptz, has_recording boolean,
  call_target text, call_target_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_me uuid := app.my_staff_id(p_account);
begin
  if not app.has_permission(p_account, 'interactions.view') then
    raise exception 'You cannot see calls' using errcode = '42501';
  end if;
  return query
    select c.id, c.direction, c.state, c.end_reason, c.started_at, i.duration_seconds, s.full_name, i.party_type,
      i.party_id, n.party_name, n.contact_name, c.other_masked, i.booking_id, b.ref, c.disposition, i.summary,
      c.callback_at, i.recording_path is not null,
      case when c.target_table in ('shipper_contacts', 'transporter_contacts', 'drivers') then i.party_type
        when c.target_table = 'enquiries' then 'enquiry' when c.target_table = 'leads' then 'lead'
        when c.target_table = 'conversations' then 'conversation' end,
      case when c.target_table in ('shipper_contacts', 'transporter_contacts', 'drivers') then i.party_id else c.target_id end
    from public.call_sessions c
    join public.interactions i on i.id = c.interaction_id
    left join public.staff s on s.id = c.staff_id
    left join public.bookings b on b.id = i.booking_id
    left join lateral app.call_names(c) n on true
    where c.client_account_id = p_account
      and case p_scope
        when 'mine' then c.staff_id = v_me
        when 'callback' then c.followed_up_at is null and (c.callback_at is not null or c.disposition = 'missed')
          and c.started_at > now() - interval '7 days'
        else true end
    order by case when p_scope = 'callback' then coalesce(c.callback_at, c.started_at) end, c.started_at desc
    limit greatest(1, least(coalesce(p_limit, 100), 300));
end;
$$;

/** Lets document-url sign a recording: interactions.listen, audited. */
create or replace function public.ops_call_recording_access(p_call uuid)
returns table (bucket text, storage_path text, file_name text, mime_type text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i public.interactions;
begin
  select i.* into v_i from public.call_sessions c join public.interactions i on i.id = c.interaction_id where c.id = p_call;
  if v_i.id is null or v_i.recording_path is null or v_i.recording_path not like 'call-recordings/%'
     or not app.has_permission(v_i.client_account_id, 'interactions.listen') then
    raise exception 'Not found or you cannot play this recording' using errcode = '42501';
  end if;
  perform audit.record(v_i.client_account_id, 'interactions', v_i.id::text, 'REVEAL', array['recording_path'], null,
    jsonb_build_object('booking_id', v_i.booking_id), 'Played a call recording');
  return query select 'call-recordings'::text, substr(v_i.recording_path, char_length('call-recordings/') + 1),
    regexp_replace(v_i.recording_path, '^.*/', ''), null::text;
end;
$$;

/** The phone an agent's calls ring on; an empty number removes it. */
create or replace function public.ops_set_agent_phone(p_staff uuid, p_phone text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_s public.staff;
  v_phone text := app.normalise_e164(p_phone);
begin
  select * into v_s from public.staff where id = p_staff;
  if v_s.id is null or not app.has_permission(v_s.client_account_id, 'staff.edit') then
    raise exception 'Staff member not found' using errcode = '42501';
  end if;
  if v_phone is null then
    delete from private.staff_phones where staff_id = p_staff;
  else
    if v_phone !~ '^\+91[0-9]{10}$' then
      raise exception 'Enter a 10-digit number' using errcode = '22023';
    end if;
    if exists (select 1 from private.staff_phones p where p.client_account_id = v_s.client_account_id
        and p.phone_e164 = v_phone and p.staff_id <> p_staff) then
      raise exception 'Another staff member has this number' using errcode = '23514';
    end if;
    insert into private.staff_phones (staff_id, client_account_id, phone_e164) values (p_staff, v_s.client_account_id, v_phone)
    on conflict (staff_id) do update set phone_e164 = excluded.phone_e164, updated_at = now();
  end if;
  perform audit.record(v_s.client_account_id, 'staff', p_staff::text, 'UPDATE', array['agent_phone'], null, null,
    case when v_phone is null then 'Calling number removed' else 'Calling number set' end);
end;
$$;

/** Masked calling numbers, for the staff screen. */
create or replace function public.ops_agent_phones(p_account uuid)
returns table (staff_id uuid, phone_masked text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.staff_id, '+91 •••••• ' || right(p.phone_e164, 4) from private.staff_phones p
  where p.client_account_id = p_account and app.has_permission(p_account, 'staff.edit')
$$;

-- ---------------------------------------------------------------------------
-- 5. Service role: placing calls and what the provider reports.
-- ---------------------------------------------------------------------------
/** Both numbers for a call just started, once. */
create or replace function public.svc_call_to_place(p_call uuid, p_provider text)
returns table (agent_e164 text, customer_e164 text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.call_sessions;
begin
  perform set_config('app.reason', 'Ringing', true);
  update public.call_sessions set state = 'ringing', provider = p_provider
  where id = p_call and state = 'starting' and direction = 'outbound' returning * into v_c;
  if v_c.id is null then
    return;
  end if;
  return query select (select p.phone_e164 from private.staff_phones p where p.staff_id = v_c.staff_id),
    case v_c.target_table
      when 'shipper_contacts' then (select c.phone_e164 from public.shipper_contacts c where c.id = v_c.target_id)
      when 'transporter_contacts' then (select c.phone_e164 from public.transporter_contacts c where c.id = v_c.target_id)
      when 'drivers' then (select d.phone_e164 from public.drivers d where d.id = v_c.target_id)
      when 'enquiries' then (select e.phone_e164 from public.enquiries e where e.id = v_c.target_id)
      when 'leads' then (select l.phone_e164 from public.leads l where l.id = v_c.target_id)
      when 'conversations' then (select c.from_e164 from public.conversations c where c.id = v_c.target_id)
    end;
end;
$$;

/**
 * What the provider reported: placed (its reference), answered, ended,
 * recording. Found by our id or by the provider's reference. Repeats and late
 * events change nothing. Returns the call's state, or null when unknown.
 */
create or replace function public.svc_call_event(p_event text, p_call uuid default null, p_provider text default null,
  p_ref text default null, p_at timestamptz default now(), p_reason text default null, p_recording_path text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.call_sessions;
  v_reason text;
  v_at timestamptz;
begin
  select * into v_c from public.call_sessions c
  where (p_call is not null and c.id = p_call) or (p_call is null and c.provider = p_provider and c.provider_ref = p_ref)
  for update;
  if v_c.id is null then
    return null;
  end if;
  v_at := greatest(least(coalesce(p_at, now()), now()), v_c.started_at);
  perform set_config('app.reason', 'Phone provider: ' || p_event, true);

  if p_event = 'placed' and v_c.provider_ref is null then
    update public.call_sessions set provider_ref = p_ref where id = v_c.id;
  elsif p_event = 'answered' and v_c.state in ('starting', 'ringing') then
    update public.call_sessions set state = 'answered', answered_at = v_at where id = v_c.id;
  elsif p_event = 'ended' and v_c.state <> 'ended' then
    v_reason := case
      when v_c.answered_at is not null then 'completed'
      when p_reason = 'failed' then 'failed'
      when v_c.direction = 'inbound' then 'missed'
      when p_reason = 'busy' then 'busy'
      else 'no_answer' end;
    update public.call_sessions set state = 'ended', ended_at = greatest(v_at, answered_at), end_reason = v_reason,
      -- A call nobody took part in needs no outcome from the agent.
      disposition = case when v_reason in ('missed', 'failed') then v_reason end,
      disposed_at = case when v_reason in ('missed', 'failed') then now() end
    where id = v_c.id returning * into v_c;
    update public.interactions set
      duration_seconds = case when v_c.answered_at is null then 0
        else extract(epoch from v_c.ended_at - v_c.answered_at)::integer end,
      disposition = v_c.disposition, provider = v_c.provider
    where id = v_c.interaction_id;
    if v_reason = 'missed' and v_c.staff_id is not null then
      insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
      values (v_c.client_account_id, v_c.staff_id, 'system', 'Missed call',
        coalesce((select n.party_name from app.call_names(v_c) n), v_c.other_masked), '/calls?show=callback');
    end if;
  elsif p_event = 'recording' and p_recording_path like 'call-recordings/%' then
    update public.interactions set recording_path = p_recording_path where id = v_c.interaction_id and recording_path is null;
  end if;
  return (select c.state from public.call_sessions c where c.id = v_c.id);
end;
$$;

/**
 * An incoming call. p_to is the business number called (private.whatsapp_numbers
 * maps it to an account), p_agent the agent number already ringing, if the
 * provider chose one. Returns { call_id, agent_e164 } for the provider to connect.
 */
create or replace function public.svc_call_incoming(p_provider text, p_ref text, p_from text, p_to text default null,
  p_agent text default null, p_language text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from text := app.normalise_e164(p_from);
  v_agent text := app.normalise_e164(p_agent);
  v_account uuid;
  v_m record;
  v_staff uuid;
  v_lang text;
  v_int uuid;
  v_call uuid;
  v_masked text;
begin
  if p_ref is null or v_from is null then
    raise exception 'Call reference and caller are required' using errcode = '22023';
  end if;
  select c.id, c.staff_id into v_call, v_staff from public.call_sessions c where c.provider = p_provider and c.provider_ref = p_ref;
  if v_call is not null then
    return jsonb_build_object('call_id', v_call, 'duplicate', true,
      'agent_e164', (select p.phone_e164 from private.staff_phones p where p.staff_id = v_staff));
  end if;

  v_account := coalesce((select n.client_account_id from private.whatsapp_numbers n where n.phone_number_id = p_to),
    (select p.client_account_id from private.staff_phones p join public.client_accounts a on a.id = p.client_account_id
     where p.phone_e164 = v_agent order by a.is_sandbox limit 1));
  select * into v_m from app.match_caller(v_from, v_account);
  v_account := coalesce(v_account, v_m.account,
    (select a.id from public.client_accounts a order by a.is_sandbox, a.created_at limit 1));
  v_lang := coalesce(case when p_language in ('en', 'hi', 'ta') then p_language end, v_m.lang, 'en');
  v_masked := '+91 •••••• ' || right(v_from, 4);
  perform app.expire_calls(v_account);

  if v_agent is not null then
    select p.staff_id into v_staff from private.staff_phones p
    where p.client_account_id = v_account and p.phone_e164 = v_agent;
  else
    select s.id into v_staff
    from public.staff s
    join private.staff_phones p on p.staff_id = s.id
    join public.agent_presence a on a.staff_id = s.id and a.status = 'available'
    join public.roles r on r.id = s.role_id
    where s.client_account_id = v_account and s.active and app.role_has_permission(s.role_id, 'interactions.create')
      and not exists (select 1 from public.call_sessions c where c.staff_id = s.id
        and (c.state <> 'ended' or c.disposed_at is null))
    order by (v_lang = any (s.languages)) desc,
      (r.key = case v_m.party_type when 'driver' then 'trip_agent' when 'transporter' then 'dispatch_agent'
        else 'shipper_agent' end) desc,
      (select max(c.started_at) from public.call_sessions c where c.staff_id = s.id) nulls first
    limit 1
    for update of s skip locked;
  end if;

  perform set_config('app.reason', 'Incoming call', true);
  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, staff_id, provider)
  values (v_account, 'call', 'inbound', coalesce(v_m.party_type, 'unknown'), v_m.party_id, v_staff, p_provider)
  returning id into v_int;
  insert into public.call_sessions (client_account_id, interaction_id, staff_id, direction, state, provider, provider_ref,
    target_table, target_id, from_e164, other_masked, language)
  values (v_account, v_int, v_staff, 'inbound', 'ringing', p_provider, p_ref, v_m.contact_table, v_m.contact_id,
    case when v_m.contact_id is null then v_from end, v_masked, v_lang)
  returning id into v_call;
  return jsonb_build_object('call_id', v_call,
    'agent_e164', (select p.phone_e164 from private.staff_phones p where p.staff_id = v_staff));
end;
$$;

revoke all on function public.ops_start_call(text, uuid, uuid) from public, anon;
revoke all on function public.ops_can_end_call(uuid) from public, anon;
revoke all on function public.ops_my_call(uuid) from public, anon;
revoke all on function public.ops_set_call_disposition(uuid, text, text, uuid, timestamptz) from public, anon;
revoke all on function public.ops_calls(uuid, text, integer) from public, anon;
revoke all on function public.ops_call_recording_access(uuid) from public, anon;
revoke all on function public.ops_set_agent_phone(uuid, text) from public, anon;
revoke all on function public.ops_agent_phones(uuid) from public, anon;
grant execute on function public.ops_start_call(text, uuid, uuid) to authenticated;
grant execute on function public.ops_can_end_call(uuid) to authenticated;
grant execute on function public.ops_my_call(uuid) to authenticated;
grant execute on function public.ops_set_call_disposition(uuid, text, text, uuid, timestamptz) to authenticated;
grant execute on function public.ops_calls(uuid, text, integer) to authenticated;
grant execute on function public.ops_call_recording_access(uuid) to authenticated;
grant execute on function public.ops_set_agent_phone(uuid, text) to authenticated;
grant execute on function public.ops_agent_phones(uuid) to authenticated;
revoke all on function public.svc_call_to_place(uuid, text) from public, anon, authenticated;
revoke all on function public.svc_call_event(text, uuid, text, text, timestamptz, text, text) from public, anon, authenticated;
revoke all on function public.svc_call_incoming(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.svc_call_to_place(uuid, text) to service_role;
grant execute on function public.svc_call_event(text, uuid, text, text, timestamptz, text, text) to service_role;
grant execute on function public.svc_call_incoming(text, text, text, text, text, text) to service_role;
