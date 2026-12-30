-- Served cities: the client confirmed all 43 main cities (29 December 2026).
--
-- 1. Adds the 31 that were missing, spelled exactly as in the app team's
--    mobile_places, whose link to this table is by name and state.
--    Coordinates are city centres. radius_km is a working value to confirm
--    with ops (NFC-3). Prices stay SAMPLE: no rate card or lane rate changes.
-- 2. Hyderabad, Mumbai, Pune and Vijayawada stop being sample rows, so the
--    website shows them.
-- 3. Other names people type (Bangalore, Gurgaon, Vizag, Goa...) are kept in
--    "aliases". Cities are compared by name when loads are matched and trips
--    are priced, so known names are saved in the official spelling.
select set_config('app.reason', 'Served cities (migration)', true);

alter table public.service_areas add column aliases text[] not null default '{}';
comment on column public.service_areas.aliases is
  'Other names people use for the city, for search. Must not repeat across cities.';

insert into public.service_areas (slug, name, state, lat, lng, radius_km, active, is_sample) values
  ('delhi', 'Delhi', 'Delhi', 28.6139, 77.2090, 50, true, false),
  ('gurugram', 'Gurugram', 'Haryana', 28.4595, 77.0266, 30, true, false),
  ('ambala', 'Ambala', 'Haryana', 30.3782, 76.7767, 40, true, false),
  ('haridwar', 'Haridwar', 'Uttarakhand', 29.9457, 78.1642, 40, true, false),
  ('jaipur', 'Jaipur', 'Rajasthan', 26.9124, 75.7873, 50, true, false),
  ('kanpur', 'Kanpur', 'Uttar Pradesh', 26.4499, 80.3319, 50, true, false),
  ('ludhiana', 'Ludhiana', 'Punjab', 30.9010, 75.8573, 40, true, false),
  ('rudrapur', 'Rudrapur', 'Uttarakhand', 28.9875, 79.4141, 40, true, false),
  ('bhubaneswar', 'Bhubaneswar', 'Odisha', 20.2961, 85.8245, 40, true, false),
  ('durgapur', 'Durgapur', 'West Bengal', 23.5204, 87.3119, 40, true, false),
  ('guwahati', 'Guwahati', 'Assam', 26.1445, 91.7362, 40, true, false),
  ('kolkata', 'Kolkata', 'West Bengal', 22.5726, 88.3639, 60, true, false),
  ('patna', 'Patna', 'Bihar', 25.5941, 85.1376, 40, true, false),
  ('raipur', 'Raipur', 'Chhattisgarh', 21.2514, 81.6296, 40, true, false),
  ('ranchi', 'Ranchi', 'Jharkhand', 23.3441, 85.3096, 40, true, false),
  ('rourkela', 'Rourkela', 'Odisha', 22.2604, 84.8536, 40, true, false),
  ('siliguri', 'Siliguri', 'West Bengal', 26.7271, 88.3953, 40, true, false),
  ('ahmedabad', 'Ahmedabad', 'Gujarat', 23.0225, 72.5714, 50, true, false),
  ('aurangabad', 'Aurangabad', 'Maharashtra', 19.8762, 75.3433, 40, true, false),
  ('panjim', 'Panjim', 'Goa', 15.4909, 73.8278, 50, true, false),
  ('indore', 'Indore', 'Madhya Pradesh', 22.7196, 75.8577, 50, true, false),
  ('jabalpur', 'Jabalpur', 'Madhya Pradesh', 23.1815, 79.9864, 40, true, false),
  ('nagpur', 'Nagpur', 'Maharashtra', 21.1458, 79.0882, 50, true, false),
  ('rajkot', 'Rajkot', 'Gujarat', 22.3039, 70.8022, 40, true, false),
  ('surat', 'Surat', 'Gujarat', 21.1702, 72.8311, 50, true, false),
  ('vapi', 'Vapi', 'Gujarat', 20.3893, 72.9106, 30, true, false),
  ('mysuru', 'Mysuru', 'Karnataka', 12.2958, 76.6394, 40, true, false),
  ('puducherry', 'Puducherry', 'Puducherry', 11.9416, 79.8083, 30, true, false),
  ('tirunelveli', 'Tirunelveli', 'Tamil Nadu', 8.7139, 77.7567, 40, true, false),
  ('tiruchirappalli', 'Tiruchirappalli', 'Tamil Nadu', 10.7905, 78.7047, 40, true, false),
  ('visakhapatnam', 'Visakhapatnam', 'Andhra Pradesh', 17.6868, 83.2185, 40, true, false)
on conflict (slug) do update
  set name = excluded.name, state = excluded.state, active = true, is_sample = false;

update public.service_areas set is_sample = false
where slug in ('hyderabad', 'mumbai', 'pune', 'vijayawada');

update public.service_areas s set aliases = a.aliases
from (values
  ('bengaluru', array['Bangalore']),
  ('chennai', array['Madras']),
  ('coimbatore', array['Kovai']),
  ('kochi', array['Cochin', 'Ernakulam']),
  ('mumbai', array['Bombay']),
  ('pune', array['Poona']),
  ('tiruppur', array['Tirupur']),
  ('vijayawada', array['Bezawada']),
  ('delhi', array['New Delhi']),
  ('gurugram', array['Gurgaon']),
  ('haridwar', array['Hardwar']),
  ('bhubaneswar', array['Bhubaneshwar']),
  ('guwahati', array['Gauhati']),
  ('kolkata', array['Calcutta']),
  ('aurangabad', array['Chhatrapati Sambhajinagar', 'Sambhajinagar']),
  ('panjim', array['Goa', 'Panaji']),
  ('mysuru', array['Mysore']),
  ('puducherry', array['Pondicherry', 'Pondy']),
  ('tirunelveli', array['Nellai']),
  ('tiruchirappalli', array['Trichy', 'Tiruchi']),
  ('visakhapatnam', array['Vizag']),
  ('ahmedabad', array['Amdavad'])
) a (slug, aliases)
where s.slug = a.slug;

