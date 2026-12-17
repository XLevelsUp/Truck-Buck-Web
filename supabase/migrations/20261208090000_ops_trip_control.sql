-- Ops Phase 6: trip control tower, exceptions and POD.
--
-- 1. Provisional settings: detention free hours and rate, loading time,
--    overdue grace, tracking link lifetime, daily in-transit update hour.
-- 2. Trip columns (owner, milestone times, detention), POD source and files,
--    check-call escalation; trip tables change only through functions.
-- 3. Milestone stamps on every booking status change; the truck is freed
--    when the load is off (unloaded) or the booking is cancelled.
-- 4. Exception playbooks (9 types) and trip_exceptions: severity, owner,
--    SLA, checklist. Blocking types move the booking to `exception`;
--    resolving resumes it (team lead approval, as in Phase 1).
-- 5. Trip updates through one function: check-call outcome, location, ETA,
--    next state, note, issue. Any update answers the open check-call.
-- 6. POD: private bucket `pod-files`, submit (unloaded -> pod_collected),
--    verify or reject by someone else with trips.approve.
-- 7. Tracking links: random token returned once, only its SHA-256 stored;
--    site_tracking_view gives the public page route, state and ETA only.
-- 8. Driver WhatsApp replies and GPS pings (service role; the webhook comes
--    with the Phase 7 hub): clear replies move the trip, unclear ones wait
--    for an agent.
-- 9. Sweep (every 5 minutes): next check-call per trip by rule, overdue
--    escalation, detention, delay risk, daily in-transit update.
-- 10. WhatsApp templates (drafts, queued only).
-- Rollback: supabase/rollbacks/20261208090000_ops_trip_control.down.sql

-- ---------------------------------------------------------------------------
-- 1. Settings (provisional).
-- ---------------------------------------------------------------------------
select set_config('app.reason', 'Phase 6 provisional settings (trips)', true);
insert into public.settings (client_account_id, key, value, description)
select a.id, d.key, d.value, d.description
from public.client_accounts a
cross join (values
  ('detention_free_hours', '{"pickup": 3, "drop": 3}'::jsonb,
   'PROVISIONAL. Free hours at pickup and at drop before detention starts.'),
  ('detention_rate_paise_per_hour', '0'::jsonb,
   'PROVISIONAL. Detention charge per hour after the free time (0 = hours recorded, nothing charged yet).'),
  ('loading_hours', '3'::jsonb,
   'PROVISIONAL. Expected loading (and unloading) time; the check-call comes when it is up.'),
  ('overdue_grace_minutes', '30'::jsonb,
   'A trip is overdue when its check-call is this late.'),
  ('tracking_link_days', '7'::jsonb,
   'Days a shipper tracking link stays valid.'),
  ('shipper_transit_update_hour', '10'::jsonb,
   'IST hour for the daily in-transit WhatsApp update to the shipper.'),
  ('public_site_url', '"https://truckbuck.in"'::jsonb,
   'Base address of the public site, used in tracking links.')
) as d (key, value, description)
on conflict (client_account_id, key) do nothing;

/** A setting as jsonb, or the default. */
create or replace function app.setting_json(p_account uuid, p_key text, p_default jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.value from public.settings s where s.client_account_id = p_account and s.key = p_key),
    p_default)
$$;
revoke all on function app.setting_json(uuid, text, jsonb) from public, anon;

-- ---------------------------------------------------------------------------
-- 2. Columns and write rules.
-- ---------------------------------------------------------------------------
alter table public.trips
  add column owner_id uuid references public.staff (id),
  add column last_source text check (last_source is null or last_source in ('call', 'whatsapp', 'driver_app', 'gps', 'agent')),
  add column reached_pickup_at timestamptz,
  add column loaded_at timestamptz,
  add column reached_drop_at timestamptz,
  add column unloaded_at timestamptz,
  add column detention_pickup_minutes integer not null default 0,
  add column detention_drop_minutes integer not null default 0,
  add column last_transit_notice_on date;
grant select (owner_id, last_source, reached_pickup_at, loaded_at, reached_drop_at, unloaded_at,
  detention_pickup_minutes, detention_drop_minutes, last_transit_notice_on) on public.trips to authenticated;

alter table public.check_calls
  add column escalated_at timestamptz;
grant select (escalated_at) on public.check_calls to authenticated;
-- One open check-call per trip: the sweep creates the next one only when it is answered.
create unique index check_calls_one_open_idx on public.check_calls (trip_id) where done_at is null;
alter table public.check_calls drop constraint check_calls_outcome_check;
alter table public.check_calls add constraint check_calls_outcome_check check (outcome is null or outcome in
  ('reached', 'on_the_way', 'delayed', 'issue', 'not_reachable', 'rescheduled', 'updated'));

alter table public.pods
  add column source text not null default 'agent' check (source in ('agent', 'whatsapp', 'driver_app', 'shipper'));
grant select (source) on public.pods to authenticated;

alter table public.trip_events
  add column reviewed_at timestamptz,
  add column reviewed_by uuid references public.staff (id);
grant select (reviewed_at, reviewed_by) on public.trip_events to authenticated;

-- Trips, events, check-calls and PODs change only through the functions below.
revoke insert, update on public.trips, public.trip_events, public.check_calls, public.pods from authenticated;

create index trips_owner_idx on public.trips (owner_id) where ended_at is null;
create index trip_events_review_idx on public.trip_events (trip_id)
  where source = 'whatsapp' and reviewed_at is null and (payload ->> 'needs_review') = 'true';

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.trips, public.check_calls;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Milestones and truck release.
-- ---------------------------------------------------------------------------
/** Minutes of detention: time at the stop beyond the free hours (until now while still there). */
create or replace function app.detention_minutes(p_arrived timestamptz, p_left timestamptz, p_free_hours numeric,
  p_now timestamptz default now())
returns integer
language sql
immutable
set search_path = ''
as $$
  select case when p_arrived is null then 0
    else greatest(0, floor(extract(epoch from (coalesce(p_left, p_now) - p_arrived)) / 60
                           - coalesce(p_free_hours, 0) * 60))::int end
$$;

create or replace function app.trip_milestones()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_free jsonb;
begin
  if new.status is not distinct from old.status then
    return new;
  end if;
  v_free := app.setting_json(new.client_account_id, 'detention_free_hours', '{"pickup": 3, "drop": 3}');
  update public.trips tr set
    reached_pickup_at = case when new.status = 'reached_pickup' then coalesce(tr.reached_pickup_at, now()) else tr.reached_pickup_at end,
    started_at = case when new.status = 'reached_pickup' then coalesce(tr.started_at, now()) else tr.started_at end,
    loaded_at = case when new.status = 'loaded' then coalesce(tr.loaded_at, now()) else tr.loaded_at end,
    reached_drop_at = case when new.status = 'reached_drop' then coalesce(tr.reached_drop_at, now()) else tr.reached_drop_at end,
    unloaded_at = case when new.status = 'unloaded' then coalesce(tr.unloaded_at, now()) else tr.unloaded_at end,
    ended_at = case when new.status in ('unloaded', 'cancelled') then coalesce(tr.ended_at, now()) else tr.ended_at end,
    detention_pickup_minutes = case when new.status = 'loaded'
      then app.detention_minutes(tr.reached_pickup_at, now(), (v_free ->> 'pickup')::numeric) else tr.detention_pickup_minutes end,
    detention_drop_minutes = case when new.status = 'unloaded'
      then app.detention_minutes(tr.reached_drop_at, now(), (v_free ->> 'drop')::numeric) else tr.detention_drop_minutes end
  where tr.booking_id = new.id;

  -- The load is off: the truck can take the next booking.
  if new.status = 'unloaded' and new.truck_id is not null then
    update public.trucks set status = 'available'
    where id = new.truck_id and status = 'on_trip'
      and not exists (select 1 from public.bookings b where b.truck_id = new.truck_id and b.id <> new.id
        and b.status in ('assigned', 'reached_pickup', 'loaded', 'in_transit', 'reached_drop'));
  end if;
  -- A finished or cancelled trip has nothing left to call about.
  if new.status in ('unloaded', 'pod_collected', 'cancelled') then
    update public.check_calls cc set done_at = now(), outcome = 'updated',
      notes = coalesce(cc.notes, 'Closed: booking ' || new.status)
    where cc.trip_id = (select tr.id from public.trips tr where tr.booking_id = new.id)
      and cc.done_at is null
      and (new.status <> 'unloaded' or cc.rule <> 'pod_chase');
  end if;
  return new;
end;
$$;
create trigger bookings_trip_milestones after update of status on public.bookings
  for each row execute function app.trip_milestones();

-- Phase 5 listed states that do not exist (loading, unloading); use the real ones.
create or replace function app.release_truck_on_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' and old.truck_id is not null then
    update public.trucks set status = 'available'
    where id = old.truck_id and status = 'on_trip'
      and not exists (select 1 from public.bookings b where b.truck_id = old.truck_id and b.id <> new.id
        and b.status in ('assigned', 'reached_pickup', 'loaded', 'in_transit', 'reached_drop', 'exception'));
  end if;
  return new;
end;
$$;

/**
 * Forward trip move made by the system (a clear driver reply): only the
 * assigned -> ... -> unloaded steps, checked against booking_transitions.
 * Staff moves go through ops_transition_booking.
 */
