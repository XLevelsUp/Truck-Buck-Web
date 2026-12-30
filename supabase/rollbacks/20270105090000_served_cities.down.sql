-- Puts the 12-city list back. The new cities are switched off, not deleted:
-- trips, rates and the mobile app may already point at them.
drop trigger if exists transporters_city_name on public.transporters;
drop trigger if exists trucks_city_name on public.trucks;
drop trigger if exists booking_stops_city_name on public.booking_stops;
drop trigger if exists shipper_addresses_city_name on public.shipper_addresses;
drop trigger if exists quotes_city_name on public.quotes;
drop trigger if exists contract_rates_city_name on public.contract_rates;
drop trigger if exists transporters_lane_names on public.transporters;

create or replace function public.ops_quote_inputs(
  p_account uuid,
  p_truck_type text,
  p_shipper uuid default null,
  p_from_city text default null,
  p_to_city text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_card jsonb;
  v_contract jsonb;
  v_from public.service_areas;
  v_to public.service_areas;
  v_lane jsonb;
begin
  if not (app.has_permission(p_account, 'quotes.create') or app.has_permission(p_account, 'bookings.create')) then
    raise exception 'Your role cannot price bookings' using errcode = '42501';
  end if;
  select to_jsonb(r) into v_card
  from public.rate_cards r
  where r.truck_type_slug = p_truck_type and r.active
  order by r.is_sample -- a real card wins over the sample one
  limit 1;
  if p_shipper is not null and p_from_city is not null and p_to_city is not null then
    select to_jsonb(c) into v_contract
    from public.contract_rates c
    where c.client_account_id = p_account and c.shipper_id = p_shipper
      and c.truck_type_slug = p_truck_type
      and lower(c.from_city) = lower(btrim(p_from_city)) and lower(c.to_city) = lower(btrim(p_to_city))
      and c.valid_from <= current_date and (c.valid_to is null or c.valid_to >= current_date)
    order by c.valid_from desc
    limit 1;
  end if;
  if p_from_city is not null and p_to_city is not null then
    select * into v_from from public.service_areas s where s.active and lower(s.name) = lower(btrim(p_from_city)) limit 1;
    select * into v_to from public.service_areas s where s.active and lower(s.name) = lower(btrim(p_to_city)) limit 1;
    if v_from.slug is not null and v_to.slug is not null and v_from.slug <> v_to.slug then
      v_lane := jsonb_build_object(
        -- Sample trips only ever price a sandbox account.
        'stats', app.lane_rate_rows(v_from.slug, v_to.slug,
          (select a.is_sandbox from public.client_accounts a where a.id = p_account)) -> p_truck_type,
        'from', jsonb_build_object('slug', v_from.slug, 'lat', v_from.lat, 'lng', v_from.lng),
        'to', jsonb_build_object('slug', v_to.slug, 'lat', v_to.lat, 'lng', v_to.lng),
        -- The distance the website's lane page uses, when it has looked one up.
        'site_distance_km', (select round(d.distance_m / 1000.0, 1) from public.distance_cache d
          where d.origin_id = 'area:' || v_from.slug and d.destination_id = 'area:' || v_to.slug
            and d.fetched_at > now() - interval '30 days'));
    end if;
  end if;
  return jsonb_build_object(
    'rate_card', v_card,
    'contract_rate', v_contract,
    'lane', v_lane,
    'target_cost_pct', app.setting_num(p_account, 'target_cost_pct', 88),
    'fare_limit_pct', app.fare_adjust_limit_pct(p_account)
  );
end;
$$;

create or replace function public.ops_import_lane_trips(p_account uuid, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_n integer := 0;
  v_from text;
  v_to text;
  v_problem text;
  v_errors jsonb := '[]'::jsonb;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_sample boolean;
begin
  if not app.has_permission(p_account, 'pricing.create') then
    raise exception 'Your role cannot import trips' using errcode = '42501';
  end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) not between 1 and 5000 then
    raise exception 'Send between 1 and 5000 trips' using errcode = '22023';
  end if;
  select a.is_sandbox into v_sample from public.client_accounts a where a.id = p_account;
  perform set_config('app.reason', 'Past trip import', true);

  for v_row in select value from jsonb_array_elements(p_rows) loop
    v_n := v_n + 1;
    v_problem := null;
    begin
      select s.slug into v_from from public.service_areas s
      where s.slug = lower(btrim(v_row ->> 'from')) or lower(s.name) = lower(btrim(v_row ->> 'from')) limit 1;
      select s.slug into v_to from public.service_areas s
      where s.slug = lower(btrim(v_row ->> 'to')) or lower(s.name) = lower(btrim(v_row ->> 'to')) limit 1;
      v_problem := case
        when coalesce(btrim(v_row ->> 'ref'), '') = '' then 'ref is missing'
        when v_from is null then 'from is not a served city'
        when v_to is null then 'to is not a served city'
        when v_from = v_to then 'from and to are the same city'
        when not exists (select 1 from public.truck_types t where t.slug = v_row ->> 'truck') then 'truck is not a known truck type'
        when (v_row ->> 'date') is null then 'date is missing'
        when (v_row ->> 'date')::date > v_today then 'date is in the future'
        when (v_row ->> 'fare_paise') is null then 'fare is missing'
        -- Catches rupees sent as paise, and the reverse.
        when (v_row ->> 'fare_paise')::bigint not between 50000 and 200000000 then 'fare is outside Rs 500 to Rs 20 lakh'
      end;
      if v_problem is null then
        insert into public.lane_trips (client_account_id, source, external_ref, from_slug, to_slug, from_area, to_area,
          truck_type_slug, tonnes, distance_km, fare_paise, trip_date, shipper_key, is_sample)
        values (p_account, 'import', btrim(v_row ->> 'ref'), v_from, v_to,
          nullif(btrim(v_row ->> 'from_area'), ''), nullif(btrim(v_row ->> 'to_area'), ''), v_row ->> 'truck',
          nullif(v_row ->> 'tonnes', '')::numeric, nullif(v_row ->> 'distance_km', '')::numeric,
          (v_row ->> 'fare_paise')::bigint, (v_row ->> 'date')::date, app.lane_shipper_key(v_row ->> 'shipper'), v_sample)
        on conflict (client_account_id, external_ref) do update
          set from_slug = excluded.from_slug, to_slug = excluded.to_slug, from_area = excluded.from_area,
              to_area = excluded.to_area, truck_type_slug = excluded.truck_type_slug, tonnes = excluded.tonnes,
              distance_km = excluded.distance_km, fare_paise = excluded.fare_paise, trip_date = excluded.trip_date,
              shipper_key = excluded.shipper_key;
      end if;
    exception
      when check_violation then v_problem := 'an area has a comma or number in it, or a value is out of range';
      when data_exception then v_problem := 'a date or number could not be read';
    end;
    if v_problem is not null and jsonb_array_length(v_errors) < 50 then
      v_errors := v_errors || jsonb_build_object('row', v_n, 'problem', v_problem);
    end if;
  end loop;

  if jsonb_array_length(v_errors) > 0 then
    raise exception 'Nothing was imported: fix the listed rows' using errcode = '22023', detail = v_errors::text;
  end if;
  perform app.refresh_lane_rates();
  return jsonb_build_object('imported', v_n);
end;
$$;

create or replace function public.portal_catalogue()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'cities', coalesce((select jsonb_agg(jsonb_build_object('slug', s.slug, 'name', s.name, 'state', s.state)
        order by s.state, s.name) from public.service_areas s where s.active), '[]'::jsonb),
    'trucks', coalesce((select jsonb_agg(jsonb_build_object('slug', t.slug, 'name', t.name,
        'payload_tonnes', t.payload_tonnes, 'length_ft', t.length_ft, 'body_type', t.body_type)
        order by t.sort_order, t.name) from public.truck_types t where t.active), '[]'::jsonb))
$$;

drop function if exists app.canonical_city_columns();
drop function if exists app.canonical_service_lanes();
drop function if exists app.canonical_city(text);

update public.service_areas set active = false where slug in (
  'delhi', 'gurugram', 'ambala', 'haridwar', 'jaipur', 'kanpur', 'ludhiana', 'rudrapur',
  'bhubaneswar', 'durgapur', 'guwahati', 'kolkata', 'patna', 'raipur', 'ranchi', 'rourkela',
  'siliguri', 'ahmedabad', 'aurangabad', 'panjim', 'indore', 'jabalpur', 'nagpur', 'rajkot',
  'surat', 'vapi', 'mysuru', 'puducherry', 'tirunelveli', 'tiruchirappalli', 'visakhapatnam');
update public.service_areas set is_sample = true
where slug in ('hyderabad', 'mumbai', 'pune', 'vijayawada');
alter table public.service_areas drop column aliases;
