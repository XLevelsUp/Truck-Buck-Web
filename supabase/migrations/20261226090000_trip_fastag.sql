-- FR8 parity phase 7: FASTag toll crossings in the trip timeline.
--
-- 1. trips.last_location_at: when the shown position was seen. A late ping or
--    crossing is kept in the timeline but never moves the truck backwards
--    (app.ingest_trip_ping used to overwrite the position every time).
-- 2. Source 'fastag' on trip events; each crossing is stored once per trip.
-- 3. Setting `fastag` per account, off by default.
-- 4. svc_claim_fastag / svc_record_crossings for the fastag-poll Edge Function,
--    and a cron kick that does nothing until the Vault secret
--    `fastag_poll_url` is set and an account has it switched on.
-- 5. portal_trip lists the crossings of the customer's own trip.
--
-- Only loaded and in-transit trips are asked about, and only crossings since
-- loading are kept: where a truck was before or after is not ours to see.
select set_config('app.reason', 'FR8 parity phase 7 FASTag (migration)', true);

alter table public.trip_events drop constraint trip_events_source_check;
alter table public.trip_events add constraint trip_events_source_check
  check (source in ('call', 'whatsapp', 'driver_app', 'gps', 'agent', 'fastag'));
alter table public.trips drop constraint trips_last_source_check;
alter table public.trips add constraint trips_last_source_check
  check (last_source is null or last_source in ('call', 'whatsapp', 'driver_app', 'gps', 'agent', 'fastag'));

alter table public.trips
  add column last_location_at timestamptz,
  add column fastag_checked_at timestamptz;
grant select (last_location_at, fastag_checked_at) on public.trips to authenticated;
update public.trips set last_location_at = last_event_at
where last_location_text is not null or last_lat is not null;

create unique index trip_events_crossing_idx on public.trip_events (trip_id, (payload ->> 'crossing_id'))
  where source = 'fastag';

/** Any other writer of the position (check-call, WhatsApp) stamps it as seen now. */
create or replace function app.stamp_trip_location()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.last_location_at is not distinct from old.last_location_at then
    new.last_location_at := now();
  end if;
  return new;
end;
$$;
revoke all on function app.stamp_trip_location() from public, anon, authenticated;
create trigger trips_stamp_location before update on public.trips for each row
  when (new.last_location_text is distinct from old.last_location_text
    or new.last_lat is distinct from old.last_lat or new.last_lng is distinct from old.last_lng)
  execute function app.stamp_trip_location();

insert into public.settings (client_account_id, key, value, description)
select a.id, 'fastag', '{"enabled": false, "poll_minutes": 30}',
  'FASTag toll crossings on loaded trips. Keep off until a provider is agreed and owners have consented.'
from public.client_accounts a
on conflict (client_account_id, key) do nothing;

/** A GPS or driver-app location ping (adapter interface). An older ping never replaces a newer position. */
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
  if p_at is null or p_at > now() + interval '5 minutes' then
    raise exception 'A ping cannot come from the future' using errcode = '22023';
  end if;
  perform set_config('app.reason', 'Location ping', true);
  insert into public.trip_events (client_account_id, trip_id, kind, lat, lng, source, occurred_at)
  select tr.client_account_id, tr.id, 'location', p_lat, p_lng, p_source, p_at
  from public.trips tr where tr.id = p_trip and tr.ended_at is null;
  update public.trips set last_lat = p_lat, last_lng = p_lng, last_location_at = p_at,
    last_event_at = greatest(coalesce(last_event_at, p_at), p_at), last_source = p_source
  where id = p_trip and ended_at is null and p_at > coalesce(last_location_at, '-infinity');
end;
$$;

