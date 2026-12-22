-- FR8 parity phase 1: lane trip history and market rates.
--
--   1. lane_trips: one row per trip with its fare BEFORE GST. Imported from
--      past records (ops_import_lane_trips) or copied from completed console
--      bookings. Shipper names are never stored: only a hash, used to count
--      how many different shippers a lane has.
--   2. lane_rates: summary per lane and truck, rebuilt nightly and after each
--      import: typical (median) fare, where most fares fall (10th to 90th
--      percentile), the period before it, trip count and last trip date.
--   3. site_lane_rates / site_lane_trips: the website's read path (site secret).
--      Individual trips are returned only when enough different shippers used
--      the lane, and never with a name or an address.
--   4. ops_quote_inputs also returns the lane summary, so the console prices
--      from the same numbers as the website.
--
-- Rows from sandbox accounts are sample data: the website uses them only when
-- it allows sample data and no real rows exist for that lane and truck.

-- ---------------------------------------------------------------------------
-- 1. Settings (editable without a deploy).
-- ---------------------------------------------------------------------------
insert into public.site_config (key, value, note) values (
  'lane.rates',
  '{"min_trips": 5, "window_days": 90, "min_shippers": 3}'::jsonb,
  'Market rates: trips needed in the window before a lane shows a market rate, and different shippers needed before past trips are listed.'
) on conflict (key) do nothing;

create or replace function app.lane_rate_setting(p_key text, p_default integer)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(coalesce(
    (select (c.value ->> p_key)::integer from public.site_config c where c.key = 'lane.rates'),
    p_default), 1)
$$;
revoke all on function app.lane_rate_setting(text, integer) from public, anon, authenticated;

