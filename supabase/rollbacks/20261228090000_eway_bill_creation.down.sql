-- Undoes 20261228090000_eway_bill_creation. Refuses while bills made by a provider are on bookings.
select set_config('app.reason', 'Roll back e-way bill creation', true);
do $$
begin
  if exists (select 1 from public.bookings where eway_bill_provider is not null) then
    raise exception 'Bookings have e-way bills made by a provider; clear or export them first';
  end if;
end $$;
select cron.unschedule('ops-eway-expiry');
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

create or replace function app.save_eway_bill(p_b public.bookings, p_number text, p_valid_until date, p_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_number text := regexp_replace(coalesce(p_number, ''), '\s', '', 'g');
begin
  if v_number !~ '^[0-9]{12}$' then
    raise exception 'An e-way bill number has 12 digits' using errcode = '22023', hint = 'eway_number';
  end if;
  if p_valid_until is not null and p_valid_until < (now() at time zone 'Asia/Kolkata')::date - 30 then
    raise exception 'Check the valid-until date' using errcode = '22023', hint = 'eway_valid_until';
  end if;
  if p_path is not null and not app.trip_file_ok(p_b, 'ewb', p_path) then
    raise exception 'The e-way bill file was not uploaded for this booking' using errcode = '23514', hint = 'eway_file';
  end if;
  if p_b.status in ('cancelled', 'closed') then
    raise exception 'This booking is %', p_b.status using errcode = '23514', hint = 'invalid_state';
  end if;
  perform set_config('app.reason', 'E-way bill saved', true);
  update public.bookings set eway_bill_number = v_number, eway_bill_valid_until = p_valid_until,
    eway_bill_path = coalesce(p_path, eway_bill_path), eway_bill_at = now()
  where id = p_b.id;
  update public.lorry_receipts set details = jsonb_set(details, '{eway_bill_number}', to_jsonb(v_number))
  where booking_id = p_b.id;
end;
$$;

drop function app.run_eway_expiry();
drop trigger lorry_receipts_sample_eway on public.lorry_receipts;
drop function app.mark_sample_eway();
drop function public.svc_finish_eway(uuid, text, text, text, date);
drop function public.ops_begin_eway(uuid, text, jsonb);
drop function public.ops_eway_draft(uuid);
drop table public.eway_requests;
alter table public.bookings drop column eway_bill_provider, drop column eway_warned_for;