-- ---------------------------------------------------------------------------
-- The official name of a served city, from its name or another name for it.
-- Anything else comes back as typed, without the spaces around it.
-- ---------------------------------------------------------------------------
create function app.canonical_city(p_name text)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select s.name from public.service_areas s
     where s.active and (lower(s.name) = lower(btrim(p_name))
       or exists (select 1 from unnest(s.aliases) x where lower(x) = lower(btrim(p_name))))
     order by lower(s.name) = lower(btrim(p_name)) desc, s.slug
     limit 1),
    btrim(p_name));
$$;
revoke all on function app.canonical_city(text) from public, anon, authenticated;

-- Before a row is saved: the columns named in the trigger get official names.
create function app.canonical_city_columns()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_row jsonb := to_jsonb(new);
  v_fix jsonb := '{}'::jsonb;
  v_col text;
begin
  foreach v_col in array tg_argv loop
    if v_row ->> v_col is distinct from app.canonical_city(v_row ->> v_col) then
      v_fix := v_fix || jsonb_build_object(v_col, app.canonical_city(v_row ->> v_col));
    end if;
  end loop;
  if v_fix <> '{}'::jsonb then
    new := jsonb_populate_record(new, v_fix);
  end if;
  return new;
end $$;
revoke all on function app.canonical_city_columns() from public, anon, authenticated;

-- A truck owner's routes: [{"from": "Bangalore", "to": "*"}].
create function app.canonical_service_lanes()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if jsonb_typeof(new.service_lanes) = 'array' then
    select coalesce(jsonb_agg(case when jsonb_typeof(l.value) = 'object' then l.value || jsonb_strip_nulls(jsonb_build_object(
        'from', app.canonical_city(l.value ->> 'from'), 'to', app.canonical_city(l.value ->> 'to')))
      else l.value end order by l.ordinality), '[]'::jsonb)
    into new.service_lanes
    from jsonb_array_elements(new.service_lanes) with ordinality l;
  end if;
  return new;
end $$;
revoke all on function app.canonical_service_lanes() from public, anon, authenticated;

create trigger transporters_city_name before insert or update of home_city on public.transporters
  for each row execute function app.canonical_city_columns('home_city');
create trigger trucks_city_name before insert or update of last_known_city on public.trucks
  for each row execute function app.canonical_city_columns('last_known_city');
create trigger booking_stops_city_name before insert or update of city on public.booking_stops
  for each row execute function app.canonical_city_columns('city');
create trigger shipper_addresses_city_name before insert or update of city on public.shipper_addresses
  for each row execute function app.canonical_city_columns('city');
create trigger quotes_city_name before insert or update of from_city, to_city on public.quotes
  for each row execute function app.canonical_city_columns('from_city', 'to_city');
create trigger contract_rates_city_name before insert or update of from_city, to_city on public.contract_rates
  for each row execute function app.canonical_city_columns('from_city', 'to_city');
create trigger transporters_lane_names before insert or update of service_lanes on public.transporters
  for each row execute function app.canonical_service_lanes();

-- ---------------------------------------------------------------------------
-- Pricing at the desk and the past trip import accept the other names too, and
-- the portal gets them for its city search. Otherwise unchanged.
-- ---------------------------------------------------------------------------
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
      and lower(c.from_city) = lower(app.canonical_city(p_from_city)) and lower(c.to_city) = lower(app.canonical_city(p_to_city))
      and c.valid_from <= current_date and (c.valid_to is null or c.valid_to >= current_date)
    order by c.valid_from desc
    limit 1;
  end if;
  if p_from_city is not null and p_to_city is not null then
    select * into v_from from public.service_areas s where s.active and lower(s.name) = lower(app.canonical_city(p_from_city)) limit 1;
    select * into v_to from public.service_areas s where s.active and lower(s.name) = lower(app.canonical_city(p_to_city)) limit 1;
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
      where s.slug = lower(btrim(v_row ->> 'from')) or lower(s.name) = lower(app.canonical_city(v_row ->> 'from')) limit 1;
      select s.slug into v_to from public.service_areas s
      where s.slug = lower(btrim(v_row ->> 'to')) or lower(s.name) = lower(app.canonical_city(v_row ->> 'to')) limit 1;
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
    'cities', coalesce((select jsonb_agg(jsonb_build_object('slug', s.slug, 'name', s.name, 'state', s.state, 'aliases', s.aliases)
        order by s.state, s.name) from public.service_areas s where s.active), '[]'::jsonb),
    'trucks', coalesce((select jsonb_agg(jsonb_build_object('slug', t.slug, 'name', t.name,
        'payload_tonnes', t.payload_tonnes, 'length_ft', t.length_ft, 'body_type', t.body_type)
        order by t.sort_order, t.name) from public.truck_types t where t.active), '[]'::jsonb))
$$;
