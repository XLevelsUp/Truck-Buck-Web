-- FR8 parity phase 7: create e-way bills through a GST provider.
--
-- 1. eway_requests: every create, vehicle change and cancellation asked for,
--    with what was sent and how it ended. One open request per booking.
-- 2. bookings.eway_bill_provider: who made the bill (null: typed in by hand).
--    A bill from the mock provider is marked as a sample everywhere, also on
--    the LR, because it is not valid on the road.
-- 3. ops_eway_draft (what is known, what is allowed), ops_begin_eway (checks
--    and opens a request, trips.edit) and svc_finish_eway (service role: the
--    eway-bill Edge Function reports the provider's answer).
-- 4. An hourly job tells the agent when a bill on the road is about to expire.
select set_config('app.reason', 'FR8 parity phase 7 e-way bill (migration)', true);

alter table public.bookings
  add column eway_bill_provider text,
  add column eway_warned_for date;
grant select (eway_bill_provider) on public.bookings to authenticated;

create table public.eway_requests (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  booking_id          uuid not null,
  action              text not null check (action in ('create', 'vehicle', 'cancel')),
  status              text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  details             jsonb not null default '{}'::jsonb,
  provider            text,
  eway_number         text,
  valid_until         date,
  error               text,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id)
);
create index eway_requests_booking_idx on public.eway_requests (booking_id, created_at desc);
create unique index eway_requests_one_open_idx on public.eway_requests (booking_id) where status = 'pending';
select app.setup_ops_table('public.eway_requests', 'trips');
revoke insert, update on public.eway_requests from authenticated;

