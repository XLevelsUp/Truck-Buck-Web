-- FR8 alignment, group 1 (docs/app-team-sync.md, section 7).
--
-- 1. Trucks: FR8's list. New types with SAMPLE rate cards; the types FR8 does
--    not offer are hidden (active = false), never deleted: bookings use them.
-- 2. Cancellation: free until a truck owner accepts, then the kilometres the
--    truck has travelled, both ways, at a rate per truck class, plus halting.
--    Halting: a rate per started day by truck class. All amounts are SAMPLES.
-- 3. Wallet: refunds only (top-up is a setting, off).
-- 4. No customer credit (a setting, off): staff bookings get no credit days,
--    and the balance is due a set number of days after the invoice.
-- 5. One login may be a customer and a truck owner. Someone who books for a
--    company never sees or takes that company's loads as a truck owner: they
--    would see both prices.
-- 6. Truck owners' referral code, saved as typed. No rewards.
select set_config('app.reason', 'FR8 alignment group 1 (migration)', true);

-- ---------------------------------------------------------------------------
-- 1. Trucks.
-- ---------------------------------------------------------------------------
insert into public.truck_types (slug, name, body_type, icon_key, length_ft, payload_tonnes, good_for, sort_order,
  is_sample, class, width_ft, height_ft, pallets, typical_loads) values
  ('truck-22ft', 'Truck 22 ft', 'closed', 'mcv', 22, 9, 'Packaged goods, auto parts', 52, true, 'mcv', 7.5, 7, 11,
    array['Packaged goods', 'Auto parts', 'Textiles']),
  ('truck-24ft', 'Truck 24 ft', 'closed', 'mcv', 24, 10, 'Bulky cartons, white goods', 54, true, 'mcv', 7.5, 7.5, 12,
    array['White goods', 'Bulky cartons', 'Furniture']),
  ('container-32ft-sxl', 'Container 32 ft SXL', 'container', 'container', 32, 7, 'Light, high-volume cargo', 58, true,
    'container', 8, 8, 16, array['E-commerce parcels', 'Light cartons', 'Packaged food']),
  ('open-19ft', 'Open body 19 ft', 'open', 'open', 19, 8, 'Pipes, building material', 64, true, 'hcv', 7, 3.5, 9,
    array['Pipes', 'Building material', 'Farm produce']),
  ('open-10-tyre', 'Open body 10 tyre', 'open', 'open', 22, 16, 'Steel, building material', 70, true, 'hcv', 7.5, 3.5, 12,
    array['Steel', 'Building material', 'Bagged goods']),
  ('open-12-tyre', 'Open body 12 tyre', 'open', 'open', 24, 21, 'Heavy bagged and steel loads', 72, true, 'hcv', 7.5, 3.5, 13,
    array['Steel', 'Cement', 'Bagged goods']),
  ('open-14-tyre', 'Open body 14 tyre', 'open', 'open', 28, 25, 'Heavy industrial loads', 74, true, 'hcv', 8, 3.5, 15,
    array['Steel coils', 'Cement', 'Granite']),
  ('open-16-tyre', 'Open body 16 tyre', 'open', 'open', 31, 30, 'The heaviest open loads', 76, true, 'hcv', 8, 3.5, 16,
    array['Steel coils', 'Granite', 'Bulk bagged goods']),
  ('trailer-40ft', 'Trailer 40 ft', 'trailer', 'trailer', 40, 27, 'Machinery, long and heavy cargo', 80, true, 'trailer', 8, 8, 20,
    array['Machinery', 'Long steel', 'Shipping containers']);

insert into public.rate_cards (truck_type_slug, version, base_fare_paise, min_km, km_slabs, loading_hours, avg_speed_kmph,
  night_surcharge_pct, urgent_surcharge_pct, urgent_within_hours, gst_pct, range_low_pct, range_high_pct, round_to_paise,
  includes, excludes, is_sample)
select slug, 'sample-2026-12', base, min_km, jsonb_build_array(
    jsonb_build_object('up_to_km', 100, 'per_km_paise', a), jsonb_build_object('up_to_km', 500, 'per_km_paise', b),
    jsonb_build_object('up_to_km', null, 'per_km_paise', c)),
  2, speed, 10, 15, 24, 12, 8, 12, 10000,
  array['Truck and driver', 'Fuel', 'Driver allowance'],
  array['Tolls (paid at actuals)', 'Loading and unloading labour', 'Waiting beyond 2 hours'], true
