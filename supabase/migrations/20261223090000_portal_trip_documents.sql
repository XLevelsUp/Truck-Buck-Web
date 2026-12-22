-- FR8 parity phase 4: the customer follows the trip and collects its papers.
--
-- 1. Settings, marked SAMPLE until the client sends real ones: cancellation
--    slabs by stage, halting per day, and the cancellation reason list.
-- 2. Charges: app.cancellation_charge (portal, console and finance all use
--    the same figure) and app.halting_charge. ops_cancel_booking now fills the
--    charge from the slabs when staff leave it out.
-- 3. Lorry receipts: an LR number is issued when the booking is loaded, with a
--    frozen copy of the parties, route, goods and truck. No prices on an LR.
-- 4. E-way bill: number, valid until and PDF on the booking.
-- 5. Files: private `trip-documents` bucket. Staff upload signed LRs and
--    e-way bills with trips.edit; customers upload through the
--    trip-documents Edge Function (signed upload URL); nobody reads directly.
-- 6. Portal: portal_trip (milestones, location, ETA, papers, cancel quote,
--    help), sharing a tracking link, cancelling with the charge shown first,
--    e-way bill, help tickets, and file paths for the Edge Function.
-- 7. Console: trip papers, LR issue, signed LR and e-way bill, cancel quote.
--
-- Every portal_* function goes through app.portal_member / portal_own_booking:
-- staff are refused, and a customer only reaches their own company's bookings.
-- Nothing here returns transporter cost, margin or the transporter's name.
select set_config('app.reason', 'FR8 parity phase 4 (migration)', true);