create or replace function app.system_trip_move(p_booking uuid, p_to text, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
begin
  if p_to not in ('reached_pickup', 'loaded', 'in_transit', 'reached_drop', 'unloaded') then
    return false;
  end if;
  select * into v_b from public.bookings where id = p_booking for update;
  if not exists (select 1 from public.booking_transitions t where t.from_state = v_b.status and t.to_state = p_to) then
    return false;
  end if;
  perform set_config('app.booking_transition', 'on', true);
  perform set_config('app.reason', p_reason, true);
  update public.bookings set status = p_to, status_changed_at = now(), status_reason = p_reason,
    sla_due_at = now() + make_interval(mins => (select s.sla_minutes from public.booking_states s where s.key = p_to))
  where id = p_booking;
  perform set_config('app.booking_transition', 'off', true);
  return true;
end;
$$;
revoke all on function app.system_trip_move(uuid, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Exceptions.
-- ---------------------------------------------------------------------------
create table public.exception_playbooks (
  exception_type    text primary key check (exception_type in ('delay', 'breakdown', 'accident',
                      'route_deviation', 'shipper_not_ready', 'unloading_delay', 'damage_shortage',
                      'wrong_address', 'driver_unreachable')),
  label             text not null,
  default_severity  text not null check (default_severity in ('low', 'medium', 'high', 'critical')),
  sla_minutes       integer not null check (sla_minutes > 0),
  blocks_trip       boolean not null default false,
  notify_template   text,
  checklist         text[] not null
);
alter table public.exception_playbooks enable row level security;
grant select on public.exception_playbooks to authenticated;
grant all on public.exception_playbooks to service_role;
create policy "staff read exception playbooks" on public.exception_playbooks for select to authenticated using (true);

insert into public.exception_playbooks (exception_type, label, default_severity, sla_minutes, blocks_trip, notify_template, checklist) values
  ('delay', 'Delay', 'medium', 120, false, 'delay_notice',
    array['Confirm the reason with the driver', 'Get a new ETA', 'Tell the shipper the new ETA']),
  ('breakdown', 'Breakdown', 'high', 60, true, 'delay_notice',
    array['Driver and load safe', 'Location and what is broken', 'Repair time from the transporter',
      'Replacement truck needed?', 'Tell the shipper']),
  ('accident', 'Accident', 'critical', 30, true, null,
    array['Driver and others safe, emergency help called if needed', 'Location and photos',
      'Load condition', 'Transporter and insurer informed', 'Police report number if any', 'Ops manager informed']),
  ('route_deviation', 'Route deviation', 'medium', 60, false, null,
    array['Call the driver for the reason', 'Agree the route back', 'Note it for the transporter score']),
  ('shipper_not_ready', 'Shipper not ready (detention)', 'low', 180, false, null,
    array['Confirm with the shipper when loading starts', 'Detention timer running', 'Note who was told']),
  ('unloading_delay', 'Unloading delay', 'low', 180, false, null,
    array['Confirm with the consignee when unloading starts', 'Detention timer running', 'Note who was told']),
  ('damage_shortage', 'Damage or shortage', 'high', 240, false, null,
    array['Photos of the damage or count', 'Note it on the POD', 'Driver and consignee statements', 'Open a ticket for the claim']),
  ('wrong_address', 'Wrong address', 'medium', 60, true, null,
    array['Correct address from the shipper', 'Send the driver the new location', 'Extra distance noted']),
  ('driver_unreachable', 'Driver unreachable', 'high', 60, false, null,
    array['Tried the driver 3 times', 'Called the transporter', 'Last known location checked']);

create table public.trip_exceptions (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null,
  trip_id            uuid not null,
  booking_id         uuid not null,
  event_id           uuid references public.trip_events (id),
  exception_type     text not null references public.exception_playbooks (exception_type),
  severity           text not null check (severity in ('low', 'medium', 'high', 'critical')),
  blocks_trip        boolean not null default false,
  owner_id           uuid references public.staff (id),
  due_at             timestamptz not null,
  checklist          jsonb not null default '[]'::jsonb,
  notes              text,
  status             text not null default 'open' check (status in ('open', 'resolved')),
  resolution         text,
  resolved_at        timestamptz,
  resolved_by        uuid references public.staff (id),
  ticket_id          uuid,
  raised_by_system   boolean not null default false,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  foreign key (trip_id, client_account_id) references public.trips (id, client_account_id),
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id),
  check (status <> 'resolved' or char_length(coalesce(resolution, '')) >= 5)
);
create index trip_exceptions_open_idx on public.trip_exceptions (client_account_id, due_at) where status = 'open';
create index trip_exceptions_booking_idx on public.trip_exceptions (booking_id);
select app.setup_ops_table('public.trip_exceptions', 'trips');
revoke insert, update on public.trip_exceptions from authenticated;

/** Queues a WhatsApp template to the shipper of a booking (sent by the Phase 7 hub). */
create or replace function app.queue_shipper_message(p_booking uuid, p_template text, p_summary text, p_staff uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id,
    staff_id, summary, disposition, delivery_status)
  select b.client_account_id, 'whatsapp', 'outbound', 'shipper', b.shipper_id, b.id, p_staff, p_summary,
    'template:' || p_template || ':' || coalesce(s.preferred_language, 'en'), 'queued'
  from public.bookings b join public.shippers s on s.id = b.shipper_id
  where b.id = p_booking
$$;

/** Opens an exception (no permission check; callers check). Returns its id. */
create or replace function app.raise_exception(p_booking uuid, p_type text, p_severity text, p_notes text,
  p_staff uuid, p_by_system boolean default false)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_tr public.trips;
  v_pb public.exception_playbooks;
  v_event uuid;
  v_id uuid;
  v_user uuid := (select s.user_id from public.staff s where s.id = p_staff);
begin
  select * into v_b from public.bookings where id = p_booking;
  select * into v_tr from public.trips where booking_id = p_booking;
  select * into v_pb from public.exception_playbooks where exception_type = p_type;
  if v_tr.id is null then
    raise exception 'This booking has no trip yet' using errcode = '23514', hint = 'no_trip';
  end if;
  if v_pb.exception_type is null then
    raise exception 'Unknown exception type %', p_type using errcode = '23514';
  end if;
  insert into public.trip_events (client_account_id, trip_id, kind, exception_type, severity, source, payload, created_by)
  values (v_b.client_account_id, v_tr.id, 'exception', p_type, coalesce(p_severity, v_pb.default_severity),
    'agent', jsonb_build_object('notes', p_notes, 'system', p_by_system), v_user)
  returning id into v_event;
  insert into public.trip_exceptions (client_account_id, trip_id, booking_id, event_id, exception_type, severity,
    blocks_trip, owner_id, due_at, checklist, notes, raised_by_system, created_by)
  values (v_b.client_account_id, v_tr.id, p_booking, v_event, p_type, coalesce(p_severity, v_pb.default_severity),
    v_pb.blocks_trip, coalesce(p_staff, v_tr.owner_id), now() + make_interval(mins => v_pb.sla_minutes),
    (select coalesce(jsonb_agg(jsonb_build_object('item', c, 'done', false)), '[]'::jsonb) from unnest(v_pb.checklist) c),
    nullif(btrim(coalesce(p_notes, '')), ''), p_by_system, v_user)
  returning id into v_id;
  if v_pb.notify_template is not null then
    perform app.queue_shipper_message(p_booking, v_pb.notify_template,
      v_b.ref || ': ' || lower(v_pb.label) || coalesce(', ETA ' ||
        to_char(v_tr.eta at time zone 'Asia/Kolkata', 'DD Mon HH12:MI am'), ''), p_staff);
  end if;
  return v_id;
end;
$$;
revoke all on function app.raise_exception(uuid, text, text, text, uuid, boolean) from public, anon, authenticated;

/** Raises an exception on a trip. A blocking type (breakdown, accident, wrong address) moves the booking to exception. */
create or replace function public.ops_raise_exception(p_booking uuid, p_type text, p_severity text default null,
  p_notes text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_id uuid;
  v_label text;
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or not app.has_permission(v_b.client_account_id, 'trips.edit') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_notes)), 0) < 5 then
    raise exception 'Say what happened (at least 5 characters)' using errcode = 'P0001', hint = 'reason_required';
  end if;
  if p_severity is not null and p_severity not in ('low', 'medium', 'high', 'critical') then
    raise exception 'Unknown severity %', p_severity using errcode = '23514';
  end if;
  v_id := app.raise_exception(p_booking, p_type, p_severity, p_notes, app.my_staff_id(v_b.client_account_id));
  select label into v_label from public.exception_playbooks where exception_type = p_type;
  if (select blocks_trip from public.exception_playbooks where exception_type = p_type)
     and v_b.status <> 'exception' then
    perform public.ops_transition_booking(p_booking, 'exception', v_label || ': ' || btrim(p_notes), '{}'::jsonb);
  end if;
  perform set_config('app.reason', 'Exception: ' || v_label, true);
  update public.trips set last_event_at = now(), last_source = 'agent' where booking_id = p_booking;
  return v_id;
end;
$$;
revoke all on function public.ops_raise_exception(uuid, text, text, text) from public, anon;
grant execute on function public.ops_raise_exception(uuid, text, text, text) to authenticated;

