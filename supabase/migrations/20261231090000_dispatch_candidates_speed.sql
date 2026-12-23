-- FR8 parity phase 7 load test: truck matching took 1.8 s with 1,000 truck owners
-- and 20,000 bookings. Lane history is now counted once per search instead of
-- once per owner per use. The rules, the score and the result are unchanged.
create or replace function app.dispatch_candidates(p_booking uuid, p_limit integer default 25)
returns table (
  transporter_id uuid, ref text, name text, home_city text, score numeric, breakdown jsonb,
  trucks_ready integer, lane_trips integer, declared_lane boolean, acceptance_pct numeric,
  on_time_pct numeric, rating numeric, last_trip_at timestamptz, active_trips integer,
  preferred boolean, avg_cost_paise bigint, home_km numeric, offer_status text, phone_masked text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_b public.bookings;
  v_route record;
  v_target bigint;
  v_radius numeric;
  v_day date;
begin
  select * into v_b from public.bookings b where b.id = p_booking;
  if not found then
    return;
  end if;
  select * into v_route from app.booking_route(p_booking);
  v_target := app.booking_target_paise(v_b);
  v_radius := app.setting_num(v_b.client_account_id, 'dispatch_home_radius_km', 150);
  v_day := (v_b.pickup_window_start at time zone 'Asia/Kolkata')::date;

  return query
  with lanes as materialized (
    select b.transporter_id, count(*)::int as n
    from public.bookings b
    where b.client_account_id = v_b.client_account_id
      and b.transporter_id is not null and b.id <> v_b.id
      and b.status not in ('confirmed', 'offered', 'cancelled')
      and lower((select s.city from public.booking_stops s where s.booking_id = b.id and s.kind = 'pickup'
        order by s.seq limit 1)) = lower(v_route.from_city)
      and lower((select s.city from public.booking_stops s where s.booking_id = b.id and s.kind = 'drop'
        order by s.seq desc limit 1)) = lower(v_route.to_city)
    group by b.transporter_id
  ),
  base as materialized (
    select t.id, t.ref, t.name, t.home_city, t.rating, t.service_lanes,
      (select count(*)::int from public.trucks k
        where k.transporter_id = t.id and k.truck_type_slug = v_b.truck_type_slug
          and k.status = 'available' and app.truck_is_dispatchable(k.id, v_day)) as ready,
      (select count(*)::int from public.trucks k where k.transporter_id = t.id) as fleet,
      coalesce((select x.n from lanes x where x.transporter_id = t.id), 0) as lane_n,
      exists (select 1 from jsonb_array_elements(case when jsonb_typeof(t.service_lanes) = 'array' then t.service_lanes else '[]'::jsonb end) l
        where lower(l ->> 'from') = lower(v_route.from_city)
          and (lower(l ->> 'to') = lower(v_route.to_city) or l ->> 'to' = '*')) as declared,
      (select round(100.0 * count(*) filter (where o.status = 'accepted')
          / nullif(count(*) filter (where o.status in ('accepted', 'declined', 'expired', 'countered')), 0), 1)
        from public.booking_offers o where o.transporter_id = t.id) as acc,
      (select round(100.0 * count(*) filter (where tr.delay_risk = 'none') / nullif(count(*), 0), 1)
        from public.trips tr join public.bookings b on b.id = tr.booking_id
        where b.transporter_id = t.id and tr.ended_at is not null) as ontime,
      (select max(b.assigned_at) from public.bookings b where b.transporter_id = t.id) as last_at,
      (select count(*)::int from public.bookings b where b.transporter_id = t.id
        and b.status in ('assigned', 'reached_pickup', 'loading', 'in_transit', 'reached_drop', 'unloading')) as busy,
      exists (select 1 from public.shipper_transporter_rules r
        where r.shipper_id = v_b.shipper_id and r.transporter_id = t.id and r.rule = 'preferred')
      or t.id in (select b.transporter_id from public.bookings b
        where b.shipper_id = v_b.shipper_id and b.transporter_id is not null and b.status <> 'cancelled'
        group by b.transporter_id order by count(*) desc limit 3) as pref,
      (select round(avg(o.accepted_rate_paise))::bigint from public.booking_offers o
        where o.transporter_id = t.id and o.status = 'accepted' and o.accepted_rate_paise is not null) as avg_cost,
      app.distance_km(v_route.from_lat, v_route.from_lng, sa.lat, sa.lng) as km,
      (select o.status from public.booking_offers o where o.booking_id = v_b.id and o.transporter_id = t.id
        order by o.created_at desc limit 1) as last_offer,
      (select c.phone_masked from public.transporter_contacts c where c.transporter_id = t.id
        order by c.is_primary desc, c.created_at limit 1) as phone
    from public.transporters t
    left join public.service_areas sa on lower(sa.name) = lower(t.home_city)
    where t.client_account_id = v_b.client_account_id
      and t.status = 'active'
      and t.merged_into is null
      and not exists (select 1 from public.shipper_transporter_rules r
        where r.shipper_id = v_b.shipper_id and r.transporter_id = t.id and r.rule = 'blocked')
  ),
  eligible as (
    select * from base
    where ready > 0
      and (declared or lane_n > 0 or lower(home_city) = lower(v_route.from_city)
           or (km is not null and km <= v_radius))
  ),
  parts as (
    select e.*,
      round(case when lane_n > 0 then 25.0 * least(lane_n, 5) / 5 when declared then 10 else 0 end, 1) as p_lane,
      round(15.0 * coalesce(acc, 50) / 100, 1) as p_acc,
      round(15.0 * coalesce(ontime, 80) / 100, 1) as p_ontime,
      round(10.0 * coalesce(e.rating, 3.5) / 5, 1) as p_rating,
      round(case when last_at > now() - interval '7 days' then 10
                 when last_at > now() - interval '30 days' then 6
                 when last_at > now() - interval '90 days' then 3 else 0 end, 1) as p_recent,
      round(10.0 * greatest(0, 1 - busy::numeric / greatest(fleet, 1)), 1) as p_load,
      case when pref then 10.0 else 0 end as p_pref,
      round(case when avg_cost is null or v_target is null then 2.5
                 when avg_cost <= v_target then 5
                 else 5.0 * greatest(0, 1 - 5.0 * (avg_cost - v_target) / v_target) end, 1) as p_cost
    from eligible e
  )
  select p.id, p.ref, p.name, p.home_city,
    p.p_lane + p.p_acc + p.p_ontime + p.p_rating + p.p_recent + p.p_load + p.p_pref + p.p_cost,
    jsonb_build_array(
      jsonb_build_object('key', 'lane', 'label', 'Lane history', 'points', p.p_lane, 'max', 25,
        'detail', case when p.lane_n > 0 then p.lane_n || ' trips on this lane'
                       when p.declared then 'Declares this lane, no trips yet' else 'Nearby, no lane history' end),
      jsonb_build_object('key', 'acceptance', 'label', 'Acceptance', 'points', p.p_acc, 'max', 15,
        'detail', coalesce(p.acc || '% of offers accepted', 'No offers yet (neutral)')),
      jsonb_build_object('key', 'on_time', 'label', 'On time', 'points', p.p_ontime, 'max', 15,
        'detail', coalesce(p.ontime || '% on time', 'No finished trips (neutral)')),
      jsonb_build_object('key', 'rating', 'label', 'Rating', 'points', p.p_rating, 'max', 10,
        'detail', coalesce(p.rating || ' / 5', 'Not rated (neutral)')),
      jsonb_build_object('key', 'recency', 'label', 'Recent work', 'points', p.p_recent, 'max', 10,
        'detail', coalesce('Last assigned ' || to_char(p.last_at at time zone 'Asia/Kolkata', 'DD Mon'), 'Never assigned')),
      jsonb_build_object('key', 'load', 'label', 'Free capacity', 'points', p.p_load, 'max', 10,
        'detail', p.busy || ' trips running, ' || p.fleet || ' trucks'),
      jsonb_build_object('key', 'preferred', 'label', 'Shipper''s preferred', 'points', p.p_pref, 'max', 10,
        'detail', case when p.pref then 'Preferred or regular for this shipper' else 'No' end),
      jsonb_build_object('key', 'cost', 'label', 'Cost history', 'points', p.p_cost, 'max', 5,
        'detail', case when p.avg_cost is null then 'No accepted rates yet (neutral)'
                       else 'Average accepted Rs ' || to_char(p.avg_cost / 100.0, 'FM99,99,99,990') end)
    ),
    p.ready, p.lane_n, p.declared, p.acc, p.ontime, p.rating, p.last_at, p.busy, p.pref, p.avg_cost, p.km,
    p.last_offer, p.phone
  from parts p
  order by 5 desc, p.name
  limit greatest(1, least(p_limit, 100));
end;
$$;