-- ---------------------------------------------------------------------------
-- 1. Settings.
-- ---------------------------------------------------------------------------
insert into public.settings (client_account_id, key, value, description)
select a.id, k.key, k.value, k.description
from public.client_accounts a
cross join (values
  ('cancellation_slabs',
   '{"sample": true, "slabs": [
      {"states": ["requested", "confirmed", "offered", "accepted"], "pct": 0, "min_paise": 0, "label": "Before a truck is assigned"},
      {"states": ["assigned"], "pct": 10, "min_paise": 50000, "label": "After the truck is assigned"},
      {"states": ["reached_pickup"], "pct": 25, "min_paise": 150000, "label": "After the truck reaches pickup"}]}'::jsonb,
   'SAMPLE until the client confirms. Cancellation charge by stage: pct of the fare, at least min_paise, never more than the fare. Stages not listed cannot be cancelled online.'),
  ('halting_per_day_paise', '{"sample": true, "default": 150000, "by_truck": {}}'::jsonb,
   'SAMPLE until the client confirms. Halting charge for each started day at a stop after the free hours (detention_free_hours); by_truck overrides per truck type slug.'),
  ('cancellation_reasons',
   '["The load is not ready", "Our plan changed", "We found another truck", "The truck is late", "Booked by mistake", "Other"]'::jsonb,
   'Reasons a customer picks from when cancelling online.')
) k (key, value, description)
on conflict (client_account_id, key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Charges.
-- ---------------------------------------------------------------------------
/**
 * The cancellation charge for a booking in its current state:
 * {allowed, charge_paise, label, sample}. allowed is false when no slab covers
 * the state (loaded and later, or already over): staff then decide the charge.
 */
create or replace function app.cancellation_charge(p_b public.bookings)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cfg jsonb := app.setting_json(p_b.client_account_id, 'cancellation_slabs', '{"slabs": []}');
  v_slab jsonb;
  v_fare bigint := coalesce(p_b.shipper_fare_paise, 0);
  v_charge bigint;
begin
  select s into v_slab from jsonb_array_elements(coalesce(v_cfg -> 'slabs', '[]')) s
  where s -> 'states' ? p_b.status limit 1;
  if v_slab is null then
    return jsonb_build_object('allowed', false, 'charge_paise', null, 'label', null,
      'sample', coalesce((v_cfg ->> 'sample')::boolean, false));
  end if;
  v_charge := least(v_fare, greatest(coalesce((v_slab ->> 'min_paise')::bigint, 0),
    round(v_fare * coalesce((v_slab ->> 'pct')::numeric, 0) / 100)::bigint));
  if coalesce((v_slab ->> 'pct')::numeric, 0) = 0 and coalesce((v_slab ->> 'min_paise')::bigint, 0) = 0 then
    v_charge := 0;
  end if;
  return jsonb_build_object('allowed', true, 'charge_paise', greatest(v_charge, 0), 'label', v_slab ->> 'label',
    'sample', coalesce((v_cfg ->> 'sample')::boolean, false));
end;
$$;
revoke all on function app.cancellation_charge(public.bookings) from public, anon, authenticated;

/** Halting at pickup and drop beyond the free hours so far: {minutes, days, charge_paise, sample}. */
create or replace function app.halting_charge(p_b public.bookings, p_tr public.trips)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_free jsonb := app.setting_json(p_b.client_account_id, 'detention_free_hours', '{"pickup": 3, "drop": 3}');
  v_cfg jsonb := app.setting_json(p_b.client_account_id, 'halting_per_day_paise', '{"default": 0}');
  v_minutes integer := 0;
  v_rate bigint;
  v_days integer;
begin
  if p_tr.id is null then
    return null;
  end if;
  v_minutes := case when p_tr.loaded_at is null
      then app.detention_minutes(p_tr.reached_pickup_at, null, (v_free ->> 'pickup')::numeric)
      else p_tr.detention_pickup_minutes end
    + case when p_tr.unloaded_at is null
      then app.detention_minutes(p_tr.reached_drop_at, null, (v_free ->> 'drop')::numeric)
      else p_tr.detention_drop_minutes end;
  v_rate := coalesce((v_cfg -> 'by_truck' ->> p_b.truck_type_slug)::bigint, (v_cfg ->> 'default')::bigint, 0);
  v_days := ceil(v_minutes / 1440.0)::integer;
  return jsonb_build_object('minutes', v_minutes, 'days', v_days, 'charge_paise', v_days * v_rate,
    'sample', coalesce((v_cfg ->> 'sample')::boolean, false));
end;
$$;
revoke all on function app.halting_charge(public.bookings, public.trips) from public, anon, authenticated;

/** The console's cancel dialog: the slab charge for the booking now. */
create or replace function public.ops_cancellation_quote(p_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.bookings;
begin
  select * into v from public.bookings where id = p_id;
  if not found or not app.has_permission(v.client_account_id, 'bookings.view') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  return app.cancellation_charge(v);
end;
$$;
revoke all on function public.ops_cancellation_quote(uuid) from public, anon;
grant execute on function public.ops_cancellation_quote(uuid) to authenticated;

/**
 * Cancels a booking from the console. p_charge_paise null: the slab charge
 * (0 when no slab covers the state); a number: the charge staff decided.
 */
create or replace function public.ops_cancel_booking(p_id uuid, p_reason text, p_charge_paise bigint default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings;
  v_charge bigint;
begin
  select * into v from public.bookings where id = p_id;
  if v.id is null or not app.has_permission(v.client_account_id, 'bookings.view') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  if coalesce(p_charge_paise, 0) < 0 then
    raise exception 'The charge cannot be negative' using errcode = '23514';
  end if;
  v_charge := coalesce(p_charge_paise, (app.cancellation_charge(v) ->> 'charge_paise')::bigint, 0);
  -- The transition checks the permission (later states need bookings.approve) and the reason.
  perform public.ops_transition_booking(p_id, 'cancelled', p_reason);
  perform set_config('app.reason', btrim(p_reason), true);
  update public.bookings set cancellation_charge_paise = nullif(v_charge, 0) where id = p_id;
end;
$$;
revoke all on function public.ops_cancel_booking(uuid, text, bigint) from public, anon;
grant execute on function public.ops_cancel_booking(uuid, text, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Lorry receipts.
-- ---------------------------------------------------------------------------
create table public.lorry_receipts (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null,
  booking_id         uuid not null unique,
  lr_number          text not null,
  issued_at          timestamptz not null default now(),
  details            jsonb not null,
  signed_path        text,
  signed_at          timestamptz,
  signed_by          uuid,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  unique (client_account_id, lr_number),
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id)
);
select app.setup_ops_table('public.lorry_receipts', 'trips');
revoke insert, update on public.lorry_receipts from authenticated;

-- E-way bill on the booking. Written only through the functions below.
alter table public.bookings
  add column eway_bill_number      text check (eway_bill_number is null or eway_bill_number ~ '^[0-9]{12}$'),
  add column eway_bill_valid_until date,
  add column eway_bill_path        text,
  add column eway_bill_at          timestamptz;
grant select (eway_bill_number, eway_bill_valid_until, eway_bill_path, eway_bill_at) on public.bookings to authenticated;

/** What an LR shows, frozen when it is issued. Parties, route, goods and truck; no prices. */
create or replace function app.lr_details(p_booking uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'booking_ref', b.ref,
    'consignor', jsonb_build_object('name', coalesce(s.legal_name, s.name), 'gstin', s.gstin,
      'contact', pk.contact_name, 'address', pk.address, 'city', pk.city),
    'consignee', jsonb_build_object('contact', dr.contact_name, 'address', dr.address, 'city', dr.city),
    'from_city', pk.city, 'to_city', dr.city,
    'material', b.material, 'weight_tonnes', b.weight_tonnes, 'packages', b.packages,
    'truck_type', t.name, 'vehicle_number', tr.vehicle_number,
    'driver', split_part(dv.name, ' ', 1),
    'pickup_date', (coalesce(trip.loaded_at, b.pickup_window_start) at time zone 'Asia/Kolkata')::date,
    'eway_bill_number', b.eway_bill_number)
  from public.bookings b
  join public.shippers s on s.id = b.shipper_id
  left join public.booking_stops pk on pk.booking_id = b.id and pk.kind = 'pickup'
  left join public.booking_stops dr on dr.booking_id = b.id and dr.kind = 'drop'
  left join public.truck_types t on t.slug = b.truck_type_slug
  left join public.trucks tr on tr.id = b.truck_id
  left join public.drivers dv on dv.id = b.driver_id
  left join public.trips trip on trip.booking_id = b.id
  where b.id = p_booking
$$;
revoke all on function app.lr_details(uuid) from public, anon, authenticated;

/** Issues the booking's LR once (no permission check; callers check). */
create or replace function app.issue_lr(p_booking uuid)
returns public.lorry_receipts
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.lorry_receipts;
  v_account uuid;
begin
  select * into v from public.lorry_receipts where booking_id = p_booking;
  if found then
    return v;
  end if;
  select client_account_id into v_account from public.bookings where id = p_booking;
  insert into public.lorry_receipts (client_account_id, booking_id, lr_number, details, created_by)
  values (v_account, p_booking, app.next_ref(v_account, 'LR'), app.lr_details(p_booking), auth.uid())
  on conflict (booking_id) do nothing
  returning * into v;
  if v.id is null then
    select * into v from public.lorry_receipts where booking_id = p_booking;
  end if;
  return v;
end;
$$;
revoke all on function app.issue_lr(uuid) from public, anon, authenticated;

create or replace function app.issue_lr_on_loaded()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'loaded' and old.status is distinct from 'loaded' then
    perform app.issue_lr(new.id);
  end if;
  return new;
end;
$$;
create trigger bookings_issue_lr after update of status on public.bookings
  for each row execute function app.issue_lr_on_loaded();

-- ---------------------------------------------------------------------------
-- 4. Files.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('trip-documents', 'trip-documents', false, 10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Staff upload into <account>/<booking>/(lr-signed|ewb)/... with trips.edit.
create policy trip_documents_upload on storage.objects for insert to authenticated
  with check (
    bucket_id = 'trip-documents'
    and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
    and (storage.foldername(name))[2] ~ '^[0-9a-f-]{36}$'
    and (storage.foldername(name))[3] in ('lr-signed', 'ewb')
    and app.has_permission(((storage.foldername(name))[1])::uuid, 'trips.edit')
  );

/** True when path is an uploaded trip-documents object in the booking's folder. */
create or replace function app.trip_file_ok(p_b public.bookings, p_folder text, p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select left(coalesce(p_path, ''), char_length(p_b.client_account_id || '/' || p_b.id || '/' || p_folder || '/'))
      = p_b.client_account_id || '/' || p_b.id || '/' || p_folder || '/'
    and exists (select 1 from storage.objects o where o.bucket_id = 'trip-documents' and o.name = p_path)
$$;
revoke all on function app.trip_file_ok(public.bookings, text, text) from public, anon, authenticated;

/** Saves the e-way bill (no permission check; callers check). */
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
revoke all on function app.save_eway_bill(public.bookings, text, date, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Portal.
-- ---------------------------------------------------------------------------
alter table public.tickets drop constraint tickets_source_check;
alter table public.tickets add constraint tickets_source_check
  check (source in ('agent', 'call', 'whatsapp', 'exception', 'portal'));

/**
 * The trip, papers, cancellation and help for one of the company's bookings.
 * The truck, driver and location appear only once a truck is assigned.
 */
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
revoke all on function public.portal_trip(text) from public, anon;
grant execute on function public.portal_trip(text) to authenticated;

/** A 7-day public tracking link for the booking's trip, to share with anyone. */
create or replace function public.portal_share_link(p_ref text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings := app.portal_own_booking(p_ref);
  v_token text;
  v_expires timestamptz;
begin
  if v.status in ('cancelled', 'closed') or not exists (select 1 from public.trips where booking_id = v.id) then
    raise exception 'Tracking starts once a truck is assigned' using errcode = '23514', hint = 'no_trip';
  end if;
  if (select count(*) from public.tracking_links l where l.booking_id = v.id
      and l.created_at > now() - interval '1 day') >= 5 then
    raise exception 'Use a link you already made today' using errcode = '54000', hint = 'too_many_links';
  end if;
  v_token := translate(rtrim(encode(extensions.gen_random_bytes(24), 'base64'), '='), '+/', '-_');
  v_expires := now() + make_interval(days => app.setting_num(v.client_account_id, 'tracking_link_days', 7)::int);
  perform set_config('app.reason', 'Tracking link made by the customer', true);
  insert into public.tracking_links (client_account_id, booking_id, token_hash, expires_at, created_by)
  values (v.client_account_id, v.id, extensions.digest(v_token, 'sha256'), v_expires, auth.uid());
  return jsonb_build_object(
    'url', rtrim(app.setting_json(v.client_account_id, 'public_site_url', '"https://truckbuck.in"') #>> '{}', '/')
      || '/track/' || v_token,
    'expires_at', v_expires);
end;
$$;
revoke all on function public.portal_share_link(text) from public, anon;
grant execute on function public.portal_share_link(text) to authenticated;

/**
 * Cancels the booking. Free while it waits for an agent; later, the slab
 * charge applies and must be passed back as p_expected_charge_paise, so the
 * customer only ever agrees to the figure they were shown.
 */
drop function public.portal_cancel_booking(text, text);
create or replace function public.portal_cancel_booking(p_ref text, p_reason text,
  p_expected_charge_paise bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings := app.portal_own_booking(p_ref, true);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_quote jsonb := app.cancellation_charge(v);
  v_charge bigint := coalesce((v_quote ->> 'charge_paise')::bigint, 0);
  v_text text;
begin
  if v.status = 'cancelled' then
    raise exception 'This booking is already cancelled' using errcode = '23514', hint = 'cannot_cancel';
  end if;
  if not (v_quote ->> 'allowed')::boolean then
    raise exception 'The truck is loaded. Call us to cancel.' using errcode = '23514', hint = 'cannot_cancel';
  end if;
  if char_length(v_reason) not between 3 and 300 then
    raise exception 'Tell us why you are cancelling' using errcode = '22023', hint = 'reason_required';
  end if;
  if v_charge > 0 and p_expected_charge_paise is distinct from v_charge then
    raise exception 'The cancellation charge is now %', v_charge using errcode = '23514', hint = 'charge_changed';
  end if;
  v_text := 'Cancelled by the customer: ' || v_reason;
  perform set_config('app.reason', v_text, true);
  perform set_config('app.booking_transition', 'on', true);
  update public.bookings set status = 'cancelled', status_changed_at = now(), sla_due_at = null,
    status_reason = v_text, cancellation_charge_paise = nullif(v_charge, 0)
  where id = v.id;
  perform set_config('app.booking_transition', 'off', true);
  update public.booking_offers set status = 'withdrawn', decline_reason = 'Booking cancelled'
  where booking_id = v.id and status = 'pending';
  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id,
    summary, disposition)
  values (v.client_account_id, 'note', 'inbound', 'shipper', v.shipper_id, v.id,
    'Cancelled on the customer portal: ' || v_reason
      || case when v_charge > 0 then ' (charge ' || to_char(v_charge / 100.0, 'FM99999990.00') || ')' else '' end,
    'cancelled');
  if v.owner_staff_id is not null then
    insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
    values (v.client_account_id, v.owner_staff_id, 'system', 'Booking ' || v.ref || ' cancelled by the customer',
      v_reason, '/bookings/' || v.id);
  end if;
  return public.portal_booking(v.ref);
end;
$$;
revoke all on function public.portal_cancel_booking(text, text, bigint) from public, anon;
grant execute on function public.portal_cancel_booking(text, text, bigint) to authenticated;

/** Help on a booking: opens a ticket for the booking's agent, with its deadlines. */
create or replace function public.portal_open_help(p_ref text, p_topic text, p_message text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings := app.portal_own_booking(p_ref);
  v_message text := btrim(coalesce(p_message, ''));
  v_owner uuid;
  v_t public.tickets;
begin
  if p_topic not in ('payment', 'delivery', 'pod') then
    raise exception 'Pick payment, delivery or POD' using errcode = '22023', hint = 'topic';
  end if;
  if char_length(v_message) not between 5 and 1000 then
    raise exception 'Tell us what you need in a few words' using errcode = '22023', hint = 'message_required';
  end if;
  if (select count(*) from public.tickets t where t.booking_id = v.id and t.source = 'portal'
      and t.status not in ('resolved', 'closed')) >= 3 then
    raise exception 'You have 3 open requests on this booking. We will answer them first.'
      using errcode = '54000', hint = 'too_many_open';
  end if;
  select s.id into v_owner from public.staff s where s.id = v.owner_staff_id and s.active;
  perform set_config('app.reason', 'Help asked on the customer portal', true);
  v_t := app.open_ticket(v.client_account_id,
    case p_topic when 'payment' then 'payment' when 'delivery' then 'delay' else 'document_issue' end,
    p_topic, 'normal', 'shipper', v.shipper_id, v.id,
    'Customer asks about ' || case p_topic when 'pod' then 'the POD' else p_topic end || ' on ' || v.ref,
    v_message, 'portal', v_owner);
  if v_owner is not null then
    insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
    values (v.client_account_id, v_owner, 'system', 'Customer help on ' || v.ref, left(v_message, 200),
      '/tickets/' || v_t.id);
  else
    perform app.notify_role(v.client_account_id, 'tickets.edit', 'system', 'Customer help on ' || v.ref,
      left(v_message, 200), '/tickets/' || v_t.id);
  end if;
  return jsonb_build_object('ref', v_t.ref, 'topic', p_topic, 'status', v_t.status, 'created_at', v_t.created_at,
    'reply_due_at', v_t.reply_due_at, 'due_at', v_t.due_at, 'replied', false);
end;
$$;
revoke all on function public.portal_open_help(text, text, text) from public, anon;
grant execute on function public.portal_open_help(text, text, text) to authenticated;

/** Saves the e-way bill the customer entered (and uploaded through the Edge Function). */
create or replace function public.portal_save_eway_bill(p_ref text, p_number text, p_valid_until date default null,
  p_path text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings := app.portal_own_booking(p_ref, true);
begin
  if v.status not in ('requested', 'confirmed', 'offered', 'accepted', 'assigned', 'reached_pickup', 'loaded',
      'in_transit', 'reached_drop') then
    raise exception 'The e-way bill can no longer be changed here' using errcode = '23514', hint = 'invalid_state';
  end if;
  perform app.save_eway_bill(v, p_number, p_valid_until, p_path);
  if v.owner_staff_id is not null then
    insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
    values (v.client_account_id, v.owner_staff_id, 'system', 'E-way bill added on ' || v.ref,
      'The customer added e-way bill ' || regexp_replace(p_number, '\s', '', 'g'), '/bookings/' || v.id);
  end if;
  return public.portal_trip(v.ref);
end;
$$;
revoke all on function public.portal_save_eway_bill(text, text, date, text) from public, anon;
grant execute on function public.portal_save_eway_bill(text, text, date, text) to authenticated;

/** Where the customer's e-way bill upload goes (the Edge Function signs the upload). */
create or replace function public.portal_eway_upload_path(p_ref text, p_mime text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings := app.portal_own_booking(p_ref);
begin
  if p_mime not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') then
    raise exception 'Upload a PDF or a photo' using errcode = '22023', hint = 'file_type';
  end if;
  if v.status not in ('requested', 'confirmed', 'offered', 'accepted', 'assigned', 'reached_pickup', 'loaded',
      'in_transit', 'reached_drop') then
    raise exception 'The e-way bill can no longer be changed here' using errcode = '23514', hint = 'invalid_state';
  end if;
  return v.client_account_id || '/' || v.id || '/ewb/' || gen_random_uuid()
    || case p_mime when 'application/pdf' then '.pdf' when 'image/png' then '.png' when 'image/webp' then '.webp'
       else '.jpg' end;
end;
$$;
revoke all on function public.portal_eway_upload_path(text, text) from public, anon;
grant execute on function public.portal_eway_upload_path(text, text) to authenticated;

/**
 * A file of one of the company's bookings, for the Edge Function to sign:
 * lr_signed, eway_bill, or pod_file (p_id = the POD file).
 */
create or replace function public.portal_document_file(p_ref text, p_kind text, p_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.bookings := app.portal_own_booking(p_ref);
  v_path text;
  v_bucket text := 'trip-documents';
  v_name text;
begin
  if p_kind = 'lr_signed' then
    select signed_path, lr_number || '-signed' into v_path, v_name from public.lorry_receipts where booking_id = v.id;
  elsif p_kind = 'eway_bill' then
    v_path := v.eway_bill_path;
    v_name := 'eway-bill-' || coalesce(v.eway_bill_number, v.ref);
  elsif p_kind = 'pod_file' then
    select f.storage_path, coalesce(f.file_name, 'pod'), 'pod-files' into v_path, v_name, v_bucket
    from public.pod_files f where f.id = p_id and f.booking_id = v.id;
  end if;
  if v_path is null then
    raise exception 'File not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  return jsonb_build_object('bucket', v_bucket, 'path', v_path, 'name', v_name);
end;
$$;
revoke all on function public.portal_document_file(text, text, uuid) from public, anon;
grant execute on function public.portal_document_file(text, text, uuid) to authenticated;

/** The LR of one of the company's bookings, for the Edge Function to draw. */
create or replace function public.portal_lr_document(p_ref text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.bookings := app.portal_own_booking(p_ref);
  v_lr public.lorry_receipts;
begin
  select * into v_lr from public.lorry_receipts where booking_id = v.id;
  if v_lr.id is null then
    raise exception 'The LR is issued when the truck is loaded' using errcode = 'P0002', hint = 'no_lr';
  end if;
  return jsonb_build_object('number', v_lr.lr_number, 'issued_at', v_lr.issued_at, 'details', v_lr.details,
    'path', v_lr.client_account_id || '/' || v_lr.booking_id || '/lr/' || v_lr.lr_number || '.pdf');
end;
$$;
revoke all on function public.portal_lr_document(text) from public, anon;
grant execute on function public.portal_lr_document(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Console.
-- ---------------------------------------------------------------------------
/** The trip's papers: LR and e-way bill. */
create or replace function public.ops_trip_papers(p_booking uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.bookings;
  v_lr public.lorry_receipts;
begin
  select * into v from public.bookings where id = p_booking;
  if not found or not app.has_permission(v.client_account_id, 'trips.view') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  select * into v_lr from public.lorry_receipts where booking_id = p_booking;
  return jsonb_build_object(
    'lr', case when v_lr.id is null then null else jsonb_build_object('number', v_lr.lr_number,
      'issued_at', v_lr.issued_at, 'signed', v_lr.signed_path is not null, 'signed_at', v_lr.signed_at) end,
    'can_issue_lr', v_lr.id is null and v.status in ('loaded', 'in_transit', 'reached_drop', 'unloaded',
      'pod_collected', 'pod_verified', 'invoiced', 'paid', 'settled', 'closed'),
    'eway_bill', jsonb_build_object('number', v.eway_bill_number, 'valid_until', v.eway_bill_valid_until,
      'has_file', v.eway_bill_path is not null, 'at', v.eway_bill_at));
end;
$$;
revoke all on function public.ops_trip_papers(uuid) from public, anon;
grant execute on function public.ops_trip_papers(uuid) to authenticated;

/** Issues an LR for a booking loaded before LRs existed. */
create or replace function public.ops_issue_lr(p_booking uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings;
begin
  select * into v from public.bookings where id = p_booking;
  if not found or not app.has_permission(v.client_account_id, 'trips.edit') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  if v.status not in ('loaded', 'in_transit', 'reached_drop', 'unloaded', 'pod_collected', 'pod_verified',
      'invoiced', 'paid', 'settled', 'closed') then
    raise exception 'The LR is issued once the truck is loaded' using errcode = '23514', hint = 'invalid_state';
  end if;
  perform set_config('app.reason', 'LR issued', true);
  return (app.issue_lr(p_booking)).lr_number;
end;
$$;
revoke all on function public.ops_issue_lr(uuid) from public, anon;
grant execute on function public.ops_issue_lr(uuid) to authenticated;

/** Saves the signed LR copy staff uploaded to trip-documents/<account>/<booking>/lr-signed/. */
create or replace function public.ops_save_signed_lr(p_booking uuid, p_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings;
begin
  select * into v from public.bookings where id = p_booking;
  if not found or not app.has_permission(v.client_account_id, 'trips.edit') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  if not exists (select 1 from public.lorry_receipts where booking_id = p_booking) then
    raise exception 'Issue the LR first' using errcode = '23514', hint = 'no_lr';
  end if;
  if not app.trip_file_ok(v, 'lr-signed', p_path) then
    raise exception 'The signed LR was not uploaded for this booking' using errcode = '23514', hint = 'file';
  end if;
  perform set_config('app.reason', 'Signed LR uploaded', true);
  update public.lorry_receipts set signed_path = p_path, signed_at = now(), signed_by = app.my_staff_id(v.client_account_id)
  where booking_id = p_booking;
end;
$$;
revoke all on function public.ops_save_signed_lr(uuid, text) from public, anon;
grant execute on function public.ops_save_signed_lr(uuid, text) to authenticated;

create or replace function public.ops_save_eway_bill(p_booking uuid, p_number text, p_valid_until date default null,
  p_path text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings;
begin
  select * into v from public.bookings where id = p_booking for update;
  if not found or not app.has_permission(v.client_account_id, 'trips.edit') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  perform app.save_eway_bill(v, p_number, p_valid_until, p_path);
end;
$$;
revoke all on function public.ops_save_eway_bill(uuid, text, date, text) from public, anon;
grant execute on function public.ops_save_eway_bill(uuid, text, date, text) to authenticated;

/** LR data for the Edge Function to draw (trips.view). */
create or replace function public.ops_lr_document(p_booking uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_lr public.lorry_receipts;
begin
  select * into v_lr from public.lorry_receipts where booking_id = p_booking;
  if v_lr.id is null or not app.has_permission(v_lr.client_account_id, 'trips.view') then
    raise exception 'No LR for this booking' using errcode = '42501';
  end if;
  return jsonb_build_object('number', v_lr.lr_number, 'issued_at', v_lr.issued_at, 'details', v_lr.details,
    'path', v_lr.client_account_id || '/' || v_lr.booking_id || '/lr/' || v_lr.lr_number || '.pdf');
end;
$$;
revoke all on function public.ops_lr_document(uuid) from public, anon;
grant execute on function public.ops_lr_document(uuid) to authenticated;

/** Opening a signed LR or e-way bill file: permission check and REVEAL audit row. */
create or replace function public.ops_trip_document_file(p_booking uuid, p_kind text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings;
  v_path text;
  v_name text;
begin
  select * into v from public.bookings where id = p_booking;
  if not found or not app.has_permission(v.client_account_id, 'trips.view') then
    raise exception 'Not found or you cannot open this file' using errcode = '42501';
  end if;
  if p_kind = 'lr_signed' then
    select signed_path, lr_number || '-signed' into v_path, v_name from public.lorry_receipts where booking_id = v.id;
  elsif p_kind = 'eway_bill' then
    v_path := v.eway_bill_path;
    v_name := 'eway-bill-' || coalesce(v.eway_bill_number, v.ref);
  end if;
  if v_path is null then
    raise exception 'File not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  perform audit.record(v.client_account_id, 'bookings', v.id::text, 'REVEAL', array[p_kind], null,
    jsonb_build_object('path', v_path), 'Opened trip document');
  return jsonb_build_object('bucket', 'trip-documents', 'path', v_path, 'name', v_name);
end;
$$;
revoke all on function public.ops_trip_document_file(uuid, text) from public, anon;
grant execute on function public.ops_trip_document_file(uuid, text) to authenticated;