/** Updates an open exception: checklist ticks, owner, severity, notes. */
create or replace function public.ops_update_exception(p_id uuid, p_checklist jsonb default null,
  p_owner uuid default null, p_severity text default null, p_notes text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_x public.trip_exceptions;
begin
  select * into v_x from public.trip_exceptions where id = p_id for update;
  if not found or not app.has_permission(v_x.client_account_id, 'trips.edit') then
    raise exception 'Exception not found' using errcode = '42501';
  end if;
  if v_x.status <> 'open' then
    raise exception 'This exception is resolved' using errcode = '23514', hint = 'invalid_state';
  end if;
  if p_checklist is not null and (jsonb_typeof(p_checklist) <> 'array'
     or jsonb_array_length(p_checklist) <> jsonb_array_length(v_x.checklist)) then
    raise exception 'The checklist must keep its items' using errcode = '23514';
  end if;
  if p_owner is not null and not exists (select 1 from public.staff s where s.id = p_owner
     and s.client_account_id = v_x.client_account_id and s.active) then
    raise exception 'Unknown owner' using errcode = '23514';
  end if;
  if p_severity is not null and p_severity not in ('low', 'medium', 'high', 'critical') then
    raise exception 'Unknown severity %', p_severity using errcode = '23514';
  end if;
  perform set_config('app.reason', 'Exception updated', true);
  update public.trip_exceptions set
    checklist = case when p_checklist is null then checklist else (
      select jsonb_agg(jsonb_build_object('item', o.value ->> 'item', 'done', coalesce((n.value ->> 'done')::boolean, false))
        order by o.ord)
      from jsonb_array_elements(checklist) with ordinality o(value, ord)
      join jsonb_array_elements(p_checklist) with ordinality n(value, ord) using (ord)) end,
    owner_id = coalesce(p_owner, owner_id),
    severity = coalesce(p_severity, severity),
    notes = coalesce(nullif(btrim(coalesce(p_notes, '')), ''), notes)
  where id = p_id;
end;
$$;
revoke all on function public.ops_update_exception(uuid, jsonb, uuid, text, text) from public, anon;
grant execute on function public.ops_update_exception(uuid, jsonb, uuid, text, text) to authenticated;

/**
 * Resolves an exception. When it is the last open blocking exception of a
 * booking in `exception`, the booking resumes to where it was, which needs
 * trips.approve (team lead) like any exception exit.
 */
create or replace function public.ops_resolve_exception(p_id uuid, p_resolution text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_x public.trip_exceptions;
  v_b public.bookings;
begin
  select * into v_x from public.trip_exceptions where id = p_id for update;
  if not found or not app.has_permission(v_x.client_account_id, 'trips.edit') then
    raise exception 'Exception not found' using errcode = '42501';
  end if;
  if v_x.status <> 'open' then
    raise exception 'This exception is already resolved' using errcode = '23514', hint = 'invalid_state';
  end if;
  if coalesce(char_length(btrim(p_resolution)), 0) < 5 then
    raise exception 'Say how it was resolved (at least 5 characters)' using errcode = 'P0001', hint = 'reason_required';
  end if;
  select * into v_b from public.bookings where id = v_x.booking_id for update;
  if v_x.blocks_trip and v_b.status = 'exception'
     and not exists (select 1 from public.trip_exceptions o where o.booking_id = v_x.booking_id
       and o.id <> p_id and o.status = 'open' and o.blocks_trip) then
    perform public.ops_transition_booking(v_x.booking_id, v_b.exception_from_state,
      'Resolved: ' || btrim(p_resolution), '{}'::jsonb);
  end if;
  perform set_config('app.reason', 'Exception resolved', true);
  update public.trip_exceptions set status = 'resolved', resolution = btrim(p_resolution), resolved_at = now(),
    resolved_by = app.my_staff_id(v_x.client_account_id)
  where id = p_id;
  insert into public.trip_events (client_account_id, trip_id, kind, source, payload, created_by)
  values (v_x.client_account_id, v_x.trip_id, 'note', 'agent',
    jsonb_build_object('text', 'Resolved ' || v_x.exception_type || ': ' || btrim(p_resolution)), auth.uid());
end;
$$;
revoke all on function public.ops_resolve_exception(uuid, text) from public, anon;
grant execute on function public.ops_resolve_exception(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Trip updates and check-calls.
-- ---------------------------------------------------------------------------
/** Shipper template for a trip state, if the shipper is told about it. */
create or replace function app.state_template(p_state text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_state when 'reached_pickup' then 'trip_reached_pickup' when 'loaded' then 'trip_loaded'
    when 'reached_drop' then 'trip_reached_drop' else null end
$$;

/**
 * One trip update, from a check-call or not. p (jsonb):
 *   check_call_id  answer this check-call (else the open one, if any)
 *   outcome        reached | on_the_way | delayed | issue | not_reachable
 *   source         call (default) | whatsapp | agent
 *   location_text, lat, lng, eta, note
 *   state_to       next state (checked by ops_transition_booking)
 *   notify_shipper default true: queue the shipper message for the new state
 *   issue          {type, severity, notes}: raises an exception
 *   review_event_id a driver reply this update confirms
 * A driver who can't be reached three times in a row raises
 * driver_unreachable; each miss schedules a retry in 30 minutes.
 */
create or replace function public.ops_update_trip(p_booking uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_tr public.trips;
  v_cc public.check_calls;
  v_me uuid;
  v_source text := coalesce(p ->> 'source', 'call');
  v_outcome text := p ->> 'outcome';
  v_state text := nullif(p ->> 'state_to', '');
  v_eta timestamptz := (p ->> 'eta')::timestamptz;
  v_loc text := nullif(btrim(coalesce(p ->> 'location_text', '')), '');
  v_lat double precision := (p ->> 'lat')::double precision;
  v_lng double precision := (p ->> 'lng')::double precision;
  v_note text := nullif(btrim(coalesce(p ->> 'note', '')), '');
  v_misses integer;
  v_template text;
  v_exception uuid;
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or not app.has_permission(v_b.client_account_id, 'trips.edit') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  select * into v_tr from public.trips where booking_id = p_booking for update;
  if v_tr.id is null then
    raise exception 'This booking has no trip yet' using errcode = '23514', hint = 'no_trip';
  end if;
  if v_source not in ('call', 'whatsapp', 'agent') then
    raise exception 'Unknown source %', v_source using errcode = '23514';
  end if;
  if v_outcome is not null and v_outcome not in ('reached', 'on_the_way', 'delayed', 'issue', 'not_reachable') then
    raise exception 'Unknown outcome %', v_outcome using errcode = '23514';
  end if;
  if (v_lat is null) <> (v_lng is null) or (v_lat is not null and (v_lat not between -90 and 90 or v_lng not between -180 and 180)) then
    raise exception 'Give both latitude and longitude' using errcode = '23514';
  end if;
  v_me := app.my_staff_id(v_b.client_account_id);

  if nullif(p ->> 'check_call_id', '') is not null then
    select * into v_cc from public.check_calls where id = (p ->> 'check_call_id')::uuid and trip_id = v_tr.id for update;
    if v_cc.id is null then
      raise exception 'Check-call not found' using errcode = '23514';
    end if;
  else
    select * into v_cc from public.check_calls where trip_id = v_tr.id and done_at is null for update;
  end if;

  -- Not reachable: nothing else to record; retry, and after three misses raise an exception.
  if v_outcome = 'not_reachable' then
    perform set_config('app.reason', 'Driver not reachable', true);
    if v_cc.id is not null and v_cc.done_at is null then
      update public.check_calls set done_at = clock_timestamp(), outcome = 'not_reachable', notes = v_note,
        assigned_to = coalesce(assigned_to, v_me) where id = v_cc.id;
    end if;
    insert into public.check_calls (client_account_id, trip_id, due_at, rule, assigned_to, created_by)
    values (v_b.client_account_id, v_tr.id, now() + interval '30 minutes', 'retry', v_tr.owner_id, auth.uid())
    on conflict do nothing;
    select count(*) into v_misses from (
      select cc.outcome from public.check_calls cc where cc.trip_id = v_tr.id and cc.done_at is not null
      order by cc.done_at desc limit 3) x
    where x.outcome = 'not_reachable';
    if v_misses >= 3 and not exists (select 1 from public.trip_exceptions x where x.trip_id = v_tr.id
       and x.exception_type = 'driver_unreachable' and x.status = 'open') then
      v_exception := app.raise_exception(p_booking, 'driver_unreachable', null, 'No answer on 3 check-calls', v_me);
    end if;
    return jsonb_build_object('status', v_b.status, 'exception_id', v_exception);
  end if;

  if v_state is not null then
    perform public.ops_transition_booking(p_booking, v_state, v_note, '{}'::jsonb);
  end if;
  perform set_config('app.reason', 'Trip update', true);

  if v_state is not null then
    insert into public.trip_events (client_account_id, trip_id, kind, state, location_text, lat, lng, source, created_by)
    values (v_b.client_account_id, v_tr.id, 'status', v_state, v_loc, v_lat, v_lng, v_source, auth.uid());
    v_template := app.state_template(v_state);
    if v_template is not null and coalesce((p ->> 'notify_shipper')::boolean, true) then
      perform app.queue_shipper_message(p_booking, v_template,
        v_b.ref || ': ' || replace(v_state, '_', ' ') || coalesce(' at ' || v_loc, ''), v_me);
    end if;
  elsif v_loc is not null or v_lat is not null then
    insert into public.trip_events (client_account_id, trip_id, kind, location_text, lat, lng, source, created_by)
    values (v_b.client_account_id, v_tr.id, 'location', v_loc, v_lat, v_lng, v_source, auth.uid());
  end if;
  if v_eta is not null then
    insert into public.trip_events (client_account_id, trip_id, kind, eta, source, created_by)
    values (v_b.client_account_id, v_tr.id, 'eta', v_eta, v_source, auth.uid());
  end if;
  if v_note is not null and v_state is null then
    insert into public.trip_events (client_account_id, trip_id, kind, source, payload, created_by)
    values (v_b.client_account_id, v_tr.id, 'note', v_source, jsonb_build_object('text', v_note), auth.uid());
  end if;

  update public.trips set
    last_event_at = now(),
    last_source = v_source,
    last_location_text = coalesce(v_loc, last_location_text),
    last_lat = coalesce(v_lat, last_lat),
    last_lng = coalesce(v_lng, last_lng),
    eta = coalesce(v_eta, eta),
    owner_id = coalesce(owner_id, v_me)
  where id = v_tr.id;

  -- Any update answers the open check-call; the sweep schedules the next one.
  if v_cc.id is not null and v_cc.done_at is null then
    update public.check_calls set done_at = clock_timestamp(),
      outcome = coalesce(v_outcome, case when v_state is not null then 'reached' else 'updated' end),
      notes = v_note, assigned_to = coalesce(assigned_to, v_me)
    where id = v_cc.id;
  end if;

  if nullif(p ->> 'review_event_id', '') is not null then
    update public.trip_events set reviewed_at = now(), reviewed_by = v_me
    where id = (p ->> 'review_event_id')::uuid and trip_id = v_tr.id;
  end if;

  if jsonb_typeof(p -> 'issue') = 'object' then
    v_exception := public.ops_raise_exception(p_booking, p -> 'issue' ->> 'type', p -> 'issue' ->> 'severity',
      coalesce(p -> 'issue' ->> 'notes', v_note));
  end if;

  return jsonb_build_object('status', (select status from public.bookings where id = p_booking),
    'exception_id', v_exception);
end;
$$;
revoke all on function public.ops_update_trip(uuid, jsonb) from public, anon;
grant execute on function public.ops_update_trip(uuid, jsonb) to authenticated;

/** Takes a trip: its check-calls come to me. */
create or replace function public.ops_claim_trip(p_booking uuid, p_claim boolean default true)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tr public.trips;
  v_me uuid;
begin
  select * into v_tr from public.trips where booking_id = p_booking for update;
  if v_tr.id is null or not app.has_permission(v_tr.client_account_id, 'trips.edit') then
    raise exception 'Trip not found' using errcode = '42501';
  end if;
  v_me := app.my_staff_id(v_tr.client_account_id);
  perform set_config('app.reason', case when p_claim then 'Trip claimed' else 'Trip released' end, true);
  update public.trips set owner_id = case when p_claim then v_me else null end where id = v_tr.id;
  update public.check_calls set assigned_to = case when p_claim then v_me else null end
  where trip_id = v_tr.id and done_at is null;
end;
$$;
revoke all on function public.ops_claim_trip(uuid, boolean) from public, anon;
grant execute on function public.ops_claim_trip(uuid, boolean) to authenticated;

/** Moves the open check-call to another time (driver asked to call back, etc.). */
create or replace function public.ops_reschedule_check_call(p_id uuid, p_due_at timestamptz, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_cc public.check_calls;
begin
  select * into v_cc from public.check_calls where id = p_id for update;
  if not found or not app.has_permission(v_cc.client_account_id, 'trips.edit') then
    raise exception 'Check-call not found' using errcode = '42501';
  end if;
  if v_cc.done_at is not null then
    raise exception 'This check-call is done' using errcode = '23514', hint = 'invalid_state';
  end if;
  if p_due_at is null or p_due_at < now() - interval '5 minutes' or p_due_at > now() + interval '2 days' then
    raise exception 'Pick a time in the next two days' using errcode = '23514';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  update public.check_calls set due_at = p_due_at, escalated_at = null,
    notes = 'Rescheduled: ' || btrim(p_reason)
  where id = p_id;
end;
$$;
revoke all on function public.ops_reschedule_check_call(uuid, timestamptz, text) from public, anon;
grant execute on function public.ops_reschedule_check_call(uuid, timestamptz, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Board and detail.
-- ---------------------------------------------------------------------------
/** Active trips for the control tower. Overdue = the open check-call is later than the grace. */
create or replace function public.ops_trip_board(p_account uuid)
returns table (
  booking_id uuid, trip_id uuid, ref text, status text, exception_from_state text,
  from_city text, to_city text, pickup_window_start timestamptz, shipper_name text, transporter_name text,
  vehicle_number text, driver_name text, driver_phone_masked text,
  last_event_at timestamptz, last_source text, last_location_text text, last_lat double precision,
  last_lng double precision, eta timestamptz, delay_risk text, owner_id uuid, owner_name text,
  next_check_id uuid, next_check_due_at timestamptz, next_check_rule text, overdue boolean,
  open_exceptions integer, driver_updates_to_review integer, detention_minutes integer, pod_status text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_grace numeric := app.setting_num(p_account, 'overdue_grace_minutes', 30);
  v_free jsonb := app.setting_json(p_account, 'detention_free_hours', '{"pickup": 3, "drop": 3}');
begin
  if not app.has_permission(p_account, 'trips.view') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
  select b.id, tr.id, b.ref, b.status, b.exception_from_state, r.from_city, r.to_city, b.pickup_window_start,
    s.name, t.name, tk.vehicle_number, d.name, d.phone_masked,
    tr.last_event_at, tr.last_source, tr.last_location_text, tr.last_lat, tr.last_lng, tr.eta, tr.delay_risk,
    tr.owner_id, st.full_name, cc.id, cc.due_at, cc.rule,
    coalesce(cc.due_at + make_interval(mins => v_grace::int) < now(), false),
    (select count(*)::int from public.trip_exceptions x where x.trip_id = tr.id and x.status = 'open'),
    (select count(*)::int from public.trip_events e where e.trip_id = tr.id and e.source = 'whatsapp'
      and e.reviewed_at is null and (e.payload ->> 'needs_review') = 'true'),
    case
      when b.status = 'reached_pickup' then app.detention_minutes(tr.reached_pickup_at, null, (v_free ->> 'pickup')::numeric)
      when b.status = 'reached_drop' then app.detention_minutes(tr.reached_drop_at, null, (v_free ->> 'drop')::numeric)
      else tr.detention_pickup_minutes + tr.detention_drop_minutes end,
    (select p.status from public.pods p where p.booking_id = b.id order by p.created_at desc limit 1)
  from public.trips tr
  join public.bookings b on b.id = tr.booking_id
  join public.shippers s on s.id = b.shipper_id
  left join public.transporters t on t.id = b.transporter_id
  left join public.trucks tk on tk.id = tr.truck_id
  left join public.drivers d on d.id = tr.driver_id
  left join public.staff st on st.id = tr.owner_id
  left join public.check_calls cc on cc.trip_id = tr.id and cc.done_at is null
  left join lateral app.booking_route(b.id) r on true
  where tr.client_account_id = p_account
    and b.status in ('assigned', 'reached_pickup', 'loaded', 'in_transit', 'reached_drop', 'unloaded',
      'pod_collected', 'exception')
  order by cc.due_at nulls last, b.pickup_window_start
  limit 500;
end;
$$;
revoke all on function public.ops_trip_board(uuid) from public, anon;
grant execute on function public.ops_trip_board(uuid) to authenticated;

/** Everything about one trip: booking, events, check-calls, exceptions, POD, tracking links, next moves. */
create or replace function public.ops_trip_detail(p_booking uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_tr public.trips;
  v_free jsonb;
begin
  select * into v_b from public.bookings where id = p_booking;
  if not found or not app.has_permission(v_b.client_account_id, 'trips.view') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  select * into v_tr from public.trips where booking_id = p_booking;
  if v_tr.id is null then
    raise exception 'This booking has no trip yet' using errcode = 'P0002', hint = 'no_trip';
  end if;
  v_free := app.setting_json(v_b.client_account_id, 'detention_free_hours', '{"pickup": 3, "drop": 3}');
  return jsonb_build_object(
    'booking', (select jsonb_build_object('id', b.id, 'ref', b.ref, 'status', b.status,
        'exception_from_state', b.exception_from_state, 'status_changed_at', b.status_changed_at,
        'sla_due_at', b.sla_due_at, 'pickup_window_start', b.pickup_window_start,
        'pickup_window_end', b.pickup_window_end, 'truck_type_slug', b.truck_type_slug,
        'material', b.material, 'packages', b.packages, 'weight_tonnes', b.weight_tonnes,
        'instructions', b.instructions, 'shipper_name', s.name, 'transporter_name', t.name,
        'from_city', r.from_city, 'to_city', r.to_city, 'pickup_address', r.pickup_address,
        'drop_address', r.drop_address)
      from public.bookings b join public.shippers s on s.id = b.shipper_id
      left join public.transporters t on t.id = b.transporter_id
      left join lateral app.booking_route(b.id) r on true
      where b.id = p_booking),
    'trip', jsonb_build_object('id', v_tr.id, 'owner_id', v_tr.owner_id,
      'owner_name', (select full_name from public.staff where id = v_tr.owner_id),
      'vehicle_number', (select vehicle_number from public.trucks where id = v_tr.truck_id),
      'driver_name', (select name from public.drivers where id = v_tr.driver_id),
      'driver_phone_masked', (select phone_masked from public.drivers where id = v_tr.driver_id),
      'driver_languages', (select languages from public.drivers where id = v_tr.driver_id),
      'eta', v_tr.eta, 'delay_risk', v_tr.delay_risk, 'last_event_at', v_tr.last_event_at,
      'last_source', v_tr.last_source, 'last_location_text', v_tr.last_location_text,
      'last_lat', v_tr.last_lat, 'last_lng', v_tr.last_lng, 'started_at', v_tr.started_at,
      'reached_pickup_at', v_tr.reached_pickup_at, 'loaded_at', v_tr.loaded_at,
      'reached_drop_at', v_tr.reached_drop_at, 'unloaded_at', v_tr.unloaded_at,
      'detention_free_hours', v_free,
      'detention_pickup_minutes', case when v_b.status = 'reached_pickup'
        then app.detention_minutes(v_tr.reached_pickup_at, null, (v_free ->> 'pickup')::numeric)
        else v_tr.detention_pickup_minutes end,
      'detention_drop_minutes', case when v_b.status = 'reached_drop'
        then app.detention_minutes(v_tr.reached_drop_at, null, (v_free ->> 'drop')::numeric)
        else v_tr.detention_drop_minutes end,
      'detention_rate_paise_per_hour', app.setting_num(v_b.client_account_id, 'detention_rate_paise_per_hour', 0)),
    'events', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'kind', e.kind, 'state', e.state,
        'location_text', e.location_text, 'lat', e.lat, 'lng', e.lng, 'eta', e.eta,
        'exception_type', e.exception_type, 'severity', e.severity, 'source', e.source,
        'confidence', e.confidence, 'payload', e.payload, 'occurred_at', e.occurred_at,
        'reviewed_at', e.reviewed_at, 'by', st.full_name) order by e.occurred_at desc)
      from public.trip_events e left join public.staff st on st.user_id = e.created_by
        and st.client_account_id = e.client_account_id
      where e.trip_id = v_tr.id), '[]'::jsonb),
    'check_calls', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'due_at', c.due_at, 'rule', c.rule,
        'done_at', c.done_at, 'outcome', c.outcome, 'notes', c.notes, 'assigned_to', c.assigned_to,
        'escalated_at', c.escalated_at) order by c.due_at desc)
      from (select * from public.check_calls where trip_id = v_tr.id order by due_at desc limit 30) c), '[]'::jsonb),
    'exceptions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'exception_type', x.exception_type,
        'label', pb.label, 'severity', x.severity, 'blocks_trip', x.blocks_trip, 'owner_id', x.owner_id,
        'owner_name', st.full_name, 'due_at', x.due_at, 'checklist', x.checklist, 'notes', x.notes,
        'status', x.status, 'resolution', x.resolution, 'resolved_at', x.resolved_at,
        'raised_by_system', x.raised_by_system, 'created_at', x.created_at) order by x.created_at desc)
      from public.trip_exceptions x join public.exception_playbooks pb using (exception_type)
      left join public.staff st on st.id = x.owner_id
      where x.trip_id = v_tr.id), '[]'::jsonb),
    'pods', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'status', p.status, 'source', p.source,
        'received_by', p.received_by, 'received_at', p.received_at, 'packages_received', p.packages_received,
        'shortage_notes', p.shortage_notes, 'damage_notes', p.damage_notes, 'rejection_reason', p.rejection_reason,
        'verified_at', p.verified_at, 'created_at', p.created_at,
        'submitted_by_me', p.created_by = auth.uid(),
        'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'file_name', f.file_name,
            'mime_type', f.mime_type) order by f.created_at) from public.pod_files f where f.pod_id = p.id), '[]'::jsonb))
        order by p.created_at desc)
      from public.pods p where p.booking_id = p_booking), '[]'::jsonb),
    'tracking_links', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'expires_at', l.expires_at,
        'revoked_at', l.revoked_at, 'created_at', l.created_at, 'views', l.views, 'last_viewed_at', l.last_viewed_at)
        order by l.created_at desc)
      from public.tracking_links l where l.booking_id = p_booking), '[]'::jsonb),
    'moves', coalesce((select jsonb_agg(jsonb_build_object('to', tt.to_state, 'requires_reason', tt.requires_reason,
        'allowed', app.has_permission(v_b.client_account_id, tt.permission_key)) order by bs.seq)
      from public.booking_transitions tt join public.booking_states bs on bs.key = tt.to_state
      where tt.from_state = v_b.status and tt.to_state not in ('cancelled', 'exception')
        and (v_b.status <> 'exception' or tt.to_state = v_b.exception_from_state)), '[]'::jsonb),
    'can_approve', app.has_permission(v_b.client_account_id, 'trips.approve'),
    'can_edit', app.has_permission(v_b.client_account_id, 'trips.edit')
  );