/** What the e-way bill form starts from, and what may be done now. */
create or replace function public.ops_eway_draft(p_booking uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.bookings;
  v_vehicle text;
  v_made public.eway_requests;
  v_last public.eway_requests;
begin
  select * into v from public.bookings where id = p_booking;
  if not found or not app.has_permission(v.client_account_id, 'trips.view') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  select vehicle_number into v_vehicle from public.trucks where id = v.truck_id;
  select * into v_made from public.eway_requests r
  where r.booking_id = v.id and r.action = 'create' and r.status = 'done' and r.eway_number = v.eway_bill_number
  order by r.created_at desc limit 1;
  select * into v_last from public.eway_requests r where r.booking_id = v.id order by r.created_at desc limit 1;
  return jsonb_build_object(
    'sample', coalesce(v.eway_bill_provider = 'mock', false),
    'can_create', v.eway_bill_number is null and v.truck_id is not null
      and v.status in ('assigned', 'reached_pickup', 'loaded', 'in_transit'),
    'can_cancel', v_made.id is not null and v.status in ('assigned', 'reached_pickup', 'loaded')
      and v_made.updated_at > now() - interval '24 hours',
    'can_change_vehicle', v_made.id is not null and v_vehicle is not null
      and v.status in ('assigned', 'reached_pickup', 'loaded', 'in_transit')
      and v_vehicle is distinct from (select r.details ->> 'vehicle_number' from public.eway_requests r
        where r.booking_id = v.id and r.action in ('create', 'vehicle') and r.status = 'done'
        order by r.created_at desc limit 1),
    'last_error', case when v_last.status = 'failed' then v_last.error end,
    'draft', (select jsonb_build_object(
        'from_gstin', s.gstin, 'goods', v.material, 'vehicle_number', v_vehicle,
        'from_place', pk.city, 'to_place', dr.city,
        'from_pincode', substring(pk.address from '\m[1-9][0-9]{5}\M'),
        'to_pincode', substring(dr.address from '\m[1-9][0-9]{5}\M'))
      from public.shippers s
      left join public.booking_stops pk on pk.booking_id = v.id and pk.kind = 'pickup'
      left join public.booking_stops dr on dr.booking_id = v.id and dr.kind = 'drop'
      where s.id = v.shipper_id limit 1));
end;
$$;
revoke all on function public.ops_eway_draft(uuid) from public, anon;
grant execute on function public.ops_eway_draft(uuid) to authenticated;

/**
 * Checks and opens a request; the Edge Function then asks the provider. For
 * create p needs: doc_number, doc_date, from_gstin and to_gstin (or URP for an
 * unregistered party, not both), from_pincode, to_pincode, goods, hsn,
 * value_paise, distance_km. For cancel: reason.
 */
create or replace function public.ops_begin_eway(p_booking uuid, p_action text, p jsonb default '{}')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings;
  v_can jsonb;
  v_d jsonb;
  v_id uuid;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into v from public.bookings where id = p_booking for update;
  if not found or not app.has_permission(v.client_account_id, 'trips.edit') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  perform set_config('app.reason', 'E-way bill request', true);
  -- An answer that never came: free the booking, but say it may exist.
  update public.eway_requests set status = 'failed',
    error = 'No answer from the provider. Check the GST portal before trying again.'
  where booking_id = v.id and status = 'pending' and created_at < now() - interval '3 minutes';
  if exists (select 1 from public.eway_requests where booking_id = v.id and status = 'pending') then
    raise exception 'An e-way bill request is already running' using errcode = '23514', hint = 'pending';
  end if;
  v_can := public.ops_eway_draft(p_booking);

  if p_action = 'create' then
    if not (v_can ->> 'can_create')::boolean then
      raise exception 'An e-way bill can be created once a truck is assigned and none exists yet'
        using errcode = '23514', hint = 'invalid_state';
    end if;
    v_d := jsonb_build_object(
      'doc_number', upper(btrim(coalesce(p ->> 'doc_number', ''))), 'doc_date', p ->> 'doc_date',
      'from_gstin', upper(btrim(coalesce(p ->> 'from_gstin', ''))), 'to_gstin', upper(btrim(coalesce(p ->> 'to_gstin', ''))),
      'from_pincode', btrim(coalesce(p ->> 'from_pincode', '')), 'to_pincode', btrim(coalesce(p ->> 'to_pincode', '')),
      'goods', left(btrim(coalesce(p ->> 'goods', '')), 100), 'hsn', btrim(coalesce(p ->> 'hsn', '')),
      'value_paise', p ->> 'value_paise', 'distance_km', p ->> 'distance_km',
      'vehicle_number', v_can -> 'draft' ->> 'vehicle_number',
      'from_place', v_can -> 'draft' ->> 'from_place', 'to_place', v_can -> 'draft' ->> 'to_place');
    if v_d ->> 'doc_number' !~ '^[A-Z0-9/-]{1,16}$' then
      raise exception 'Enter the invoice or challan number (up to 16 letters, digits, / or -)' using errcode = '22023', hint = 'doc_number';
    elsif coalesce(v_d ->> 'doc_date', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or (v_d ->> 'doc_date')::date > v_today then
      raise exception 'Enter the invoice date, not in the future' using errcode = '22023', hint = 'doc_date';
    elsif not (v_d ->> 'from_gstin' = 'URP' or app.is_valid_gstin(v_d ->> 'from_gstin'))
        or not (v_d ->> 'to_gstin' = 'URP' or app.is_valid_gstin(v_d ->> 'to_gstin')) then
      raise exception 'Enter a valid GSTIN, or URP for an unregistered party' using errcode = '22023', hint = 'gstin';
    elsif v_d ->> 'from_gstin' = 'URP' and v_d ->> 'to_gstin' = 'URP' then
      raise exception 'One side must have a GSTIN' using errcode = '22023', hint = 'gstin';
    elsif v_d ->> 'from_pincode' !~ '^[1-9][0-9]{5}$' or v_d ->> 'to_pincode' !~ '^[1-9][0-9]{5}$' then
      raise exception 'Enter both 6-digit pincodes' using errcode = '22023', hint = 'pincode';
    elsif char_length(v_d ->> 'goods') < 3 then
      raise exception 'Describe the goods' using errcode = '22023', hint = 'goods';
    elsif v_d ->> 'hsn' !~ '^([0-9]{4}|[0-9]{6}|[0-9]{8})$' then
      raise exception 'The HSN code has 4, 6 or 8 digits' using errcode = '22023', hint = 'hsn';
    elsif coalesce(v_d ->> 'value_paise', '') !~ '^[1-9][0-9]{0,14}$' then
      raise exception 'Enter the value of the goods' using errcode = '22023', hint = 'value';
    elsif coalesce(v_d ->> 'distance_km', '') !~ '^[0-9]{1,4}$' or (v_d ->> 'distance_km')::int not between 1 and 4000 then
      raise exception 'Enter the distance in km (1 to 4000)' using errcode = '22023', hint = 'distance';
    end if;
  elsif p_action = 'vehicle' then
    if not (v_can ->> 'can_change_vehicle')::boolean then
      raise exception 'The e-way bill already has this truck, or cannot be changed now' using errcode = '23514', hint = 'invalid_state';
    end if;
    v_d := jsonb_build_object('vehicle_number', v_can -> 'draft' ->> 'vehicle_number');
  elsif p_action = 'cancel' then
    if not (v_can ->> 'can_cancel')::boolean then
      raise exception 'Only a bill created here can be cancelled, within 24 hours and before the trip starts'
        using errcode = '23514', hint = 'invalid_state';
    end if;
    if char_length(btrim(coalesce(p ->> 'reason', ''))) < 5 then
      raise exception 'Give a reason for cancelling' using errcode = '22023', hint = 'reason';
    end if;
    v_d := jsonb_build_object('reason', left(btrim(p ->> 'reason'), 200));
  else
    raise exception 'Unknown action' using errcode = '22023';
  end if;

  insert into public.eway_requests (client_account_id, booking_id, action, details, eway_number, created_by)
  values (v.client_account_id, v.id, p_action, v_d, v.eway_bill_number, auth.uid())
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'details', v_d, 'eway_number', v.eway_bill_number,
    'made_by', v.eway_bill_provider);
end;
$$;
revoke all on function public.ops_begin_eway(uuid, text, jsonb) from public, anon;
grant execute on function public.ops_begin_eway(uuid, text, jsonb) to authenticated;

/** The provider's answer. A late or repeated answer to a closed request changes nothing. */
create or replace function public.svc_finish_eway(p_id uuid, p_provider text, p_error text default null,
  p_number text default null, p_valid_until date default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.eway_requests;
  v_shown text;
begin
  select * into r from public.eway_requests where id = p_id and status = 'pending' for update;
  if not found then
    return false;
  end if;
  perform set_config('app.reason', 'E-way bill ' || r.action, true);
  if p_error is not null then
    update public.eway_requests set status = 'failed', provider = p_provider, error = left(p_error, 300) where id = p_id;
    return true;
  end if;
  if r.action = 'create' and (coalesce(p_number, '') !~ '^[0-9]{12}$' or p_valid_until is null) then
    raise exception 'The provider sent no valid e-way bill' using errcode = '22023';
  end if;
  update public.eway_requests set status = 'done', provider = p_provider,
    eway_number = coalesce(p_number, eway_number), valid_until = p_valid_until
  where id = p_id;
  if r.action = 'create' then
    v_shown := p_number || case when p_provider = 'mock' then ' (SAMPLE, NOT VALID)' else '' end;
    update public.bookings set eway_bill_number = p_number, eway_bill_valid_until = p_valid_until,
      eway_bill_path = null, eway_bill_at = now(), eway_bill_provider = p_provider
    where id = r.booking_id;
  elsif r.action = 'cancel' then
    update public.bookings set eway_bill_number = null, eway_bill_valid_until = null, eway_bill_path = null,
      eway_bill_at = now(), eway_bill_provider = null
    where id = r.booking_id;
  elsif p_valid_until is not null then
    update public.bookings set eway_bill_valid_until = p_valid_until where id = r.booking_id;
  end if;
  if r.action <> 'vehicle' then
    update public.lorry_receipts set details = jsonb_set(details, '{eway_bill_number}', coalesce(to_jsonb(v_shown), 'null'))
    where booking_id = r.booking_id;
  end if;
  return true;
end;
$$;
revoke all on function public.svc_finish_eway(uuid, text, text, text, date) from public, anon, authenticated;
grant execute on function public.svc_finish_eway(uuid, text, text, text, date) to service_role;

/** An LR issued after a sample bill was made carries the same warning. */
create or replace function app.mark_sample_eway()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.bookings b where b.id = new.booking_id and b.eway_bill_provider = 'mock') then
    new.details := jsonb_set(new.details, '{eway_bill_number}',
      to_jsonb((new.details ->> 'eway_bill_number') || ' (SAMPLE, NOT VALID)'));
  end if;
  return new;
end;
$$;
revoke all on function app.mark_sample_eway() from public, anon, authenticated;
create trigger lorry_receipts_sample_eway before insert on public.lorry_receipts
  for each row execute function app.mark_sample_eway();

/** Tells the agent once per date when a bill on the road expires today or tomorrow, or has expired. */
create or replace function app.run_eway_expiry()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_n integer := 0;
  b record;
begin
  perform set_config('app.reason', 'E-way bill expiry', true);
  for b in
    select k.id, k.client_account_id, k.ref, k.eway_bill_valid_until as until, coalesce(tr.owner_id, k.owner_staff_id) as owner
    from public.bookings k join public.trips tr on tr.booking_id = k.id
    where k.status in ('loaded', 'in_transit', 'reached_drop') and k.eway_bill_valid_until <= v_today + 1
      and k.eway_warned_for is distinct from k.eway_bill_valid_until
      and coalesce(tr.owner_id, k.owner_staff_id) is not null
  loop
    insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
    values (b.client_account_id, b.owner, 'system',
      'E-way bill ' || case when b.until < v_today then 'expired' else 'expires soon' end || ': ' || b.ref,
      'Valid until ' || to_char(b.until, 'DD Mon YYYY') || '. Extend it on the GST portal and save the new date.',
      '/trips?booking=' || b.id);
    update public.bookings set eway_warned_for = b.until where id = b.id;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;
revoke all on function app.run_eway_expiry() from public, anon, authenticated;
select cron.schedule('ops-eway-expiry', '15 * * * *', 'select app.run_eway_expiry()');

/** Saves a bill typed in by hand (no permission check; callers check). */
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
    eway_bill_path = coalesce(p_path, eway_bill_path), eway_bill_at = now(),
    -- Editing the date of a bill made here keeps who made it (and its sample mark).
    eway_bill_provider = case when eway_bill_number = v_number then eway_bill_provider end
  where id = p_b.id;
  update public.lorry_receipts set details = jsonb_set(details, '{eway_bill_number}', to_jsonb(v_number
    || case when p_b.eway_bill_provider = 'mock' and p_b.eway_bill_number = v_number then ' (SAMPLE, NOT VALID)' else '' end))
  where booking_id = p_b.id;
end;
$$;

/** The trip page: also says when the e-way bill is only a sample. */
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
      'sample', coalesce(v.eway_bill_provider = 'mock', false),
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