/** Same shipper, same key: names compared without case, spaces or punctuation. */
create or replace function app.lane_shipper_key(p_name text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when n = '' then null else encode(extensions.digest(n, 'sha256'), 'hex') end
  from (select regexp_replace(lower(coalesce(p_name, '')), '[[:space:][:punct:]]', '', 'g') as n) x
$$;
revoke all on function app.lane_shipper_key(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Tables.
-- ---------------------------------------------------------------------------
create table public.lane_trips (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  source             text not null check (source in ('import', 'booking')),
  booking_id         uuid unique,
  external_ref       text check (external_ref is null or char_length(external_ref) between 1 and 60),
  from_slug          text not null references public.service_areas (slug) on update cascade,
  to_slug            text not null references public.service_areas (slug) on update cascade,
  -- Locality only ("Ambattur"), never an address.
  from_area          text check (from_area is null or (char_length(from_area) <= 40 and from_area !~ '[,0-9]')),
  to_area            text check (to_area is null or (char_length(to_area) <= 40 and to_area !~ '[,0-9]')),
  truck_type_slug    text not null references public.truck_types (slug) on update cascade,
  tonnes             numeric(6, 2) check (tonnes is null or tonnes > 0),
  distance_km        numeric(8, 1) check (distance_km is null or distance_km > 0),
  fare_paise         bigint not null check (fare_paise > 0),
  trip_date          date not null,
  shipper_key        text,
  is_sample          boolean not null default false,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  unique (client_account_id, external_ref),
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id),
  check (from_slug <> to_slug),
  check ((source = 'booking') = (booking_id is not null))
);
create index lane_trips_lane_idx on public.lane_trips (from_slug, to_slug, truck_type_slug, trip_date desc);
comment on table public.lane_trips is 'Past trips behind market rates. fare_paise is before GST. No shipper names or addresses.';

select app.setup_ops_table('public.lane_trips', 'pricing', array['shipper_key']);
-- Rows arrive only through ops_import_lane_trips and the booking sync.
revoke insert, update, delete on public.lane_trips from authenticated;

create table public.lane_rates (
  from_slug               text not null references public.service_areas (slug) on update cascade,
  to_slug                 text not null references public.service_areas (slug) on update cascade,
  truck_type_slug         text not null references public.truck_types (slug) on update cascade,
  is_sample               boolean not null,
  trip_count              integer not null check (trip_count > 0),
  typical_paise           bigint not null,
  low_paise               bigint not null,
  high_paise              bigint not null,
  previous_typical_paise  bigint,
  last_trip_date          date not null,
  refreshed_at            timestamptz not null default now(),
  primary key (from_slug, to_slug, truck_type_slug, is_sample),
  check (low_paise <= typical_paise and typical_paise <= high_paise)
);
comment on table public.lane_rates is 'Derived from lane_trips by app.refresh_lane_rates(). Read through functions only.';
alter table public.lane_rates enable row level security;
revoke all on public.lane_rates from anon, authenticated;
grant all on public.lane_rates to service_role;

-- ---------------------------------------------------------------------------
-- 3. Booking sync and summary.
-- ---------------------------------------------------------------------------
/**
 * Copies completed bookings (POD verified onwards) between two served cities,
 * then rebuilds lane_rates. Contract fares are left out: they are private to
 * one shipper and not a market price.
 */
create or replace function app.refresh_lane_rates()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window integer := app.lane_rate_setting('window_days', 90);
  v_min integer := app.lane_rate_setting('min_trips', 5);
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_count integer;
begin
  -- One refresh at a time (nightly job and imports).
  perform pg_advisory_xact_lock(hashtext('app.refresh_lane_rates'));

  create temporary table if not exists lane_booking_rows (
    booking_id uuid, client_account_id uuid, from_slug text, to_slug text, truck_type_slug text,
    tonnes numeric, distance_km numeric, fare_paise bigint, trip_date date, shipper_key text, is_sample boolean
  ) on commit drop;
  delete from pg_temp.lane_booking_rows where true;
  insert into pg_temp.lane_booking_rows
  select b.id, b.client_account_id, f.slug, t.slug, b.truck_type_slug, b.weight_tonnes,
    nullif(q.distance_km, 0), b.shipper_fare_paise,
    (b.pickup_window_start at time zone 'Asia/Kolkata')::date, app.lane_shipper_key(s.name), a.is_sandbox
  from public.bookings b
  join public.client_accounts a on a.id = b.client_account_id
  join public.shippers s on s.id = b.shipper_id
  join lateral app.booking_route(b.id) r on true
  join public.service_areas f on lower(f.name) = lower(btrim(r.from_city))
  join public.service_areas t on lower(t.name) = lower(btrim(r.to_city))
  left join public.quotes q on q.id = b.quote_id
  where b.status in ('pod_verified', 'invoiced', 'paid', 'settled', 'closed')
    and f.slug <> t.slug
    and q.contract_rate_id is null;

  delete from public.lane_trips lt
  where lt.source = 'booking'
    and not exists (select 1 from pg_temp.lane_booking_rows n where n.booking_id = lt.booking_id);

  insert into public.lane_trips as lt (client_account_id, source, booking_id, from_slug, to_slug, truck_type_slug,
    tonnes, distance_km, fare_paise, trip_date, shipper_key, is_sample)
  select n.client_account_id, 'booking', n.booking_id, n.from_slug, n.to_slug, n.truck_type_slug,
    n.tonnes, n.distance_km, n.fare_paise, n.trip_date, n.shipper_key, n.is_sample
  from pg_temp.lane_booking_rows n
  on conflict (booking_id) do update
    set from_slug = excluded.from_slug, to_slug = excluded.to_slug, truck_type_slug = excluded.truck_type_slug,
        tonnes = excluded.tonnes, distance_km = excluded.distance_km, fare_paise = excluded.fare_paise,
        trip_date = excluded.trip_date, shipper_key = excluded.shipper_key, is_sample = excluded.is_sample
    where (lt.from_slug, lt.to_slug, lt.truck_type_slug, lt.tonnes, lt.distance_km, lt.fare_paise, lt.trip_date, lt.shipper_key, lt.is_sample)
      is distinct from (excluded.from_slug, excluded.to_slug, excluded.truck_type_slug, excluded.tonnes,
        excluded.distance_km, excluded.fare_paise, excluded.trip_date, excluded.shipper_key, excluded.is_sample);

  delete from public.lane_rates where true;
  insert into public.lane_rates (from_slug, to_slug, truck_type_slug, is_sample, trip_count, typical_paise,
    low_paise, high_paise, previous_typical_paise, last_trip_date)
  select c.from_slug, c.to_slug, c.truck_type_slug, c.is_sample, count(*)::integer,
    round(percentile_cont(0.5) within group (order by c.fare_paise))::bigint,
    round(percentile_cont(0.1) within group (order by c.fare_paise))::bigint,
    round(percentile_cont(0.9) within group (order by c.fare_paise))::bigint,
    (select round(percentile_cont(0.5) within group (order by p.fare_paise))::bigint
     from public.lane_trips p
     where p.from_slug = c.from_slug and p.to_slug = c.to_slug and p.truck_type_slug = c.truck_type_slug
       and p.is_sample = c.is_sample
       and p.trip_date > v_today - 2 * v_window and p.trip_date <= v_today - v_window
     having count(*) >= v_min),
    max(c.trip_date)
  from public.lane_trips c
  where c.trip_date > v_today - v_window and c.trip_date <= v_today
  group by c.from_slug, c.to_slug, c.truck_type_slug, c.is_sample;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function app.refresh_lane_rates() from public, anon, authenticated;

-- 01:30 IST daily.
select cron.schedule('lane-rates-refresh', '0 20 * * *', 'select app.refresh_lane_rates()');

/**
 * The summary for one lane as { truck_type_slug: {...} }. Real rows win per
 * truck; sample rows only when p_allow_sample. Trucks below the minimum trip
 * count are left out, so a single trip's fare never shows as a "rate".
 */
create or replace function app.lane_rate_rows(p_from text, p_to text, p_allow_sample boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(x.truck_type_slug, jsonb_build_object(
      'trip_count', x.trip_count, 'typical_paise', x.typical_paise, 'low_paise', x.low_paise,
      'high_paise', x.high_paise, 'previous_typical_paise', x.previous_typical_paise,
      'last_trip_date', x.last_trip_date, 'is_sample', x.is_sample)), '{}'::jsonb)
  from (
    select distinct on (r.truck_type_slug) r.*
    from public.lane_rates r
    where r.from_slug = p_from and r.to_slug = p_to
      and (p_allow_sample or not r.is_sample)
      and r.trip_count >= app.lane_rate_setting('min_trips', 5)
    order by r.truck_type_slug, r.is_sample
  ) x
$$;
revoke all on function app.lane_rate_rows(text, text, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Website reads (site secret).
-- ---------------------------------------------------------------------------
create or replace function public.site_lane_rates(p_secret text, p_from text, p_to text, p_allow_sample boolean)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_site_secret(p_secret);
  return app.lane_rate_rows(p_from, p_to, coalesce(p_allow_sample, false));
end;
$$;
revoke all on function public.site_lane_rates(text, text, text, boolean) from public;
grant execute on function public.site_lane_rates(text, text, text, boolean) to anon, authenticated, service_role;

/**
 * Last six months of trips on a lane for one truck: monthly typical fares and
 * a page of trips, fares before GST. { hidden: true } when fewer than
 * min_shippers different shippers are known. Months need three trips.
 */
create or replace function public.site_lane_trips(
  p_secret text, p_from text, p_to text, p_truck text, p_allow_sample boolean,
  p_limit integer default 10, p_offset integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_since date := (date_trunc('month', now() at time zone 'Asia/Kolkata') - interval '5 months')::date;
  v_sample boolean;
  v_total integer;
  v_shippers integer;
  v_months jsonb;
  v_trips jsonb;
begin
  perform private.require_site_secret(p_secret);
  v_sample := coalesce(p_allow_sample, false) and not exists (
    select 1 from public.lane_trips t
    where t.from_slug = p_from and t.to_slug = p_to and t.truck_type_slug = p_truck
      and not t.is_sample and t.trip_date between v_since and v_today);

  select count(*), count(distinct t.shipper_key) into v_total, v_shippers
  from public.lane_trips t
  where t.from_slug = p_from and t.to_slug = p_to and t.truck_type_slug = p_truck
    and t.is_sample = v_sample and t.trip_date between v_since and v_today;
  if v_total = 0 or v_shippers < app.lane_rate_setting('min_shippers', 3) then
    return jsonb_build_object('hidden', v_total > 0, 'total', 0, 'is_sample', v_sample,
      'months', '[]'::jsonb, 'trips', '[]'::jsonb);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('month', m.month, 'typical_paise', m.typical, 'trip_count', m.n)
    order by m.month), '[]'::jsonb) into v_months
  from (
    select to_char(t.trip_date, 'YYYY-MM') as month, count(*) as n,
      round(percentile_cont(0.5) within group (order by t.fare_paise))::bigint as typical
    from public.lane_trips t
    where t.from_slug = p_from and t.to_slug = p_to and t.truck_type_slug = p_truck
      and t.is_sample = v_sample and t.trip_date between v_since and v_today
    group by 1 having count(*) >= 3
  ) m;

  select coalesce(jsonb_agg(jsonb_build_object('date', x.trip_date, 'from_area', x.from_area, 'to_area', x.to_area,
    'tonnes', x.tonnes, 'distance_km', x.distance_km, 'fare_paise', x.fare_paise)
    order by x.trip_date desc, x.id), '[]'::jsonb) into v_trips
  from (
    select t.* from public.lane_trips t
    where t.from_slug = p_from and t.to_slug = p_to and t.truck_type_slug = p_truck
      and t.is_sample = v_sample and t.trip_date between v_since and v_today
    order by t.trip_date desc, t.id
    limit least(greatest(coalesce(p_limit, 10), 1), 50) offset greatest(coalesce(p_offset, 0), 0)
  ) x;

  return jsonb_build_object('hidden', false, 'total', v_total, 'is_sample', v_sample,
    'months', v_months, 'trips', v_trips);
end;
$$;
revoke all on function public.site_lane_trips(text, text, text, text, boolean, integer, integer) from public;
grant execute on function public.site_lane_trips(text, text, text, text, boolean, integer, integer)
  to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Import of past trips (console, pricing.create).
-- ---------------------------------------------------------------------------
/**
 * p_rows: [{ ref, date, from, to, truck, fare_paise, shipper, tonnes?, distance_km?, from_area?, to_area? }]
 * from/to: a served city's name or slug; truck: a truck type's slug;
 * fare_paise: before GST. Re-importing a ref updates that trip.
 * All rows are checked first: any error means nothing is saved.
 */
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
revoke all on function public.ops_import_lane_trips(uuid, jsonb) from public, anon;
grant execute on function public.ops_import_lane_trips(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. The console prices from the same summary.
-- ---------------------------------------------------------------------------
/** Pricing inputs for the fare-quote function, read as the caller (permission-checked). */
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
revoke all on function public.ops_quote_inputs(uuid, text, uuid, text, text) from public, anon;
grant execute on function public.ops_quote_inputs(uuid, text, uuid, text, text) to authenticated, service_role;
