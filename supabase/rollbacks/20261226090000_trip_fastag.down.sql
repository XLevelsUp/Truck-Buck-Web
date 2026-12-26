-- Undoes 20261226090000_trip_fastag. Refuses while FASTag events exist: export or remove them first.
select set_config('app.reason', 'Roll back FASTag', true);
do $$
begin
  if exists (select 1 from public.trip_events where source = 'fastag')
     or exists (select 1 from public.trips where last_source = 'fastag') then
    raise exception 'FASTag crossings exist; remove them before rolling back';
  end if;
end $$;
select cron.unschedule('ops-fastag-poll');
drop function app.kick_fastag_poll();
drop function public.svc_record_crossings(uuid, jsonb);
drop function public.svc_claim_fastag(integer);
drop trigger trips_stamp_location on public.trips;
drop function app.stamp_trip_location();
drop index public.trip_events_crossing_idx;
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
alter table public.trips drop column last_location_at, drop column fastag_checked_at;
alter table public.trip_events drop constraint trip_events_source_check;
alter table public.trip_events add constraint trip_events_source_check
  check (source in ('call', 'whatsapp', 'driver_app', 'gps', 'agent'));
alter table public.trips drop constraint trips_last_source_check;
alter table public.trips add constraint trips_last_source_check
  check (last_source is null or last_source in ('call', 'whatsapp', 'driver_app', 'gps', 'agent'));
delete from public.settings where key = 'fastag';
