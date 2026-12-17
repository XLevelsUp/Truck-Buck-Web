-- Phase 8 F1: the ticket desk.
--
--   1. The business clock: deadlines run only in business hours, never on
--      holidays.
--   2. Two deadlines per ticket (first reply, solved). The second one stops
--      while we wait for the customer.
--   3. Every write goes through an ops_* function; direct writes are revoked.
--   4. One-click tickets from a call, a chat or a trip exception. Accident and
--      damage exceptions open one by themselves.
--   5. A message to the customer when a ticket is opened.
--
-- Rollback: supabase/rollbacks/20261217090000_ops_tickets.down.sql

select set_config('app.reason', 'Phase 8 tickets (migration)', true);

-- ---------------------------------------------------------------------------
-- 1. Settings and columns.
-- ---------------------------------------------------------------------------
insert into public.settings (client_account_id, key, value, description)
select a.id, k.key, k.value, k.description from public.client_accounts a
cross join (values
  ('ticket_sla', '{"urgent": {"reply": 15, "solve": 240}, "high": {"reply": 30, "solve": 480}, "normal": {"reply": 120, "solve": 1440}, "low": {"reply": 240, "solve": 2880}}'::jsonb,
   'Ticket deadlines in business minutes, per priority: first reply, and solved.'),
  ('ticket_reopen_days', '7'::jsonb, 'Days after it was solved in which a ticket can be reopened.'),
  ('ticket_resolution_codes', '[{"key": "fixed", "label": "Fixed"}, {"key": "explained", "label": "Explained, nothing to fix"}, {"key": "compensated", "label": "Compensated"}, {"key": "not_our_fault", "label": "Not our fault"}, {"key": "duplicate", "label": "Duplicate"}, {"key": "no_answer", "label": "Customer does not answer"}]'::jsonb,
   'How a ticket can end.')
) k (key, value, description)
on conflict (client_account_id, key) do nothing;

alter table public.tickets
  add column description        text check (char_length(description) <= 4000),
  add column source             text not null default 'agent' check (source in ('agent', 'call', 'whatsapp', 'exception')),
  add column reply_due_at       timestamptz,
  add column first_replied_at   timestamptz,
  -- Business minutes left when the clock stopped (waiting for the customer); due_at is empty meanwhile.
  add column paused_left        integer,
  add column resolution_note    text,
  add column resolved_at        timestamptz,
  add column resolved_by        uuid references public.staff (id),
  add column closed_at          timestamptz,
  add column reopened_count     integer not null default 0;
grant select (description, source, reply_due_at, first_replied_at, paused_left, resolution_note, resolved_at, resolved_by,
  closed_at, reopened_count) on public.tickets to authenticated;
create index tickets_booking_idx on public.tickets (booking_id) where booking_id is not null;
create index tickets_party_idx on public.tickets (side, party_id) where party_id is not null;
create index tickets_owner_idx on public.tickets (owner_id, status);
create index interactions_ticket_idx on public.interactions (ticket_id, occurred_at) where ticket_id is not null;
alter table public.trip_exceptions add constraint trip_exceptions_ticket_fk
  foreign key (ticket_id, client_account_id) references public.tickets (id, client_account_id);

-- Written only through functions.
revoke insert, update on public.tickets, public.ticket_events from authenticated;