end;
$$;
revoke all on function public.ops_trip_detail(uuid) from public, anon;
grant execute on function public.ops_trip_detail(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. POD.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pod-files', 'pod-files', false, 10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Upload into <account>/<booking>/... with trips.edit; nobody reads directly.
create policy pod_files_upload on storage.objects for insert to authenticated
  with check (
    bucket_id = 'pod-files'
    and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
    and (storage.foldername(name))[2] ~ '^[0-9a-f-]{36}$'
    and app.has_permission(((storage.foldername(name))[1])::uuid, 'trips.edit')
  );

create table public.pod_files (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null,
  pod_id             uuid not null references public.pods (id),
  booking_id         uuid not null,
  storage_path       text not null unique,
  file_name          text,
  mime_type          text,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id)
);
create index pod_files_pod_idx on public.pod_files (pod_id);
select app.setup_ops_table('public.pod_files', 'trips');
revoke insert, update on public.pod_files from authenticated;

/**
 * Submits a POD for an unloaded booking (or again after a rejection). p:
 * received_by, received_at, packages_received, shortage_notes, damage_notes,
 * source (agent | whatsapp | driver_app | shipper), files [{path, name, mime}]
 * already uploaded to pod-files/<account>/<booking>/.
 */
create or replace function public.ops_submit_pod(p_booking uuid, p jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_id uuid;
  v_f jsonb;
  v_prefix text;
  v_latest public.pods;
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or not app.has_permission(v_b.client_account_id, 'trips.edit') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  select * into v_latest from public.pods where booking_id = p_booking order by created_at desc limit 1;
  if not (v_b.status = 'unloaded' or (v_b.status = 'pod_collected' and v_latest.status = 'rejected')) then
    raise exception 'A POD is added once the load is unloaded (booking is %)', v_b.status
      using errcode = '23514', hint = 'invalid_state';
  end if;
  if jsonb_typeof(p -> 'files') <> 'array' or jsonb_array_length(p -> 'files') = 0
     or jsonb_array_length(p -> 'files') > 10 then
    raise exception 'Attach 1 to 10 POD photos or PDFs' using errcode = '23514', hint = 'files_required';
  end if;
  if coalesce(char_length(btrim(p ->> 'received_by')), 0) < 2 then
    raise exception 'Who received the load?' using errcode = '23502', hint = 'required_field';
  end if;
  if coalesce(p ->> 'source', 'agent') not in ('agent', 'whatsapp', 'driver_app', 'shipper') then
    raise exception 'Unknown POD source' using errcode = '23514';
  end if;
  v_prefix := v_b.client_account_id || '/' || v_b.id || '/';
  for v_f in select * from jsonb_array_elements(p -> 'files') loop
    if left(coalesce(v_f ->> 'path', ''), char_length(v_prefix)) <> v_prefix
       or not exists (select 1 from storage.objects o where o.bucket_id = 'pod-files' and o.name = v_f ->> 'path') then
      raise exception 'POD file % was not uploaded for this booking', v_f ->> 'name' using errcode = '23514';
    end if;
  end loop;

  perform set_config('app.reason', 'POD submitted', true);
  insert into public.pods (client_account_id, booking_id, received_by, received_at, packages_received,
    shortage_notes, damage_notes, source, created_by)
  values (v_b.client_account_id, p_booking, btrim(p ->> 'received_by'),
    coalesce((p ->> 'received_at')::timestamptz, now()), (p ->> 'packages_received')::integer,
    nullif(btrim(coalesce(p ->> 'shortage_notes', '')), ''), nullif(btrim(coalesce(p ->> 'damage_notes', '')), ''),
    coalesce(p ->> 'source', 'agent'), auth.uid())
  returning id into v_id;
  insert into public.pod_files (client_account_id, pod_id, booking_id, storage_path, file_name, mime_type, created_by)
  select v_b.client_account_id, v_id, p_booking, f ->> 'path', f ->> 'name', f ->> 'mime', auth.uid()
  from jsonb_array_elements(p -> 'files') f;

  if v_b.status = 'unloaded' then
    perform public.ops_transition_booking(p_booking, 'pod_collected', null, '{}'::jsonb);
    perform set_config('app.reason', 'POD submitted', true);
  end if;
  insert into public.trip_events (client_account_id, trip_id, kind, source, payload, created_by)
  select v_b.client_account_id, tr.id, 'note', 'agent',
    jsonb_build_object('text', 'POD submitted, received by ' || btrim(p ->> 'received_by')), auth.uid()
  from public.trips tr where tr.booking_id = p_booking;
  return v_id;
end;
$$;
revoke all on function public.ops_submit_pod(uuid, jsonb) from public, anon;
grant execute on function public.ops_submit_pod(uuid, jsonb) to authenticated;

/** Verifies or rejects a POD. Needs trips.approve, and someone other than the submitter. */
create or replace function public.ops_verify_pod(p_pod uuid, p_approve boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.pods;
  v_b public.bookings;
  v_me uuid;
begin
  select * into v_p from public.pods where id = p_pod for update;
  if not found or not app.has_permission(v_p.client_account_id, 'trips.approve') then
    raise exception 'POD not found or you cannot verify PODs' using errcode = '42501';
  end if;
  if v_p.status <> 'pending' then
    raise exception 'This POD is already %', v_p.status using errcode = '23514', hint = 'invalid_state';
  end if;
  v_me := app.my_staff_id(v_p.client_account_id);
  if v_p.created_by = auth.uid() and (select r.key from public.staff s join public.roles r on r.id = s.role_id
       where s.id = v_me) <> 'super_admin' then
    raise exception 'Someone else must verify a POD you submitted' using errcode = '42501', hint = 'maker_checker';
  end if;
  select * into v_b from public.bookings where id = v_p.booking_id for update;
  if p_approve then
    perform set_config('app.reason', 'POD verified', true);
    update public.pods set status = 'verified', verified_by = v_me, verified_at = now() where id = p_pod;
    perform public.ops_transition_booking(v_p.booking_id, 'pod_verified', p_reason, '{}'::jsonb);
    perform app.queue_shipper_message(v_p.booking_id, 'trip_delivered_pod',
      v_b.ref || ': delivered, received by ' || coalesce(v_p.received_by, '?'), v_me);
  else
    if coalesce(char_length(btrim(p_reason)), 0) < 5 then
      raise exception 'Say why the POD is rejected' using errcode = 'P0001', hint = 'reason_required';
    end if;
    perform set_config('app.reason', 'POD rejected: ' || btrim(p_reason), true);
    update public.pods set status = 'rejected', verified_by = v_me, verified_at = now(),
      rejection_reason = btrim(p_reason) where id = p_pod;
    insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
    select v_p.client_account_id, s.id, 'approval', 'POD rejected: ' || v_b.ref, btrim(p_reason),
      '/trips?booking=' || v_b.id
    from public.staff s where s.user_id = v_p.created_by and s.client_account_id = v_p.client_account_id;
  end if;
end;
$$;
revoke all on function public.ops_verify_pod(uuid, boolean, text) from public, anon;
grant execute on function public.ops_verify_pod(uuid, boolean, text) to authenticated;

/** PODs waiting for verification (Approvals screen). */
create or replace function public.ops_pods_to_verify(p_account uuid)
returns table (pod_id uuid, booking_id uuid, ref text, shipper_name text, received_by text,
  received_at timestamptz, packages_received integer, booked_packages integer, shortage_notes text,
  damage_notes text, files integer, submitted_at timestamptz, submitted_by text, submitted_by_me boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_permission(p_account, 'trips.approve') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
  select p.id, b.id, b.ref, s.name, p.received_by, p.received_at, p.packages_received, b.packages,
    p.shortage_notes, p.damage_notes, (select count(*)::int from public.pod_files f where f.pod_id = p.id),
    p.created_at, st.full_name, p.created_by = auth.uid()
  from public.pods p
  join public.bookings b on b.id = p.booking_id
  join public.shippers s on s.id = b.shipper_id
  left join public.staff st on st.user_id = p.created_by and st.client_account_id = p.client_account_id
  where p.client_account_id = p_account and p.status = 'pending'
  order by p.created_at;
end;
$$;
revoke all on function public.ops_pods_to_verify(uuid) from public, anon;
grant execute on function public.ops_pods_to_verify(uuid) to authenticated;

/** Opening a POD file: permission check + REVEAL audit row; document-url signs it. */
create or replace function public.ops_pod_file_access(p_file uuid)
returns table (bucket text, storage_path text, file_name text, mime_type text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_f public.pod_files;
begin
  select * into v_f from public.pod_files where id = p_file;
  if v_f.id is null or not app.has_permission(v_f.client_account_id, 'trips.view') then
    raise exception 'Not found or you cannot open this file' using errcode = '42501';
  end if;
  perform audit.record(v_f.client_account_id, 'pod_files', v_f.id::text, 'REVEAL',
    array['file'], null, jsonb_build_object('booking_id', v_f.booking_id), 'Opened POD file');
  return query select 'pod-files'::text, v_f.storage_path, v_f.file_name, v_f.mime_type;
end;
$$;
revoke all on function public.ops_pod_file_access(uuid) from public, anon;
grant execute on function public.ops_pod_file_access(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Tracking links.
-- ---------------------------------------------------------------------------
create table public.tracking_links (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null,
  booking_id         uuid not null,
  token_hash         bytea not null unique,
  expires_at         timestamptz not null,
  revoked_at         timestamptz,
  views              integer not null default 0,
  last_viewed_at     timestamptz,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id)
);
create index tracking_links_booking_idx on public.tracking_links (booking_id);
select app.setup_ops_table('public.tracking_links', 'trips', array['token_hash']);
revoke insert, update on public.tracking_links from authenticated;

/**
 * Creates a tracking link. The token is returned once; only its SHA-256 is
 * stored. p_send queues the link to the shipper on WhatsApp.
 */
create or replace function public.ops_create_tracking_link(p_booking uuid, p_send boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_token text;
  v_url text;
  v_expires timestamptz;
  v_id uuid;
begin
  select * into v_b from public.bookings where id = p_booking;
  if not found or not app.has_permission(v_b.client_account_id, 'trips.edit') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  if not exists (select 1 from public.trips where booking_id = p_booking) then
    raise exception 'This booking has no trip yet' using errcode = '23514', hint = 'no_trip';
  end if;
  v_token := translate(rtrim(encode(extensions.gen_random_bytes(24), 'base64'), '='), '+/', '-_');
  v_expires := now() + make_interval(days => app.setting_num(v_b.client_account_id, 'tracking_link_days', 7)::int);
  perform set_config('app.reason', 'Tracking link created', true);
  insert into public.tracking_links (client_account_id, booking_id, token_hash, expires_at, created_by)
  values (v_b.client_account_id, p_booking, extensions.digest(v_token, 'sha256'), v_expires, auth.uid())
  returning id into v_id;
  v_url := rtrim(app.setting_json(v_b.client_account_id, 'public_site_url', '"https://truckbuck.in"') #>> '{}', '/')
    || '/track/' || v_token;
  if p_send then
    perform app.queue_shipper_message(p_booking, 'trip_tracking_link', v_b.ref || ': track your truck ' || v_url,
      app.my_staff_id(v_b.client_account_id));
  end if;
  return jsonb_build_object('id', v_id, 'token', v_token, 'url', v_url, 'expires_at', v_expires);
end;
$$;
revoke all on function public.ops_create_tracking_link(uuid, boolean) from public, anon;
grant execute on function public.ops_create_tracking_link(uuid, boolean) to authenticated;

create or replace function public.ops_revoke_tracking_link(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_l public.tracking_links;
begin
  select * into v_l from public.tracking_links where id = p_id for update;
  if not found or not app.has_permission(v_l.client_account_id, 'trips.edit') then
    raise exception 'Link not found' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  update public.tracking_links set revoked_at = coalesce(revoked_at, now()) where id = p_id;
end;
$$;
revoke all on function public.ops_revoke_tracking_link(uuid, text) from public, anon;
grant execute on function public.ops_revoke_tracking_link(uuid, text) to authenticated;

/**
 * Public tracking page (marketing site, server side with the site secret).
 * Only the ref, route cities, state, last-known city, ETA, vehicle, the
 * driver's first name and the shipper's language (to pick the page language):
 * no phone numbers, no prices, no addresses.
 */
create or replace function public.site_tracking_view(p_secret text, p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_l public.tracking_links;
  v_b public.bookings;
  v_tr public.trips;
  v_r record;
begin
  perform private.require_site_secret(p_secret);
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{20,64}$' then
    return jsonb_build_object('error', 'not_found');
  end if;
  select * into v_l from public.tracking_links where token_hash = extensions.digest(p_token, 'sha256');
  if v_l.id is null then
    return jsonb_build_object('error', 'not_found');
  end if;
  if v_l.revoked_at is not null or v_l.expires_at < now() then
    return jsonb_build_object('error', 'expired');
  end if;
  perform set_config('app.reason', 'Tracking link viewed', true);
  update public.tracking_links set views = views + 1, last_viewed_at = now() where id = v_l.id;
  select * into v_b from public.bookings where id = v_l.booking_id;
  select * into v_tr from public.trips where booking_id = v_l.booking_id;
  select * into v_r from app.booking_route(v_l.booking_id);
  return jsonb_build_object(
    'ref', v_b.ref,
    'status', case when v_b.status = 'exception' then coalesce(v_b.exception_from_state, 'assigned') else v_b.status end,
    'delayed', v_b.status = 'exception' or v_tr.delay_risk in ('medium', 'high'),
    'from_city', v_r.from_city, 'to_city', v_r.to_city,
    'pickup_window_start', v_b.pickup_window_start,
    'last_location_text', v_tr.last_location_text, 'last_update_at', v_tr.last_event_at,
    'eta', v_tr.eta,
    'vehicle_number', (select vehicle_number from public.trucks where id = v_tr.truck_id),
    'driver_first_name', (select split_part(name, ' ', 1) from public.drivers where id = v_tr.driver_id),
    'reached_pickup_at', v_tr.reached_pickup_at, 'loaded_at', v_tr.loaded_at,
    'reached_drop_at', v_tr.reached_drop_at, 'unloaded_at', v_tr.unloaded_at,
    'lang', (select preferred_language from public.shippers where id = v_b.shipper_id),
    'expires_at', v_l.expires_at);
end;
$$;
revoke all on function public.site_tracking_view(text, text) from public;
grant execute on function public.site_tracking_view(text, text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Driver replies and pings (service role; the webhook comes in Phase 7).
-- ---------------------------------------------------------------------------
/**
 * Reads a driver's WhatsApp reply. Quick replies 1-5 and common words in
 * English, Hindi and Tamil map to a state; a maps link or coordinates to a
 * location. Returns kind (status | location | note), state, lat, lng and a
 * confidence from 0 to 1.
 */
create or replace function app.parse_driver_reply(p_text text)
returns table (kind text, state text, lat double precision, lng double precision, confidence numeric)
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := lower(btrim(coalesce(p_text, '')));
  v_m text[];
begin
  v_m := regexp_match(v, '(-?[0-9]{1,2}\.[0-9]{3,})\s*,\s*(-?[0-9]{1,3}\.[0-9]{3,})');
  if v_m is not null then
    return query select 'location', null::text, v_m[1]::double precision, v_m[2]::double precision, 0.95;
    return;
  end if;
  if v ~ '(maps\.google\.|goo\.gl/maps|maps\.app\.goo\.gl|google\.com/maps)' then
    return query select 'location', null::text, null::double precision, null::double precision, 0.6;
    return;
  end if;
  if v ~ '^[1-5]([.)]|\s|$)' then
    return query select 'status',
      (array['reached_pickup', 'loaded', 'in_transit', 'reached_drop', 'unloaded'])[left(v, 1)::int],
      null::double precision, null::double precision,
      (case when v ~ '^[1-5][.)]?$' then 0.95 else 0.85 end)::numeric;
    return;
  end if;
  if v ~ '(unload|उतार|खाली|இறக்கி)' then
    return query select 'status', 'unloaded', null::double precision, null::double precision, 0.7;
  elsif v ~ '(on the way|on way|nikal|निकल|रास्ते|chal|புறப்பட|வழியில்)' then
    return query select 'status', 'in_transit', null::double precision, null::double precision, 0.7;
  elsif v ~ '(loaded|loading done|लोड हो|माल भर|ஏற்றி)' then
    return query select 'status', 'loaded', null::double precision, null::double precision, 0.7;
  elsif v ~ '(reached|pahunch|पहुंच|पहुँच|வந்துவிட்ட|அடைந்த)' then
    -- Pickup or drop depends on the trip: the ingest decides.
    return query select 'status', 'reached', null::double precision, null::double precision, 0.6;
  else
    return query select 'note', null::text, null::double precision, null::double precision, 0::numeric;
  end if;
end;
$$;
revoke all on function app.parse_driver_reply(text) from public, anon, authenticated;

/**
 * A WhatsApp message from a driver: recorded on their active trip. A clear
 * reply (confidence >= 0.8) that is the trip's next step moves the trip;
 * anything else waits for an agent (needs_review). Returns the event id.
 */
create or replace function app.ingest_driver_message(p_phone text, p_text text, p_media jsonb default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_d public.drivers;
  v_tr public.trips;
  v_b public.bookings;
  v_p record;
  v_state text;
  v_next text;
  v_event uuid;
  v_moved boolean := false;
begin
  select * into v_d from public.drivers where phone_e164 = p_phone and status = 'active' limit 1;
  if v_d.id is null then
    return null;
  end if;
  select tr.* into v_tr from public.trips tr join public.bookings b on b.id = tr.booking_id
  where tr.driver_id = v_d.id and b.status in ('assigned', 'reached_pickup', 'loaded', 'in_transit', 'reached_drop',
    'unloaded', 'exception')
  order by b.pickup_window_start desc limit 1;
  if v_tr.id is null then
    return null;
  end if;
  select * into v_b from public.bookings where id = v_tr.booking_id;
  select * into v_p from app.parse_driver_reply(p_text);
  v_next := case v_b.status when 'assigned' then 'reached_pickup' when 'reached_pickup' then 'loaded'
    when 'loaded' then 'in_transit' when 'in_transit' then 'reached_drop' when 'reached_drop' then 'unloaded' end;
  v_state := case when v_p.state = 'reached' then
      case when v_b.status = 'assigned' then 'reached_pickup' when v_b.status in ('loaded', 'in_transit') then 'reached_drop' end
    else v_p.state end;

  perform set_config('app.reason', 'Driver WhatsApp update', true);
  insert into public.trip_events (client_account_id, trip_id, kind, state, lat, lng, source, confidence, payload)
  values (v_tr.client_account_id, v_tr.id,
    case when v_p.kind = 'location' then 'location' when v_p.kind = 'status' then 'status' else 'note' end,
    v_state, v_p.lat, v_p.lng, 'whatsapp', v_p.confidence,
    jsonb_build_object('text', left(p_text, 500), 'media', p_media,
      'needs_review', not (v_p.kind = 'location' and v_p.lat is not null)
        and not (v_p.confidence >= 0.8 and v_state is not distinct from v_next)))
  returning id into v_event;

  if v_p.kind = 'status' and v_p.confidence >= 0.8 and v_state is not distinct from v_next then
    v_moved := app.system_trip_move(v_b.id, v_state, 'Driver replied on WhatsApp');
    if v_moved and app.state_template(v_state) is not null then
      perform app.queue_shipper_message(v_b.id, app.state_template(v_state),
        v_b.ref || ': ' || replace(v_state, '_', ' '), null);
    end if;
    perform set_config('app.reason', 'Driver WhatsApp update', true);
  end if;
  update public.trips set last_event_at = now(), last_source = 'whatsapp',
    last_lat = coalesce(v_p.lat, last_lat), last_lng = coalesce(v_p.lng, last_lng)
  where id = v_tr.id;
  if v_moved or (v_p.kind = 'location' and v_p.lat is not null) then
    update public.check_calls set done_at = now(), outcome = 'updated', notes = 'Driver updated on WhatsApp'
    where trip_id = v_tr.id and done_at is null;
  end if;
  return v_event;
end;
$$;
revoke all on function app.ingest_driver_message(text, text, jsonb) from public, anon, authenticated;
grant execute on function app.ingest_driver_message(text, text, jsonb) to service_role;

/** A GPS or driver-app location ping (adapter interface). */
create or replace function app.ingest_trip_ping(p_trip uuid, p_lat double precision, p_lng double precision,
  p_source text, p_at timestamptz default now())
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_source not in ('gps', 'driver_app') then
    raise exception 'Pings come from gps or driver_app';
  end if;
  perform set_config('app.reason', 'Location ping', true);
  insert into public.trip_events (client_account_id, trip_id, kind, lat, lng, source, occurred_at)
  select tr.client_account_id, tr.id, 'location', p_lat, p_lng, p_source, p_at
  from public.trips tr where tr.id = p_trip and tr.ended_at is null;
  update public.trips set last_lat = p_lat, last_lng = p_lng, last_event_at = greatest(coalesce(last_event_at, p_at), p_at),
    last_source = p_source
  where id = p_trip and ended_at is null;
end;
$$;
revoke all on function app.ingest_trip_ping(uuid, double precision, double precision, text, timestamptz)
  from public, anon, authenticated;
grant execute on function app.ingest_trip_ping(uuid, double precision, double precision, text, timestamptz) to service_role;

-- ---------------------------------------------------------------------------
-- 9. Sweep.
-- ---------------------------------------------------------------------------
/** When the next check-call of a trip is due, and why, from its state. */
create or replace function app.next_check_call(p_status text, p_trip public.trips, p_pickup timestamptz,
  p_interval_hours numeric, p_loading_hours numeric)
returns table (due_at timestamptz, rule text)
language sql
stable
set search_path = ''
as $$
  select x.due_at, x.rule from (
    select case p_status
        when 'assigned' then p_pickup - interval '1 hour'
        when 'reached_pickup' then p_trip.reached_pickup_at + make_interval(mins => (p_loading_hours * 60)::int)
        when 'loaded' then coalesce(p_trip.last_event_at, p_trip.loaded_at) + make_interval(mins => (p_interval_hours * 60)::int)
        when 'in_transit' then least(
          coalesce(p_trip.last_event_at, p_trip.loaded_at, now()) + make_interval(mins => (p_interval_hours * 60)::int),
          coalesce(greatest(p_trip.eta - interval '2 hours', p_trip.last_event_at + interval '30 minutes'), 'infinity'))
        when 'reached_drop' then p_trip.reached_drop_at + make_interval(mins => (p_loading_hours * 60)::int)
        when 'unloaded' then p_trip.unloaded_at + interval '12 hours'
      end as due_at,
      case p_status
        when 'assigned' then 'before_pickup'
        when 'reached_pickup' then 'loading_end'
        when 'loaded' then 'transit'
        when 'in_transit' then case when p_trip.eta is not null and p_trip.eta - interval '2 hours' <
          coalesce(p_trip.last_event_at, p_trip.loaded_at, now()) + make_interval(mins => (p_interval_hours * 60)::int)
          then 'before_eta' else 'transit' end
        when 'reached_drop' then 'unloading_end'
        when 'unloaded' then 'pod_chase'
      end as rule
  ) x where x.due_at is not null
$$;

create or replace function app.run_trip_sweep()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_created integer := 0;
  v_escalated integer := 0;
  v_detention integer := 0;
  v_delays integer := 0;
  v_notices integer := 0;
  v_row record;
  v_risk text;
  v_free jsonb;
  v_min integer;
  v_lead record;
  v_last_done timestamptz;
begin
  -- Next check-call for every active trip that has none open.
  perform set_config('app.reason', 'Check-call scheduled', true);
  for v_row in
    select tr.*, b.status as b_status, b.pickup_window_start as b_pickup, b.ref as b_ref
    from public.trips tr join public.bookings b on b.id = tr.booking_id
    where b.status in ('assigned', 'reached_pickup', 'loaded', 'in_transit', 'reached_drop', 'unloaded')
      and not exists (select 1 from public.check_calls cc where cc.trip_id = tr.id and cc.done_at is null)
  loop
    -- A due time already answered moves on by the check-call interval.
    v_last_done := (select max(cc.done_at) from public.check_calls cc where cc.trip_id = v_row.id);
    insert into public.check_calls (client_account_id, trip_id, due_at, rule, assigned_to)
    select v_row.client_account_id, v_row.id,
      case when v_last_done is not null and n.due_at <= v_last_done
        then v_last_done + make_interval(mins => (app.setting_num(v_row.client_account_id, 'check_call_interval_hours', 4) * 60)::int)
        else n.due_at end,
      n.rule, v_row.owner_id
    from app.next_check_call(v_row.b_status,
      (select t from public.trips t where t.id = v_row.id), v_row.b_pickup,
      app.setting_num(v_row.client_account_id, 'check_call_interval_hours', 4),
      app.setting_num(v_row.client_account_id, 'loading_hours', 3)) n
    on conflict do nothing;
    if found then v_created := v_created + 1; end if;
  end loop;

  -- Overdue: tell the owner (or the team leads) once per check-call.
  for v_row in
    select cc.id, cc.client_account_id, cc.due_at, tr.owner_id, b.id as booking_id, b.ref
    from public.check_calls cc join public.trips tr on tr.id = cc.trip_id join public.bookings b on b.id = tr.booking_id
    where cc.done_at is null and cc.escalated_at is null
      and cc.due_at + make_interval(mins => app.setting_num(cc.client_account_id, 'overdue_grace_minutes', 30)::int) < now()
  loop
    for v_lead in
      select s.id from public.staff s where s.id = v_row.owner_id and s.active
      union
      select s.id from public.staff s where s.client_account_id = v_row.client_account_id and s.active
        and app.role_has_permission(s.role_id, 'trips.approve') and v_row.owner_id is null
    loop
      insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
      values (v_row.client_account_id, v_lead.id, 'sla_breach', 'Check-call overdue: ' || v_row.ref,
        'Due ' || to_char(v_row.due_at at time zone 'Asia/Kolkata', 'DD Mon HH12:MI am'),
        '/trips?booking=' || v_row.booking_id);
    end loop;
    perform set_config('app.reason', 'Check-call overdue', true);
    update public.check_calls set escalated_at = now() where id = v_row.id;
    v_escalated := v_escalated + 1;
  end loop;

  -- Detention: record the moment free time runs out at a stop.
  for v_row in
    select tr.*, b.status as b_status from public.trips tr join public.bookings b on b.id = tr.booking_id
    where b.status in ('reached_pickup', 'reached_drop')
  loop
    v_free := app.setting_json(v_row.client_account_id, 'detention_free_hours', '{"pickup": 3, "drop": 3}');
    if v_row.b_status = 'reached_pickup' then
      v_min := app.detention_minutes(v_row.reached_pickup_at, null, (v_free ->> 'pickup')::numeric);
    else
      v_min := app.detention_minutes(v_row.reached_drop_at, null, (v_free ->> 'drop')::numeric);
    end if;
    if v_min > 0 and not exists (select 1 from public.trip_events e where e.trip_id = v_row.id and e.kind = 'detention'
         and e.payload ->> 'at' = case when v_row.b_status = 'reached_pickup' then 'pickup' else 'drop' end) then
      perform set_config('app.reason', 'Detention started', true);
      insert into public.trip_events (client_account_id, trip_id, kind, source, payload)
      values (v_row.client_account_id, v_row.id, 'detention', 'agent',
        jsonb_build_object('at', case when v_row.b_status = 'reached_pickup' then 'pickup' else 'drop' end,
          'free_hours', case when v_row.b_status = 'reached_pickup' then v_free -> 'pickup' else v_free -> 'drop' end,
          'started_at', now() - make_interval(mins => v_min)));
      v_detention := v_detention + 1;
    end if;
  end loop;

  -- Delay risk; a high risk opens a delay exception (once).
  for v_row in
    select tr.*, b.status as b_status, b.pickup_window_start as b_pickup, b.id as b_id
    from public.trips tr join public.bookings b on b.id = tr.booking_id
    where b.status in ('assigned', 'reached_pickup', 'loaded', 'in_transit')
  loop
    v_risk := case
      when v_row.b_status = 'assigned' and now() > v_row.b_pickup + interval '2 hours' then 'high'
      when v_row.b_status = 'assigned' and now() > v_row.b_pickup then 'medium'
      when v_row.b_status = 'assigned' and now() > v_row.b_pickup - interval '30 minutes' then 'low'
      when v_row.b_status in ('loaded', 'in_transit') and v_row.eta is not null and now() > v_row.eta + interval '1 hour' then 'high'
      when v_row.b_status in ('loaded', 'in_transit') and v_row.eta is not null and now() > v_row.eta then 'medium'
      when exists (select 1 from public.check_calls cc where cc.trip_id = v_row.id and cc.done_at is null
        and cc.escalated_at is not null) then 'low'
      else 'none' end;
    if v_risk is distinct from v_row.delay_risk then
      perform set_config('app.reason', 'Delay risk ' || v_risk, true);
      update public.trips set delay_risk = v_risk where id = v_row.id;
    end if;
    if v_risk = 'high' and not exists (select 1 from public.trip_exceptions x where x.trip_id = v_row.id
         and x.exception_type = 'delay' and x.status = 'open') then
      perform set_config('app.reason', 'Delay exception (automatic)', true);
      perform app.raise_exception(v_row.b_id, 'delay', 'high',
        case when v_row.b_status = 'assigned' then 'Truck has not reached pickup 2 hours after the pickup time'
          else 'ETA passed by more than an hour' end, null, true);
      v_delays := v_delays + 1;
    end if;
  end loop;

  -- Daily in-transit update to the shipper.
  for v_row in
    select tr.*, b.id as b_id, b.ref as b_ref from public.trips tr join public.bookings b on b.id = tr.booking_id
    where b.status in ('loaded', 'in_transit')
      and tr.last_transit_notice_on is distinct from (now() at time zone 'Asia/Kolkata')::date
      and extract(hour from now() at time zone 'Asia/Kolkata') >=
        app.setting_num(tr.client_account_id, 'shipper_transit_update_hour', 10)
  loop
    perform app.queue_shipper_message(v_row.b_id, 'trip_in_transit_daily',
      v_row.b_ref || ': on the way' || coalesce(', near ' || v_row.last_location_text, '') ||
        coalesce(', ETA ' || to_char(v_row.eta at time zone 'Asia/Kolkata', 'DD Mon HH12:MI am'), ''), null);
    perform set_config('app.reason', 'Daily in-transit update queued', true);
    update public.trips set last_transit_notice_on = (now() at time zone 'Asia/Kolkata')::date where id = v_row.id;
    v_notices := v_notices + 1;
  end loop;

  return jsonb_build_object('check_calls', v_created, 'escalated', v_escalated, 'detention', v_detention,
    'delays', v_delays, 'notices', v_notices);
end;
$$;
revoke all on function app.run_trip_sweep() from public, anon, authenticated;

select cron.schedule('ops-trip-sweep', '*/5 * * * *', 'select app.run_trip_sweep()');

-- ---------------------------------------------------------------------------
-- 10. WhatsApp templates (drafts, approved by the client before Meta).
-- ---------------------------------------------------------------------------
insert into public.message_templates (client_account_id, key, channel, language, body, variables, status)
select a.id, t.key, 'whatsapp', t.lang, t.body, t.vars, 'draft'
from public.client_accounts a
cross join (values
  ('trip_reached_pickup', 'en', 'TruckBuck {{ref}}: truck {{vehicle}} has reached the pickup point.', array['ref', 'vehicle']),
  ('trip_reached_pickup', 'hi', 'TruckBuck {{ref}}: ट्रक {{vehicle}} पिकअप पर पहुंच गया है।', array['ref', 'vehicle']),
  ('trip_reached_pickup', 'ta', 'TruckBuck {{ref}}: லாரி {{vehicle}} பிக்அப் இடத்தை அடைந்தது.', array['ref', 'vehicle']),
  ('trip_loaded', 'en', 'TruckBuck {{ref}}: your goods are loaded on {{vehicle}}. ETA {{eta}}.', array['ref', 'vehicle', 'eta']),
  ('trip_loaded', 'hi', 'TruckBuck {{ref}}: आपका माल {{vehicle}} में लोड हो गया है। ETA {{eta}}।', array['ref', 'vehicle', 'eta']),
  ('trip_loaded', 'ta', 'TruckBuck {{ref}}: உங்கள் சரக்கு {{vehicle}} இல் ஏற்றப்பட்டது. வருகை {{eta}}.', array['ref', 'vehicle', 'eta']),
  ('trip_in_transit_daily', 'en', 'TruckBuck {{ref}}: on the way, near {{location}}. ETA {{eta}}.', array['ref', 'location', 'eta']),
  ('trip_in_transit_daily', 'hi', 'TruckBuck {{ref}}: रास्ते में, {{location}} के पास। ETA {{eta}}।', array['ref', 'location', 'eta']),
  ('trip_in_transit_daily', 'ta', 'TruckBuck {{ref}}: வழியில், {{location}} அருகில். வருகை {{eta}}.', array['ref', 'location', 'eta']),
  ('trip_reached_drop', 'en', 'TruckBuck {{ref}}: truck {{vehicle}} has reached the drop point.', array['ref', 'vehicle']),
  ('trip_reached_drop', 'hi', 'TruckBuck {{ref}}: ट्रक {{vehicle}} डिलीवरी पॉइंट पर पहुंच गया है।', array['ref', 'vehicle']),
  ('trip_reached_drop', 'ta', 'TruckBuck {{ref}}: லாரி {{vehicle}} இறக்கும் இடத்தை அடைந்தது.', array['ref', 'vehicle']),
  ('trip_delivered_pod', 'en', 'TruckBuck {{ref}} is delivered. Received by {{received_by}}. The POD is attached.', array['ref', 'received_by']),
  ('trip_delivered_pod', 'hi', 'TruckBuck {{ref}} डिलीवर हो गया। प्राप्तकर्ता {{received_by}}। POD संलग्न है।', array['ref', 'received_by']),
  ('trip_delivered_pod', 'ta', 'TruckBuck {{ref}} டெலிவரி ஆனது. பெற்றவர் {{received_by}}. POD இணைக்கப்பட்டுள்ளது.', array['ref', 'received_by']),
  ('delay_notice', 'en', 'TruckBuck {{ref}}: there is a delay ({{reason}}). New ETA {{eta}}. We are on it.', array['ref', 'reason', 'eta']),
  ('delay_notice', 'hi', 'TruckBuck {{ref}}: देरी है ({{reason}})। नया ETA {{eta}}। हम देख रहे हैं।', array['ref', 'reason', 'eta']),
  ('delay_notice', 'ta', 'TruckBuck {{ref}}: தாமதம் ({{reason}}). புதிய வருகை {{eta}}. நாங்கள் கவனிக்கிறோம்.', array['ref', 'reason', 'eta']),
  ('trip_tracking_link', 'en', 'Track TruckBuck {{ref}} here: {{url}}', array['ref', 'url']),
  ('trip_tracking_link', 'hi', 'TruckBuck {{ref}} यहां ट्रैक करें: {{url}}', array['ref', 'url']),
  ('trip_tracking_link', 'ta', 'TruckBuck {{ref}} ஐ இங்கே பின்தொடரவும்: {{url}}', array['ref', 'url']),
  ('driver_quick_replies', 'en', 'TruckBuck {{ref}}: reply 1 Reached pickup, 2 Loaded, 3 On the way, 4 Reached, 5 Unloaded, or share your location.', array['ref']),
  ('driver_quick_replies', 'hi', 'TruckBuck {{ref}}: जवाब दें 1 पिकअप पहुंचे, 2 लोड हुआ, 3 रास्ते में, 4 पहुंचे, 5 माल उतरा, या लोकेशन भेजें।', array['ref']),
  ('driver_quick_replies', 'ta', 'TruckBuck {{ref}}: பதில் 1 பிக்அப் வந்தேன், 2 ஏற்றியாச்சு, 3 வழியில், 4 வந்தேன், 5 இறக்கியாச்சு, அல்லது இருப்பிடம் அனுப்பவும்.', array['ref'])
) as t (key, lang, body, vars)
on conflict (client_account_id, key, channel, language) do nothing;