from (values
  ('truck-22ft',         380000,  50,  5400, 4500, 4000, 36),
  ('truck-24ft',         420000,  50,  5800, 4900, 4300, 36),
  ('container-32ft-sxl', 520000, 100,  6600, 5500, 4900, 34),
  ('open-19ft',          360000,  50,  5200, 4400, 3900, 36),
  ('open-10-tyre',       560000, 100,  7400, 6200, 5600, 34),
  ('open-12-tyre',       640000, 100,  8400, 7100, 6400, 32),
  ('open-14-tyre',       720000, 100,  9400, 8000, 7200, 32),
  ('open-16-tyre',       800000, 100, 10400, 8900, 8000, 30),
  ('trailer-40ft',       860000, 100, 11200, 9500, 8600, 30)
) t (slug, base, min_km, a, b, c, speed);

update public.truck_types set active = false
where slug in ('mini-truck', 'pickup-8ft', 'lcv-14ft', 'lcv-17ft', 'open-body-22ft', 'reefer-20ft');

/** Truck types an owner may pick: known, and still offered. Types no longer offered are dropped. */
create or replace function app.clean_truck_types(p text[])
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v text[];
begin
  if exists (select 1 from unnest(coalesce(p, '{}')) x where x not in (select slug from public.truck_types)) then
    raise exception 'Pick the truck types you run' using errcode = '22023', hint = 'invalid_truck_types';
  end if;
  select coalesce(array_agg(distinct t.slug), '{}') into v from public.truck_types t where t.slug = any (p) and t.active;
  if cardinality(v) = 0 then
    raise exception 'Pick the truck types you run' using errcode = '22023', hint = 'invalid_truck_types';
  end if;
  return v;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Cancellation and halting.
-- ---------------------------------------------------------------------------
insert into public.settings (client_account_id, key, value, description)
select a.id, k.key, k.value, k.description
from public.client_accounts a
cross join (values
  ('trip_charges', '{"sample": true, "unknown_km": 25, "classes": [
      {"key": "light", "max_tonnes": 9, "cancel_per_km_paise": 1800, "halting_per_day_paise": [80000, 100000, 120000]},
      {"key": "medium", "max_tonnes": 21, "cancel_per_km_paise": 2200, "halting_per_day_paise": [110000, 130000, 160000]},
      {"key": "heavy", "max_tonnes": null, "cancel_per_km_paise": 2700, "halting_per_day_paise": [140000, 170000, 200000]}]}'::jsonb,
   'SAMPLE until the client confirms. By truck payload: cancellation per km travelled (charged both ways) and halting for day 1, 2, 3 (the last figure repeats). unknown_km is used when the truck sent no location.'),
  ('customer_credit', '{"enabled": false, "invoice_due_days": 7, "sample": true}'::jsonb,
   'Customers get no credit while enabled is false: credit days are ignored and an invoice is due invoice_due_days after its date.')
) k (key, value, description)
on conflict (client_account_id, key) do nothing;
delete from public.settings where key in ('cancellation_slabs', 'halting_per_day_paise');