-- ---------------------------------------------------------------------------
-- 2. The business clock.
-- ---------------------------------------------------------------------------
/** The open and close of one IST day, or no row when closed. An unreadable setting means always open. */
create or replace function app.business_day(p_account uuid, p_day date)
returns table (opens timestamptz, closes timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb := app.setting_json(p_account, 'business_hours', '{"start": "08:00", "end": "22:00", "days": [1, 2, 3, 4, 5, 6]}');
  v_start time;
  v_end time;
  v_days integer[];
begin
  begin
    v_start := (v ->> 'start')::time;
    v_end := (v ->> 'end')::time;
    select array_agg(d::integer) into v_days from jsonb_array_elements_text(v -> 'days') d;
  exception when others then
    v_days := null;
  end;
  if v_start is null or v_end is null or v_start >= v_end or v_days is null or not v_days && array[1, 2, 3, 4, 5, 6, 7] then
    return query select p_day::timestamp at time zone 'Asia/Kolkata', (p_day + 1)::timestamp at time zone 'Asia/Kolkata';
    return;
  end if;
  if extract(isodow from p_day)::integer = any (v_days)
     and not exists (select 1 from public.holidays h where h.client_account_id = p_account and h.holiday_on = p_day and h.region is null) then
    return query select (p_day + v_start) at time zone 'Asia/Kolkata', (p_day + v_end) at time zone 'Asia/Kolkata';
  end if;
end;
$$;

/** p_from plus p_minutes of business time. */
create or replace function app.add_business_minutes(p_account uuid, p_from timestamptz, p_minutes integer)
returns timestamptz
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_left interval := make_interval(mins => greatest(p_minutes, 0));
  v_day date := (p_from at time zone 'Asia/Kolkata')::date;
  v record;
  v_at timestamptz;
begin
  for i in 0 .. 400 loop
    select * into v from app.business_day(p_account, v_day + i);
    if found then
      v_at := greatest(p_from, v.opens);
      if v_at <= v.closes then
        if v_at + v_left <= v.closes then return v_at + v_left; end if;
        v_left := v_left - (v.closes - v_at);
      end if;
    end if;
  end loop;
  return p_from + make_interval(mins => p_minutes);
end;
$$;

/** Business minutes from p_from to p_to; negative when p_to is earlier. */
create or replace function app.business_minutes(p_account uuid, p_from timestamptz, p_to timestamptz)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select sign(extract(epoch from p_to - p_from))::integer * coalesce(sum(greatest(0, extract(epoch from
      least(b.closes, greatest(p_from, p_to)) - greatest(b.opens, least(p_from, p_to)))) / 60), 0)::integer
  from generate_series((least(p_from, p_to) at time zone 'Asia/Kolkata')::date::timestamp,
    (greatest(p_from, p_to) at time zone 'Asia/Kolkata')::date::timestamp, interval '1 day') d
  cross join lateral app.business_day(p_account, d::date) b
$$;

/** Minutes allowed for a priority: 'reply' or 'solve'. */
create or replace function app.ticket_target(p_account uuid, p_priority text, p_which text)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((app.setting_json(p_account, 'ticket_sla', '{}') -> p_priority ->> p_which)::integer,
    ('{"urgent": {"reply": 15, "solve": 240}, "high": {"reply": 30, "solve": 480}, "normal": {"reply": 120, "solve": 1440}, "low": {"reply": 240, "solve": 2880}}'::jsonb
      -> p_priority ->> p_which)::integer)
$$;

-- ---------------------------------------------------------------------------
-- 3. Helpers.
-- ---------------------------------------------------------------------------
create or replace function app.ticket_event(p_ticket public.tickets, p_kind text, p_body text, p_payload jsonb default '{}',
  p_internal boolean default true)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.ticket_events (client_account_id, ticket_id, kind, body, payload, is_internal)
  values (p_ticket.client_account_id, p_ticket.id, p_kind, p_body, p_payload, p_internal)
$$;

/** Everyone active whose role holds a permission. */
create or replace function app.notify_role(p_account uuid, p_permission text, p_kind text, p_title text, p_body text, p_link text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
  select p_account, s.id, p_kind, p_title, p_body, p_link from public.staff s
  where s.client_account_id = p_account and s.active and app.role_has_permission(s.role_id, p_permission)
    and s.id is distinct from app.my_staff_id(p_account)
$$;

create or replace function app.ticket_party_name(p_side text, p_party uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case p_side
    when 'shipper' then (select name from public.shippers where id = p_party)
    when 'transporter' then (select name from public.transporters where id = p_party)
    when 'driver' then (select name from public.drivers where id = p_party) end
$$;

/** A WhatsApp template to the person the ticket is about. Nothing for internal tickets or unknown people. */
create or replace function app.queue_ticket_message(p_ticket public.tickets, p_template text, p_staff uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id, ticket_id,
    staff_id, summary, disposition, delivery_status)
  select p_ticket.client_account_id, 'whatsapp', 'outbound', p_ticket.side, p_ticket.party_id, p_ticket.booking_id, p_ticket.id,
    p_staff, 'Ticket ' || p_ticket.ref, 'template:' || p_template || ':', 'queued'
  where p_ticket.side <> 'internal' and p_ticket.party_id is not null
$$;

/** Locks a ticket for a change. Work is for its owner or a team lead; p_own = false lets any editor in (taking it). */
create or replace function app.ticket_for_update(p_id uuid, p_own boolean default true)
returns public.tickets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets;
begin
  select * into v from public.tickets where id = p_id for update;
  if v.id is null or not app.has_permission(v.client_account_id, 'tickets.edit') then
    raise exception 'Ticket not found or your role cannot change it' using errcode = '42501';
  end if;
  if p_own and v.owner_id is distinct from app.my_staff_id(v.client_account_id)
     and not app.has_permission(v.client_account_id, 'tickets.approve') then
    raise exception '%', case when v.owner_id is null then 'Take the ticket first'
      else 'Someone else has this ticket. Take it over, or ask a team lead' end using errcode = '23514', hint = 'not_owner';
  end if;
  return v;
end;
$$;

/** Opens a ticket. Callers have checked the permission and the account of every id. */
create or replace function app.open_ticket(p_account uuid, p_category text, p_sub text, p_priority text, p_side text, p_party uuid,
  p_booking uuid, p_subject text, p_description text, p_source text, p_owner uuid)
returns public.tickets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets;
begin
  insert into public.tickets (client_account_id, category, sub_category, priority, side, party_id, booking_id, subject, description,
    source, owner_id, status, reply_due_at, due_at)
  values (p_account, p_category, nullif(btrim(p_sub), ''), p_priority, p_side, p_party, p_booking, btrim(p_subject),
    nullif(btrim(p_description), ''), p_source, p_owner, case when p_owner is null then 'new' else 'open' end,
    app.add_business_minutes(p_account, now(), app.ticket_target(p_account, p_priority, 'reply')),
    app.add_business_minutes(p_account, now(), app.ticket_target(p_account, p_priority, 'solve')))
  returning * into v;
  perform app.ticket_event(v, 'status', 'Opened' || case p_source when 'call' then ' from a call' when 'whatsapp' then ' from WhatsApp'
    when 'exception' then ' from a trip exception' else '' end, jsonb_build_object('to', v.status));
  if p_owner is null and p_priority = 'urgent' then
    perform app.notify_role(p_account, 'tickets.approve', 'system', 'Urgent ticket ' || v.ref, v.subject, '/tickets/' || v.id);
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Writing.
-- ---------------------------------------------------------------------------
/**
 * Opens a ticket. p: client_account_id, category, sub_category, priority, side,
 * party_id, booking_id, subject, description, call_id (a call session),
 * conversation_id (a chat), exception_id, take, notify. Returns its id and ref.
 */
create or replace function public.ops_create_ticket(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid := (p ->> 'client_account_id')::uuid;
  v_side text := p ->> 'side';
  v_party uuid := (p ->> 'party_id')::uuid;
  v_booking public.bookings;
  v_c public.conversations;
  v_call public.call_sessions;
  v_x public.trip_exceptions;
  v_me uuid;
  v_source text := 'agent';
  v_t public.tickets;
begin
  if not coalesce(app.has_permission(v_account, 'tickets.create'), false) then
    raise exception 'Your role cannot open tickets' using errcode = '42501';
  end if;
  v_me := app.my_staff_id(v_account);
  if p ->> 'conversation_id' is not null then
    select * into v_c from public.conversations where id = (p ->> 'conversation_id')::uuid and client_account_id = v_account;
    if v_c.id is null then raise exception 'Conversation not found' using errcode = '23514'; end if;
    v_source := 'whatsapp';
  elsif p ->> 'call_id' is not null then
    select * into v_call from public.call_sessions where id = (p ->> 'call_id')::uuid and client_account_id = v_account;
    if v_call.id is null then raise exception 'Call not found' using errcode = '23514'; end if;
    v_source := 'call';
  end if;
  if p ->> 'exception_id' is not null then
    select * into v_x from public.trip_exceptions where id = (p ->> 'exception_id')::uuid and client_account_id = v_account for update;
    if v_x.id is null then raise exception 'Exception not found' using errcode = '23514'; end if;
    if v_x.ticket_id is not null then raise exception 'This exception already has a ticket' using errcode = '23514'; end if;
    v_source := 'exception';
  end if;
  if p ->> 'booking_id' is not null then
    select * into v_booking from public.bookings where id = (p ->> 'booking_id')::uuid and client_account_id = v_account;
    if v_booking.id is null then raise exception 'Booking not found' using errcode = '23514'; end if;
  end if;
  if v_side is null or v_side not in ('shipper', 'transporter', 'driver', 'internal') then
    raise exception 'Say who the ticket is for' using errcode = '23514';
  end if;
  if v_side = 'internal' then
    v_party := null;
  elsif v_party is null then
    v_party := case v_side when 'shipper' then v_booking.shipper_id when 'transporter' then v_booking.transporter_id else v_booking.driver_id end;
  end if;
  if v_party is not null and not (case v_side
      when 'shipper' then exists (select 1 from public.shippers where id = v_party and client_account_id = v_account)
      when 'transporter' then exists (select 1 from public.transporters where id = v_party and client_account_id = v_account)
      else exists (select 1 from public.drivers where id = v_party and client_account_id = v_account) end) then
    raise exception 'That % was not found', v_side using errcode = '23514';
  end if;
  if char_length(btrim(coalesce(p ->> 'subject', ''))) not between 3 and 200 then
    raise exception 'Say in a few words what it is about' using errcode = '23514';
  end if;
  perform set_config('app.reason', 'Ticket opened', true);
  v_t := app.open_ticket(v_account, p ->> 'category', p ->> 'sub_category', coalesce(p ->> 'priority', 'normal'), v_side, v_party,
    v_booking.id, p ->> 'subject', p ->> 'description', v_source,
    case when coalesce((p ->> 'take')::boolean, false) and app.has_permission(v_account, 'tickets.edit') then v_me end);
  if v_call.id is not null then
    update public.interactions set ticket_id = v_t.id where id = v_call.interaction_id;
    -- We spoke to them: that is the first reply.
    update public.tickets set first_replied_at = now() where id = v_t.id and v_call.answered_at is not null;
  elsif v_c.id is not null then
    update public.interactions set ticket_id = v_t.id
    where conversation_id = v_c.id and ticket_id is null and occurred_at > now() - interval '1 day';
  end if;
  if v_x.id is not null then
    update public.trip_exceptions set ticket_id = v_t.id where id = v_x.id;
  end if;
  if coalesce((p ->> 'notify')::boolean, true) then
    perform app.queue_ticket_message(v_t, 'ticket_ack', v_me);
  end if;
  return jsonb_build_object('id', v_t.id, 'ref', v_t.ref);
end;
$$;

/** Takes a ticket, hands it to someone, or puts it back (p_staff null). Anything but taking an unowned one needs a reason. */
create or replace function public.ops_assign_ticket(p_id uuid, p_staff uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets := app.ticket_for_update(p_id, false);
  v_me uuid := app.my_staff_id(v.client_account_id);
  v_take boolean := p_staff = v_me and v.owner_id is null;
begin
  if v.status in ('resolved', 'closed') then
    raise exception 'This ticket is %. Reopen it first', v.status using errcode = '23514', hint = 'invalid_state';
  end if;
  if p_staff is not distinct from v.owner_id then return; end if;
  if p_staff is not null and not exists (select 1 from public.staff s where s.id = p_staff and s.active
      and s.client_account_id = v.client_account_id and app.role_has_permission(s.role_id, 'tickets.edit')) then
    raise exception 'That person cannot work tickets' using errcode = '23514';
  end if;
  if p_staff is distinct from v_me and v.owner_id is distinct from v_me
     and not app.has_permission(v.client_account_id, 'tickets.approve') then
    raise exception 'Only its owner or a team lead can hand this ticket over' using errcode = '23514', hint = 'not_owner';
  end if;
  if not coalesce(v_take, false) and coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'Give a reason' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', coalesce(nullif(btrim(p_reason), ''), 'Taken'), true);
  update public.tickets set owner_id = p_staff,
    status = case when p_staff is null then 'new' when status = 'new' then 'open' else status end,
    due_at = case when p_staff is null and paused_left is not null then app.add_business_minutes(client_account_id, now(), paused_left) else due_at end,
    paused_left = case when p_staff is null then null else paused_left end
  where id = p_id;
  perform app.ticket_event(v, 'assignment', nullif(btrim(coalesce(p_reason, '')), ''),
    jsonb_build_object('from', v.owner_id, 'to', p_staff));
end;
$$;

/** Category, priority, booking or subject. A new priority moves both deadlines. */
create or replace function public.ops_update_ticket(p_id uuid, p jsonb, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets := app.ticket_for_update(p_id);
  v_priority text := coalesce(p ->> 'priority', v.priority);
  v_booking uuid := case when p ? 'booking_id' then (p ->> 'booking_id')::uuid else v.booking_id end;
  v_diff integer := 0;
  v_left integer;
  v_changes text[] := '{}';
begin
  if v.status in ('resolved', 'closed') then
    raise exception 'This ticket is %. Reopen it first', v.status using errcode = '23514', hint = 'invalid_state';
  end if;
  if v_booking is not null and not exists (select 1 from public.bookings b where b.id = v_booking and b.client_account_id = v.client_account_id) then
    raise exception 'Booking not found' using errcode = '23514';
  end if;
  if v_priority <> v.priority then
    if coalesce(char_length(btrim(p_reason)), 0) < 5 then
      raise exception 'Give a reason for the new priority' using errcode = 'P0001', hint = 'reason_required';
    end if;
    if app.ticket_target(v.client_account_id, v_priority, 'solve') is null then
      raise exception 'Unknown priority %', v_priority using errcode = '23514';
    end if;
    v_diff := app.ticket_target(v.client_account_id, v_priority, 'solve') - app.ticket_target(v.client_account_id, v.priority, 'solve');
    v_changes := v_changes || ('Priority ' || v.priority || ' to ' || v_priority);
  end if;
  if p ? 'category' and p ->> 'category' <> v.category then v_changes := v_changes || ('Category ' || replace(p ->> 'category', '_', ' ')); end if;
  if v_booking is distinct from v.booking_id then
    v_changes := v_changes || coalesce('Linked to ' || (select ref from public.bookings where id = v_booking), 'Booking removed');
  end if;
  v_left := case when v.due_at is null then v.paused_left else app.business_minutes(v.client_account_id, now(), v.due_at) end + v_diff;
  perform set_config('app.reason', coalesce(nullif(btrim(p_reason), ''), 'Ticket details'), true);
  update public.tickets set
    category = coalesce(p ->> 'category', category),
    sub_category = case when p ? 'sub_category' then nullif(btrim(p ->> 'sub_category'), '') else sub_category end,
    subject = coalesce(nullif(btrim(p ->> 'subject'), ''), subject),
    priority = v_priority,
    booking_id = v_booking,
    paused_left = case when v.paused_left is not null then greatest(v_left, 0) end,
    due_at = case when v_diff = 0 or v.due_at is null then due_at
      when v_left > 0 then app.add_business_minutes(client_account_id, now(), v_left) else least(due_at, now()) end,
    reply_due_at = case when v_diff = 0 or first_replied_at is not null then reply_due_at
      else app.add_business_minutes(client_account_id, created_at, app.ticket_target(client_account_id, v_priority, 'reply')) end
  where id = p_id;
  if cardinality(v_changes) > 0 then
    perform app.ticket_event(v, 'status', array_to_string(v_changes, '. ') || coalesce(': ' || nullif(btrim(p_reason), ''), ''));
  end if;
end;
$$;

/** A note. p_told: it was said to the customer, which is also the first reply. Mentioned people get an alert. */
create or replace function public.ops_ticket_note(p_id uuid, p_body text, p_told boolean default false, p_mentions uuid[] default '{}')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets;
  v_body text := btrim(coalesce(p_body, ''));
begin
  select * into v from public.tickets where id = p_id for update;
  if v.id is null or not app.has_permission(v.client_account_id, 'tickets.create') then
    raise exception 'Ticket not found or your role cannot add to it' using errcode = '42501';
  end if;
  if char_length(v_body) not between 2 and 4000 then
    raise exception 'Write the note first (at most 4,000 characters)' using errcode = '23514';
  end if;
  if exists (select 1 from unnest(p_mentions) m where not exists (select 1 from public.staff s where s.id = m and s.active
      and s.client_account_id = v.client_account_id and app.role_has_permission(s.role_id, 'tickets.view'))) then
    raise exception 'One of the people you mentioned cannot see tickets' using errcode = '23514';
  end if;
  perform app.ticket_event(v, 'note', v_body, case when cardinality(p_mentions) > 0 then jsonb_build_object('mentions', p_mentions) else '{}' end,
    not p_told);
  insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
  select v.client_account_id, m, 'mention', 'Mentioned in ' || v.ref, left(v_body, 200), '/tickets/' || v.id
  from (select distinct unnest(p_mentions) m) x where m <> app.my_staff_id(v.client_account_id);
  if p_told and v.first_replied_at is null then
    perform set_config('app.reason', 'First reply', true);
    update public.tickets set first_replied_at = now() where id = p_id;
  end if;
end;
$$;

/**
 * open, waiting_customer (the clock stops), waiting_internal, resolved (code
 * and note), closed. From resolved or closed, open means reopen: with a
 * reason, within ticket_reopen_days.
 */
create or replace function public.ops_move_ticket(p_id uuid, p_to text, p_note text default null, p_code text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets := app.ticket_for_update(p_id);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_done boolean := v.status in ('resolved', 'closed');
  v_me uuid := app.my_staff_id(v.client_account_id);
  v_left integer;
begin
  if p_to = v.status then return; end if;
  if not (case when v.status = 'closed' then p_to = 'open'
      when v.status = 'resolved' then p_to in ('open', 'closed')
      else p_to in ('open', 'waiting_customer', 'waiting_internal', 'resolved') end) then
    raise exception 'A % ticket cannot go to %', replace(v.status, '_', ' '), replace(p_to, '_', ' ') using errcode = '23514', hint = 'invalid_state';
  end if;
  if v_done and p_to = 'open' then
    if v.resolved_at < now() - make_interval(days => app.setting_num(v.client_account_id, 'ticket_reopen_days', 7)::integer) then
      raise exception 'It was solved too long ago. Open a new ticket and mention %', v.ref using errcode = '23514', hint = 'invalid_state';
    end if;
    if coalesce(char_length(v_note), 0) < 5 then
      raise exception 'Say why it is reopened' using errcode = 'P0001', hint = 'reason_required';
    end if;
  end if;
  if p_to = 'resolved' then
    if not exists (select 1 from jsonb_array_elements(app.setting_json(v.client_account_id, 'ticket_resolution_codes', '[{"key": "fixed"}]')) c
        where c ->> 'key' = p_code) then
      raise exception 'Choose how it ended' using errcode = '23514';
    end if;
    if coalesce(char_length(v_note), 0) < 5 then
      raise exception 'Say how it was solved' using errcode = 'P0001', hint = 'reason_required';
    end if;
  end if;
  v_left := case when p_to = 'waiting_customer' then app.business_minutes(v.client_account_id, now(), v.due_at) end;
  perform set_config('app.reason', coalesce(v_note, 'Ticket ' || replace(p_to, '_', ' ')), true);
  update public.tickets set
    status = p_to,
    owner_id = coalesce(owner_id, v_me),
    -- Already late stays late; otherwise the clock keeps what was left.
    paused_left = case when p_to = 'waiting_customer' and v_left > 0 then v_left end,
    due_at = case
      when p_to = 'waiting_customer' and v_left > 0 then null
      when v_done and p_to = 'open' then
        app.add_business_minutes(client_account_id, now(), app.ticket_target(client_account_id, priority, 'solve'))
      when v.paused_left is not null then app.add_business_minutes(client_account_id, now(), v.paused_left)
      else due_at end,
    resolution_code = case when p_to = 'resolved' then p_code when p_to = 'open' then null else resolution_code end,
    resolution_note = case when p_to = 'resolved' then v_note when p_to = 'open' then null else resolution_note end,
    resolved_at = case when p_to = 'resolved' then now() when p_to = 'open' then null else resolved_at end,
    resolved_by = case when p_to = 'resolved' then v_me when p_to = 'open' then null else resolved_by end,
    closed_at = case when p_to = 'closed' then now() end,
    reopened_count = reopened_count + (v_done and p_to = 'open')::integer
  where id = p_id;
  perform app.ticket_event(v, 'status', v_note, jsonb_build_object('from', v.status, 'to', p_to)
    || case when p_code is not null and p_to = 'resolved' then jsonb_build_object('code', p_code) else '{}' end);
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. First reply, seen from calls and chats.
-- ---------------------------------------------------------------------------
/** A written reply, or a call they answered, to the ticket's person, by its owner or about its booking. */
create or replace function app.ticket_first_reply(p_account uuid, p_party_type text, p_party uuid, p_booking uuid, p_staff uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.tickets set first_replied_at = now()
  where client_account_id = p_account and side = p_party_type and party_id = p_party and first_replied_at is null
    and status not in ('resolved', 'closed') and (owner_id = p_staff or booking_id = p_booking)
$$;
create or replace function app.interactions_first_reply()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.ticket_first_reply(new.client_account_id, new.party_type, new.party_id, new.booking_id, new.staff_id);
  return null;
end;
$$;
create trigger interactions_first_reply after insert on public.interactions for each row
  when (new.direction = 'outbound' and new.staff_id is not null and new.message_body is not null and new.party_id is not null)
  execute function app.interactions_first_reply();
create or replace function app.calls_first_reply()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.ticket_first_reply(i.client_account_id, i.party_type, i.party_id, i.booking_id, new.staff_id)
  from public.interactions i where i.id = new.interaction_id and i.party_id is not null;
  return null;
end;
$$;
create trigger call_sessions_first_reply after update of answered_at on public.call_sessions for each row
  when (new.answered_at is not null and old.answered_at is null)
  execute function app.calls_first_reply();

-- ---------------------------------------------------------------------------
-- 6. Accident and damage exceptions open a ticket by themselves.
-- ---------------------------------------------------------------------------
/** One open ticket per booking and kind. The customer is not messaged: a person decides what to tell them. */
create or replace function app.ticket_for_exception(p_exception uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_x public.trip_exceptions;
  v_b public.bookings;
  v_ticket uuid;
begin
  select * into v_x from public.trip_exceptions where id = p_exception;
  if v_x.exception_type not in ('accident', 'damage_shortage') then return; end if;
  select * into v_b from public.bookings where id = v_x.booking_id;
  select t.id into v_ticket from public.tickets t where t.booking_id = v_x.booking_id and t.source = 'exception'
    and t.sub_category = v_x.exception_type and t.status not in ('resolved', 'closed') limit 1;
  if v_ticket is null then
    v_ticket := (app.open_ticket(v_x.client_account_id, case v_x.exception_type when 'accident' then 'other' else 'damage_shortage' end,
      v_x.exception_type, case v_x.exception_type when 'accident' then 'urgent' else 'high' end, 'shipper', v_b.shipper_id, v_b.id,
      case v_x.exception_type when 'accident' then 'Accident on ' else 'Damage or shortage on ' end || v_b.ref, v_x.notes, 'exception', null)).id;
  end if;
  update public.trip_exceptions set ticket_id = v_ticket where id = p_exception;
end;
$$;
select app.patch_function('app.raise_exception(uuid, text, text, text, uuid, boolean)', E'  return v_id;\n',
  E'  perform app.ticket_for_exception(v_id);\n  return v_id;\n');
select app.patch_function('public.ops_trip_detail(uuid)', '''raised_by_system'', x.raised_by_system,',
  '''raised_by_system'', x.raised_by_system, ''ticket_id'', x.ticket_id, ''ticket_ref'', (select k.ref from public.tickets k where k.id = x.ticket_id),');

-- ---------------------------------------------------------------------------
-- 7. Reading.
-- ---------------------------------------------------------------------------
/** Counts and one list: mine, unassigned, late, open or done. Soonest deadline first. */
create or replace function public.ops_tickets(p_account uuid, p_scope text default 'open', p_text text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_me uuid := app.my_staff_id(p_account);
  v_text text := '%' || replace(replace(replace(lower(btrim(coalesce(p_text, ''))), '\', '\\'), '%', '\%'), '_', '\_') || '%';
begin
  if not coalesce(app.has_permission(p_account, 'tickets.view'), false) then
    raise exception 'Your role cannot see tickets' using errcode = '42501';
  end if;
  return (
    with t as (
      select k.*, k.status not in ('resolved', 'closed') as is_open,
        k.status not in ('resolved', 'closed') and (coalesce(k.due_at < now(), false)
          or (k.first_replied_at is null and coalesce(k.reply_due_at < now(), false))) as is_late
      from public.tickets k where k.client_account_id = p_account
    )
    select jsonb_build_object(
      'counts', (select jsonb_build_object('mine', count(*) filter (where is_open and owner_id = v_me),
        'unassigned', count(*) filter (where is_open and owner_id is null), 'late', count(*) filter (where is_late),
        'open', count(*) filter (where is_open)) from t),
      'rows', coalesce((select jsonb_agg(to_jsonb(r) - 'sort' order by r.sort, r.updated_at desc) from (
        select t.id, t.ref, t.subject, t.category, t.priority, t.side, app.ticket_party_name(t.side, t.party_id) as party,
          b.ref as booking_ref, t.booking_id, t.status, t.owner_id, s.full_name as owner, t.due_at, t.reply_due_at, t.first_replied_at,
          t.is_late as late, t.updated_at,
          case when t.is_open then coalesce(least(t.due_at, case when t.first_replied_at is null then t.reply_due_at end), 'infinity') end as sort
        from t left join public.bookings b on b.id = t.booking_id left join public.staff s on s.id = t.owner_id
        where case p_scope when 'mine' then t.is_open and t.owner_id = v_me when 'unassigned' then t.is_open and t.owner_id is null
            when 'late' then t.is_late when 'done' then not t.is_open else t.is_open end
          and (v_text = '%%' or lower(concat_ws(' ', t.ref, t.subject, b.ref, app.ticket_party_name(t.side, t.party_id))) like v_text)
        order by sort, t.updated_at desc limit 200) r), '[]'::jsonb)));
end;
$$;

/** One ticket with its whole story: notes, moves, calls, messages, trip events and POD. */
create or replace function public.ops_ticket(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.tickets;
  v_me uuid;
  v_edit boolean;
begin
  select * into v from public.tickets where id = p_id;
  if v.id is null or not app.has_permission(v.client_account_id, 'tickets.view') then
    raise exception 'Ticket not found' using errcode = '42501';
  end if;
  v_me := app.my_staff_id(v.client_account_id);
  v_edit := app.has_permission(v.client_account_id, 'tickets.edit');
  return to_jsonb(v) - 'team_id' - 'created_by' - 'updated_by' || jsonb_build_object(
    'party', app.ticket_party_name(v.side, v.party_id),
    'owner', (select full_name from public.staff where id = v.owner_id),
    'opened_by', (select s.full_name from public.staff s where s.user_id = v.created_by and s.client_account_id = v.client_account_id),
    'late', v.status not in ('resolved', 'closed') and coalesce(v.due_at < now(), false),
    'mine', coalesce(v.owner_id = v_me, false),
    'can_edit', v_edit,
    'can_work', v_edit and (coalesce(v.owner_id = v_me, false) or app.has_permission(v.client_account_id, 'tickets.approve')),
    'can_note', app.has_permission(v.client_account_id, 'tickets.create'),
    'can_lead', app.has_permission(v.client_account_id, 'tickets.approve'),
    'booking', (select jsonb_build_object('id', b.id, 'ref', b.ref, 'status', b.status, 'route', r.from_city || ' to ' || r.to_city,
        'shipper', s.name, 'transporter', t.name, 'pickup_at', b.pickup_window_start)
      from public.bookings b join public.shippers s on s.id = b.shipper_id left join public.transporters t on t.id = b.transporter_id
      left join lateral app.booking_route(b.id) r on true where b.id = v.booking_id),
    'staff', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.full_name,
        'can_own', app.role_has_permission(s.role_id, 'tickets.edit')) order by s.full_name)
      from public.staff s where s.client_account_id = v.client_account_id and s.active and app.role_has_permission(s.role_id, 'tickets.view')), '[]'),
    'codes', app.setting_json(v.client_account_id, 'ticket_resolution_codes', '[{"key": "fixed", "label": "Fixed"}]'),
    'timeline', coalesce((select jsonb_agg(to_jsonb(x) order by x.at desc) from (
      select e.id, e.created_at as at, e.kind, e.body, e.is_internal as internal, s.full_name as actor,
        case when e.kind = 'assignment' then e.payload || jsonb_build_object('to_name', (select full_name from public.staff where id = (e.payload ->> 'to')::uuid))
          else e.payload - 'mentions' || jsonb_build_object('mentioned', (select string_agg(m.full_name, ', ') from public.staff m
            where e.payload -> 'mentions' ? m.id::text)) end as payload
      from public.ticket_events e left join public.staff s on s.user_id = e.created_by and s.client_account_id = e.client_account_id
      where e.ticket_id = p_id
      union all
      select i.id, i.occurred_at, i.channel, coalesce(i.message_body, i.summary), false, s.full_name,
        jsonb_build_object('direction', i.direction, 'status', i.delivery_status, 'template', i.template_key, 'outcome', case when i.channel = 'call' then i.disposition end)
      from public.interactions i left join public.staff s on s.id = i.staff_id
      where app.has_permission(v.client_account_id, 'interactions.view') and i.client_account_id = v.client_account_id
        and (i.ticket_id = p_id or (v.party_id is not null and i.party_type = v.side and i.party_id = v.party_id
          and (i.booking_id = v.booking_id or i.booking_id is null) and i.ticket_id is null
          and i.occurred_at between v.created_at and coalesce(v.closed_at, now())))
      union all
      select te.id, te.occurred_at, 'trip', coalesce(te.payload ->> 'notes', te.payload ->> 'text', te.location_text), true, s.full_name,
        jsonb_build_object('event', te.kind, 'state', te.state, 'exception', te.exception_type, 'severity', te.severity)
      from public.trip_events te join public.trips tr on tr.id = te.trip_id
      left join public.staff s on s.user_id = te.created_by and s.client_account_id = te.client_account_id
      where tr.booking_id = v.booking_id and te.kind in ('status', 'exception', 'detention') and app.has_permission(v.client_account_id, 'trips.view')
      union all
      select p.id, p.created_at, 'pod', nullif(concat_ws('. ', p.shortage_notes, p.damage_notes, p.rejection_reason), ''), true, null,
        jsonb_build_object('status', p.status, 'received_by', p.received_by)
      from public.pods p where p.booking_id = v.booking_id and app.has_permission(v.client_account_id, 'trips.view')) x), '[]'));
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. The message.
-- ---------------------------------------------------------------------------
insert into public.message_templates (client_account_id, key, channel, language, body, variables, status)
select a.id, 'ticket_ack', 'whatsapp', l.lang, l.body, l.vars, 'draft'
from public.client_accounts a
cross join (values
  ('en', 'Hello {{name}}, we have opened ticket {{ticket}}: {{subject}}. We are looking into it and will update you.', array['name', 'ticket', 'subject']),
  ('hi', 'नमस्ते {{name}}, हमने टिकट {{ticket}} खोला है: {{subject}}। हम इसे देख रहे हैं और आपको जानकारी देंगे।', array['name', 'ticket', 'subject']),
  ('ta', 'வணக்கம் {{name}}, டிக்கெட் {{ticket}} திறந்துள்ளோம்: {{subject}}. நாங்கள் கவனித்து உங்களுக்குத் தெரிவிப்போம்.', array['name', 'ticket', 'subject'])
) l (lang, body, vars)
on conflict (client_account_id, key, channel, language) do nothing;
insert into public.notification_rules (client_account_id, template_key, party_type, channels, urgent)
select a.id, 'ticket_ack', 'shipper', 'whatsapp', false from public.client_accounts a
on conflict (client_account_id, template_key) do nothing;

select app.patch_function('app.message_variables(public.interactions)', '    when ''document_reupload'' then', $x$    when 'ticket_ack' then
      return (select jsonb_build_object('name', coalesce(app.ticket_party_name(k.side, k.party_id), 'there'), 'ticket', k.ref, 'subject', k.subject)
        from public.tickets k where k.id = p_row.ticket_id);
    when 'document_reupload' then$x$);
select app.patch_function('app.template_known_variables(text)', '    when ''document_reupload'' then',
  E'    when ''ticket_ack'' then array[''name'', ''ticket'', ''subject'']\n    when ''document_reupload'' then');

-- ---------------------------------------------------------------------------
-- 9. Who may run what.
-- ---------------------------------------------------------------------------
revoke all on function app.business_day(uuid, date), app.add_business_minutes(uuid, timestamptz, integer),
  app.business_minutes(uuid, timestamptz, timestamptz), app.ticket_target(uuid, text, text),
  app.ticket_event(public.tickets, text, text, jsonb, boolean), app.notify_role(uuid, text, text, text, text, text),
  app.ticket_party_name(text, uuid), app.queue_ticket_message(public.tickets, text, uuid), app.ticket_for_update(uuid, boolean),
  app.open_ticket(uuid, text, text, text, text, uuid, uuid, text, text, text, uuid),
  app.ticket_first_reply(uuid, text, uuid, uuid, uuid), app.interactions_first_reply(), app.calls_first_reply(),
  app.ticket_for_exception(uuid) from public, anon, authenticated;
revoke all on function public.ops_create_ticket(jsonb), public.ops_assign_ticket(uuid, uuid, text), public.ops_update_ticket(uuid, jsonb, text),
  public.ops_ticket_note(uuid, text, boolean, uuid[]), public.ops_move_ticket(uuid, text, text, text), public.ops_tickets(uuid, text, text),
  public.ops_ticket(uuid) from public, anon;
grant execute on function public.ops_create_ticket(jsonb), public.ops_assign_ticket(uuid, uuid, text), public.ops_update_ticket(uuid, jsonb, text),
  public.ops_ticket_note(uuid, text, boolean, uuid[]), public.ops_move_ticket(uuid, text, text, text), public.ops_tickets(uuid, text, text),
  public.ops_ticket(uuid) to authenticated;