/** Trips due for a FASTag check; claiming marks them checked, so two runs never ask twice. */
create or replace function public.svc_claim_fastag(p_limit integer default 25)
returns table (trip_id uuid, vehicle_number text, since timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('app.reason', 'FASTag check', true);
  return query
  with due as (
    select tr.id from public.trips tr
    join public.bookings b on b.id = tr.booking_id and b.status in ('loaded', 'in_transit')
    join public.settings s on s.client_account_id = tr.client_account_id and s.key = 'fastag'
      and s.value -> 'enabled' = 'true'::jsonb
    where tr.ended_at is null and tr.loaded_at is not null
      and coalesce(tr.fastag_checked_at, '-infinity')
        < now() - make_interval(mins => greatest(coalesce((s.value ->> 'poll_minutes')::int, 30), 5))
    order by tr.fastag_checked_at nulls first
    limit least(greatest(coalesce(p_limit, 25), 1), 100)
    for update of tr skip locked)
  update public.trips tr set fastag_checked_at = now()
  from due, public.trucks k
  where tr.id = due.id and k.id = tr.truck_id
  returning tr.id, k.vehicle_number, tr.loaded_at;
end;
$$;
revoke all on function public.svc_claim_fastag(integer) from public, anon, authenticated;
grant execute on function public.svc_claim_fastag(integer) to service_role;

/**
 * Stores toll crossings of a loaded trip: [{id, plaza, at, lat, lng}]. A repeat
 * is ignored, anything before loading or in the future is dropped, and the
 * position moves only if a crossing is newer than what is shown. Returns how
 * many were new.
 */
create or replace function public.svc_record_crossings(p_trip uuid, p_crossings jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tr public.trips;
  v_c record;
  v_new integer;
begin
  select tr.* into v_tr from public.trips tr join public.bookings b on b.id = tr.booking_id
  where tr.id = p_trip and tr.ended_at is null and tr.loaded_at is not null
    and b.status in ('loaded', 'in_transit')
  for update of tr;
  if not found or jsonb_typeof(p_crossings) is distinct from 'array' then
    return 0;
  end if;
  perform set_config('app.reason', 'FASTag crossing', true);
  insert into public.trip_events (client_account_id, trip_id, kind, location_text, lat, lng, source, payload, occurred_at)
  select v_tr.client_account_id, v_tr.id, 'location', left(btrim(x.plaza), 120), x.lat, x.lng, 'fastag',
    jsonb_build_object('crossing_id', x.id), x.at
  from jsonb_to_recordset(p_crossings) as x(id text, plaza text, at timestamptz, lat double precision, lng double precision)
  where char_length(x.id) between 1 and 100 and char_length(btrim(x.plaza)) > 1
    and x.at between v_tr.loaded_at and now() + interval '5 minutes'
  on conflict (trip_id, (payload ->> 'crossing_id')) where source = 'fastag' do nothing;
  get diagnostics v_new = row_count;
  select e.location_text, e.lat, e.lng, e.occurred_at into v_c from public.trip_events e
  where e.trip_id = v_tr.id and e.source = 'fastag' order by e.occurred_at desc limit 1;
  if found and v_c.occurred_at > coalesce(v_tr.last_location_at, '-infinity') then
    update public.trips set last_location_text = v_c.location_text, last_lat = v_c.lat, last_lng = v_c.lng,
      last_location_at = v_c.occurred_at, last_source = 'fastag',
      last_event_at = greatest(coalesce(last_event_at, v_c.occurred_at), v_c.occurred_at)
    where id = v_tr.id;
  end if;
  return v_new;
end;
$$;
revoke all on function public.svc_record_crossings(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.svc_record_crossings(uuid, jsonb) to service_role;

/** Cron asks fastag-poll to run; silent until it is configured and switched on. */
create or replace function app.kick_fastag_poll()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  if not exists (select 1 from public.settings where key = 'fastag' and value -> 'enabled' = 'true'::jsonb) then
    return;
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'fastag_poll_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'comms_cron_secret';
  if v_url is null or v_secret is null then
    return;
  end if;
  perform net.http_post(url := v_url, body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    timeout_milliseconds := 55000);
end;
$$;
revoke all on function app.kick_fastag_poll() from public, anon, authenticated;
select cron.schedule('ops-fastag-poll', '*/5 * * * *', 'select app.kick_fastag_poll()');

/** The trip page: phase 4's view plus the toll crossings. */
create or replace function public.portal_trip(p_ref text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.bookings := app.portal_own_booking(p_ref);
  v_tr public.trips;
  v_lr public.lorry_receipts;
  v_pod public.pods;
  v_cancel jsonb;
  v_live boolean;
begin
  select * into v_tr from public.trips where booking_id = v.id;
  select * into v_lr from public.lorry_receipts where booking_id = v.id;
  select * into v_pod from public.pods where booking_id = v.id order by created_at desc limit 1;
  v_cancel := app.cancellation_charge(v);
  v_live := v_tr.id is not null and v.status not in ('cancelled');
  return jsonb_build_object(
    'ref', v.ref,
    'status', case when v.status = 'exception' then coalesce(v.exception_from_state, 'assigned') else v.status end,
    'trip', case when not v_live then null else jsonb_build_object(
      'assigned_at', v_tr.created_at,
      'reached_pickup_at', v_tr.reached_pickup_at,
      'loaded_at', v_tr.loaded_at,
      'reached_drop_at', v_tr.reached_drop_at,
      'unloaded_at', v_tr.unloaded_at,
      'last_location_text', v_tr.last_location_text,
      'last_update_at', v_tr.last_event_at,
      'eta', case when v_tr.unloaded_at is null then v_tr.eta end,
      'delayed', v.status = 'exception' or v_tr.delay_risk in ('medium', 'high'),
      'vehicle_number', (select vehicle_number from public.trucks where id = v_tr.truck_id),
      'driver', (select split_part(name, ' ', 1) from public.drivers where id = v_tr.driver_id),
      'crossings', coalesce((select jsonb_agg(jsonb_build_object('plaza', c.location_text, 'at', c.occurred_at)
          order by c.occurred_at desc)
        from (select e.location_text, e.occurred_at from public.trip_events e
              where e.trip_id = v_tr.id and e.source = 'fastag' order by e.occurred_at desc limit 20) c), '[]'::jsonb),
      'halting', app.halting_charge(v, v_tr)) end,
    'lr', case when v_lr.id is null then null else jsonb_build_object(
      'number', v_lr.lr_number, 'issued_at', v_lr.issued_at, 'signed', v_lr.signed_path is not null) end,
    'pod', case when v_pod.id is null then null else jsonb_build_object(
      'status', v_pod.status, 'received_by', v_pod.received_by, 'received_at', v_pod.received_at,
      'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.file_name, 'mime', f.mime_type)
        order by f.created_at) from public.pod_files f where f.pod_id = v_pod.id), '[]'::jsonb)) end,
    'eway_bill', jsonb_build_object('number', v.eway_bill_number, 'valid_until', v.eway_bill_valid_until,
      'has_file', v.eway_bill_path is not null,
      'can_edit', v.status in ('requested', 'confirmed', 'offered', 'accepted', 'assigned', 'reached_pickup', 'loaded',
        'in_transit', 'reached_drop')),
    'cancel', jsonb_build_object('allowed', (v_cancel ->> 'allowed')::boolean and v.status <> 'cancelled',
      'charge_paise', (v_cancel ->> 'charge_paise')::bigint, 'label', v_cancel ->> 'label',
      'sample', (v_cancel ->> 'sample')::boolean,
      'reasons', app.setting_json(v.client_account_id, 'cancellation_reasons', '[]')),
    'help', coalesce((select jsonb_agg(jsonb_build_object('ref', t.ref, 'topic', t.sub_category, 'status', t.status,
        'created_at', t.created_at, 'reply_due_at', t.reply_due_at, 'due_at', t.due_at,
        'replied', t.first_replied_at is not null) order by t.created_at desc)
      from public.tickets t where t.booking_id = v.id and t.source = 'portal'), '[]'::jsonb));
end;
$$;