/** The trip_charges class for a truck type: the first whose max_tonnes covers its payload. */
create or replace function app.trip_charge_class(p_account uuid, p_truck text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select c.value
  from jsonb_array_elements(app.setting_json(p_account, 'trip_charges', '{}') -> 'classes') with ordinality c (value, n)
  where (c.value ->> 'max_tonnes') is null
     or (c.value ->> 'max_tonnes')::numeric >= (select t.payload_tonnes from public.truck_types t where t.slug = p_truck)
  order by c.n limit 1
$$;
revoke all on function app.trip_charge_class(uuid, text) from public, anon, authenticated;

/**
 * Kilometres from where the truck was when it was assigned to where it is
 * now, in a straight line; null when it sent too few locations to tell.
 */
create or replace function app.trip_km_to_pickup(p_tr public.trips)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_first public.trip_events;
  v_last public.trip_events;
  v_r record;
begin
  select * into v_first from public.trip_events e
  where e.trip_id = p_tr.id and e.lat is not null and e.lng is not null order by e.occurred_at, e.created_at, e.id limit 1;
  if v_first.id is null then return null; end if;
  select * into v_last from public.trip_events e
  where e.trip_id = p_tr.id and e.lat is not null and e.lng is not null
  order by e.occurred_at desc, e.created_at desc, e.id desc limit 1;
  if v_last.id <> v_first.id then
    return round(app.distance_km(v_first.lat, v_first.lng, v_last.lat, v_last.lng))::integer;
  end if;
  if p_tr.reached_pickup_at is null then return null; end if;
  select * into v_r from app.booking_route(p_tr.booking_id);
  return round(app.distance_km(v_first.lat, v_first.lng, v_r.from_lat, v_r.from_lng))::integer;
end;
$$;
revoke all on function app.trip_km_to_pickup(public.trips) from public, anon, authenticated;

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
  v_cfg jsonb := app.setting_json(p_b.client_account_id, 'trip_charges', '{}');
  v_rates jsonb := app.trip_charge_class(p_b.client_account_id, p_b.truck_type_slug) -> 'halting_per_day_paise';
  v_minutes integer;
  v_days integer;
  v_charge bigint := 0;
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
  v_days := ceil(v_minutes / 1440.0)::integer;
  if v_days > 0 and jsonb_array_length(coalesce(v_rates, '[]')) > 0 then
    select sum((v_rates ->> (least(d, jsonb_array_length(v_rates)) - 1))::bigint) into v_charge
    from generate_series(1, v_days) d;
  end if;
  return jsonb_build_object('minutes', v_minutes, 'days', v_days, 'charge_paise', v_charge,
    'sample', coalesce((v_cfg ->> 'sample')::boolean, false));
end;
$$;

/**
 * The cancellation charge for a booking now: {allowed, charge_paise, label,
 * sample}. Free until a truck owner accepts; then the km travelled, both ways,
 * plus halting, never more than the fare. allowed is false once loaded (and
 * when over): staff then decide the charge.
 */
create or replace function app.cancellation_charge(p_b public.bookings)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cfg jsonb := app.setting_json(p_b.client_account_id, 'trip_charges', '{}');
  v_sample boolean := coalesce((v_cfg ->> 'sample')::boolean, false);
  v_rate bigint;
  v_tr public.trips;
  v_tracked integer;
  v_km integer;
  v_halting bigint;
  v_label text;
begin
  if p_b.status not in ('requested', 'confirmed', 'offered', 'accepted', 'assigned', 'reached_pickup') then
    return jsonb_build_object('allowed', false, 'charge_paise', null, 'label', null, 'sample', v_sample);
  end if;
  if p_b.status in ('requested', 'confirmed', 'offered') then
    return jsonb_build_object('allowed', true, 'charge_paise', 0, 'label', 'Before a truck owner accepts', 'sample', v_sample);
  end if;
  select * into v_tr from public.trips where booking_id = p_b.id;
  if v_tr.id is null then
    return jsonb_build_object('allowed', true, 'charge_paise', 0, 'label', 'The truck has not set out yet', 'sample', v_sample);
  end if;
  v_rate := coalesce((app.trip_charge_class(p_b.client_account_id, p_b.truck_type_slug) ->> 'cancel_per_km_paise')::bigint, 0);
  v_tracked := app.trip_km_to_pickup(v_tr);
  v_km := coalesce(v_tracked, (v_cfg ->> 'unknown_km')::integer, 0);
  v_halting := coalesce((app.halting_charge(p_b, v_tr) ->> 'charge_paise')::bigint, 0);
  v_label := case when v_tracked is null then 'We could not track the truck, so we count ' || v_km || ' km'
      else 'The truck has travelled about ' || v_km || ' km' end
    || ', both ways, at ' || app.fmt_rupees(v_rate) || ' a km'
    || case when v_halting > 0 then ', plus ' || app.fmt_rupees(v_halting) || ' for waiting' else '' end;
  return jsonb_build_object('allowed', true,
    'charge_paise', least(coalesce(p_b.shipper_fare_paise, 0), 2 * v_km * v_rate + v_halting),
    'label', v_label, 'sample', v_sample);
end;
$$;

-- ---------------------------------------------------------------------------
-- 3 to 5. Helpers.
-- ---------------------------------------------------------------------------
/** Does this account give customers credit? */
create or replace function app.customer_credit(p_account uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((app.setting_json(p_account, 'customer_credit', '{}') ->> 'enabled')::boolean, false)
$$;
revoke all on function app.customer_credit(uuid) from public, anon, authenticated;

/** Does anyone with this truck owner's portal access also book for this customer? */
create or replace function app.same_business(p_shipper uuid, p_transporter uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.transporter_portal_access x
    join public.portal_memberships m on m.user_id = x.user_id and m.active
    where x.transporter_id = p_transporter and x.active and m.shipper_id = p_shipper)
$$;
revoke all on function app.same_business(uuid, uuid) from public, anon, authenticated;

-- 6. Referral code.
alter table public.transporters add column referral_code text
  check (referral_code is null or (referral_code = btrim(referral_code) and char_length(referral_code) between 1 and 40));
comment on column public.transporters.referral_code is 'As the truck owner typed it at sign-up. No rewards are attached.';
grant select (referral_code) on public.transporters to authenticated;

-- ---------------------------------------------------------------------------
-- Small edits to existing functions. Each piece of text must be there exactly
-- once, or the migration stops.
-- ---------------------------------------------------------------------------
do $$
declare
  x record;
  d text;
begin
  for x in select * from (values
    -- 1. Owners add trucks of types still offered.
    ('public.portal_owner_add_truck(jsonb)',
     'if not exists (select 1 from public.truck_types where slug = v_type) then',
     'if not exists (select 1 from public.truck_types where slug = v_type and active) then'),
    -- 3. Wallet.
    ('public.portal_create_payment_order(jsonb)',
     'elsif v_purpose = ''wallet'' then',
     'elsif v_purpose = ''wallet'' and coalesce((v_set ->> ''topup'')::boolean, false) then'),
    -- 4. Credit.
    ('public.ops_create_booking(jsonb)',
     'coalesce((p ->> ''payment_terms_days'')::int, 0),',
     'case when app.customer_credit(v_account) then coalesce((p ->> ''payment_terms_days'')::int, 0) else 0 end,'),
    ('public.ops_shipper_context(uuid)',
     '    ''credit_terms_days'', v_s.credit_terms_days,',
     '    ''credit_enabled'', app.customer_credit(v_s.client_account_id),' || E'\n' || '    ''credit_terms_days'', v_s.credit_terms_days,'),
    ('app.build_invoice(uuid, jsonb, text)',
     'app.today_ist() + coalesce(nullif(v_b.payment_terms_days, 0), v_s.credit_terms_days, 0),',
     'app.today_ist() + case when app.customer_credit(v_b.client_account_id) then coalesce(nullif(v_b.payment_terms_days, 0), v_s.credit_terms_days, 0) else coalesce((app.setting_json(v_b.client_account_id, ''customer_credit'', ''{}'') ->> ''invoice_due_days'')::int, 7) end,'),
    -- 5. Two roles.
    ('public.portal_register_transporter(jsonb)',
     '  if exists (select 1 from public.portal_memberships where user_id = v_uid and active) then
    raise exception ''This number books trucks for a company. Use another number for your trucks.''
      using errcode = ''42501'', hint = ''shipper_account'';
  end if;
', ''),
    ('public.portal_join_transporter(uuid)',
     '  if exists (select 1 from public.portal_memberships where user_id = v_uid and active) then
    raise exception ''This number books trucks for a company. Use another number for your trucks.''
      using errcode = ''42501'', hint = ''shipper_account'';
  end if;
', ''),
    ('public.ops_grant_owner_access(uuid, uuid)',
     '  if exists (select 1 from public.portal_memberships m join public.mobile_profiles p on p.user_id = m.user_id
             where m.active and p.phone_e164 = v_c.phone_e164) then
    raise exception ''This number books trucks on the portal for a company'' using errcode = ''23505'',
      hint = ''shipper_account'';
  end if;
', ''),
    ('public.portal_me()',
     '    ''owner_grant'', v_grant,',
     '    ''owner_grant'', v_grant,
    ''has_invite'', exists (select 1 from public.portal_team_invites i where i.phone_e164 = v_phone
      and i.status = ''invited'' and i.expires_at > now()),'),
    ('public.portal_owner_loads(jsonb)',
     '    and b.status = ''offered'' and b.transporter_id is null;',
     '    and b.status = ''offered'' and b.transporter_id is null and not app.same_business(b.shipper_id, v_t.id);'),
    ('public.portal_owner_loads(jsonb)',
     '      and b.truck_type_slug = any (v_types)',
     '      and b.truck_type_slug = any (v_types) and not app.same_business(b.shipper_id, v_t.id)'),
    ('public.portal_owner_accept(text, bigint)',
     '  if v_b.transporter_id is not null or v_b.status not in (''confirmed'', ''offered'')',
     '  if app.same_business(v_b.shipper_id, v_t.id) then
    raise exception ''Load not found'' using errcode = ''P0002'', hint = ''not_found'';
  end if;
  if v_b.transporter_id is not null or v_b.status not in (''confirmed'', ''offered'')'),
    -- 6. Referral code.
    ('public.portal_register_transporter(jsonb)',
     '    preferred_truck_types, status, notes)',
     '    preferred_truck_types, status, referral_code, notes)'),
    ('public.portal_register_transporter(jsonb)',
     'v_types, ''documents_pending'',',
     'v_types, ''documents_pending'', nullif(btrim(left(btrim(coalesce(p ->> ''referral_code'', '''')), 40)), ''''),')
  ) v (fn, old, new) loop
    d := replace(pg_get_functiondef(x.fn::regprocedure), E'\r\n', E'\n');
    if (length(d) - length(replace(d, x.old, ''))) <> length(x.old) then
      raise exception 'Cannot edit %: expected the text once: %', x.fn, x.old;
    end if;
    execute replace(d, x.old, x.new);
  end loop;
end $$;
