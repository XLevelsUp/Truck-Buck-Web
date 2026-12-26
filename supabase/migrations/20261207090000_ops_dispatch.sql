-- Ops Phase 5: dispatch and matching.
--
-- 1. Provisional settings: offer batch size, minimum margin for counter
--    offers, home-base radius for matching. Offer timeout and escalation
--    hours already exist (Phase 1 settings).
-- 2. Shipper-transporter rules (preferred / blocked for a shipper).
-- 3. Matching: ops_dispatch_candidates ranks eligible transporters with an
--    explainable 0-100 score.
-- 4. Offers only through functions: offer to 1..N (WhatsApp queued or call
--    list), record responses (accept, decline, counter, no answer, call
--    back), counter-offers inside the margin rule or with an approval,
--    withdraw. First acceptance locks the booking (row lock + one accepted
--    offer per booking); the rest are withdrawn with an "already assigned"
--    message queued.
-- 5. Assignment: valid truck of the transporter + active driver with a
--    valid licence; trip row; confirmations queued to shipper and driver;
--    change with a reason.
-- 6. Sweep job (every minute): expire offers, auto-cascade to the next
--    batch, escalate unassigned bookings close to pickup.
-- 7. Metrics: first offer / assignment times for time-to-assign and offers
--    per assignment.
-- Rollback: supabase/rollbacks/20261207090000_ops_dispatch.down.sql

-- ---------------------------------------------------------------------------
-- 1. Settings (provisional).
-- ---------------------------------------------------------------------------
select set_config('app.reason', 'Phase 5 provisional settings (dispatch)', true);
insert into public.settings (client_account_id, key, value, description)
select a.id, d.key, d.value, d.description
from public.client_accounts a
cross join (values
  ('offer_batch_size', '3'::jsonb,
   'PROVISIONAL. Transporters offered at once by auto-cascade.'),
  ('min_margin_pct', '8'::jsonb,
   'PROVISIONAL. Lowest margin (% of the shipper fare) a counter offer may leave without a team lead''s approval.'),
  ('dispatch_home_radius_km', '150'::jsonb,
   'PROVISIONAL. A transporter whose home base is within this distance of the pickup is a candidate.')
) as d (key, value, description)
on conflict (client_account_id, key) do nothing;

/** Great-circle distance in km. */
create or replace function app.distance_km(p_lat1 double precision, p_lng1 double precision,
  p_lat2 double precision, p_lng2 double precision)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when p_lat1 is null or p_lat2 is null or p_lng1 is null or p_lng2 is null then null
  else round((6371 * 2 * asin(sqrt(
    power(sin(radians(p_lat2 - p_lat1) / 2), 2) +
    cos(radians(p_lat1)) * cos(radians(p_lat2)) * power(sin(radians(p_lng2 - p_lng1) / 2), 2))))::numeric, 1)
  end
$$;

-- ---------------------------------------------------------------------------
-- 2. Shipper-transporter rules and dispatch columns.
-- ---------------------------------------------------------------------------
create table public.shipper_transporter_rules (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  shipper_id         uuid not null,
  transporter_id     uuid not null,
  rule               text not null check (rule in ('preferred', 'blocked')),
  reason             text check (reason is null or char_length(btrim(reason)) >= 5),
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  unique (shipper_id, transporter_id),
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id),
  foreign key (transporter_id, client_account_id) references public.transporters (id, client_account_id),
  check (rule <> 'blocked' or reason is not null)
);
select app.setup_ops_table('public.shipper_transporter_rules', 'shippers');

alter table public.bookings
  add column first_offered_at timestamptz,
  add column accepted_at timestamptz,
  add column assigned_at timestamptz,
  add column auto_cascade boolean not null default false,
  add column escalated_at timestamptz;
grant select (first_offered_at, accepted_at, assigned_at, auto_cascade, escalated_at) on public.bookings to authenticated;

alter table public.booking_offers
  add column score numeric(5, 1),
  add column score_breakdown jsonb,
  add column batch integer not null default 1,
  add column call_outcome text check (call_outcome is null or call_outcome in ('no_answer', 'call_back')),
  add column call_back_at timestamptz,
  add column responded_via text check (responded_via is null or responded_via in ('call', 'whatsapp', 'app')),
  add column accepted_rate_paise bigint check (accepted_rate_paise is null or accepted_rate_paise > 0);
-- Offers change only through the functions below.
revoke insert, update on public.booking_offers from authenticated;
grant select (score, score_breakdown, batch, call_outcome, call_back_at, responded_via, accepted_rate_paise)
  on public.booking_offers to authenticated;
create index booking_offers_transporter_idx on public.booking_offers (transporter_id, status);
create index booking_offers_expiry_idx on public.booking_offers (expires_at) where status = 'pending';
create index bookings_transporter_status_idx on public.bookings (transporter_id, status);
create index bookings_dispatch_queue_idx on public.bookings (client_account_id, pickup_window_start)
  where status in ('confirmed', 'offered', 'accepted');

-- Counter offers above the margin rule reuse approval requests.
alter table public.approval_requests
  drop constraint approval_requests_kind_check,
  alter column quote_id drop not null,
  add column offer_id uuid references public.booking_offers (id);
alter table public.approval_requests
  add constraint approval_requests_kind_check check (
    (kind = 'fare_below_floor' and quote_id is not null)
    or (kind = 'counter_above_margin' and offer_id is not null));
create index approval_requests_offer_idx on public.approval_requests (offer_id, status) where offer_id is not null;

-- ---------------------------------------------------------------------------
-- 3. Matching.
-- ---------------------------------------------------------------------------
/** Pickup and drop of a booking (first stop of each kind). */
create or replace function app.booking_route(p_booking uuid)
returns table (from_city text, to_city text, from_lat double precision, from_lng double precision,
  pickup_address text, pickup_contact text, pickup_contact_masked text, drop_address text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.city, d.city, p.lat, p.lng, p.address, p.contact_name, p.contact_phone_masked, d.address
  from (select 1) x
  left join lateral (select * from public.booking_stops s where s.booking_id = p_booking and s.kind = 'pickup'
    order by s.seq limit 1) p on true
  left join lateral (select * from public.booking_stops s where s.booking_id = p_booking and s.kind = 'drop'
    order by s.seq desc limit 1) d on true
$$;

/** Target transporter cost for a booking: its quote's target, else the account %. */
create or replace function app.booking_target_paise(p_booking public.bookings)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select q.transporter_target_paise from public.quotes q where q.id = p_booking.quote_id),
    round(p_booking.shipper_fare_paise * app.setting_num(p_booking.client_account_id, 'target_cost_pct', 88) / 100)::bigint)
$$;

/**
 * Ranked transporters for a booking. Eligible: active, not blocked for the
 * shipper, at least one available truck of the type with valid documents on
 * the pickup date, and serves the lane (declared lane, past trips on it, or
 * home base within dispatch_home_radius_km of the pickup).
 * Score out of 100, with each part in `breakdown` so agents see why.
 */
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
  with base as (
    select t.id, t.ref, t.name, t.home_city, t.rating, t.service_lanes,
      (select count(*)::int from public.trucks k
        where k.transporter_id = t.id and k.truck_type_slug = v_b.truck_type_slug
          and k.status = 'available' and app.truck_is_dispatchable(k.id, v_day)) as ready,
      (select count(*)::int from public.trucks k where k.transporter_id = t.id) as fleet,
      (select count(*)::int from public.bookings b
        join lateral app.booking_route(b.id) r on true
        where b.transporter_id = t.id and b.id <> v_b.id
          and b.status not in ('confirmed', 'offered', 'cancelled')
          and lower(r.from_city) = lower(v_route.from_city) and lower(r.to_city) = lower(v_route.to_city)) as lane_n,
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
revoke all on function app.dispatch_candidates(uuid, integer) from public, anon, authenticated;

/** Ranked candidates for the dispatch desk (dispatch.view). See app.dispatch_candidates. */
create or replace function public.ops_dispatch_candidates(p_booking uuid, p_limit integer default 25)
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
begin
  if not app.has_permission((select b.client_account_id from public.bookings b where b.id = p_booking), 'dispatch.view') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  return query select * from app.dispatch_candidates(p_booking, p_limit);
end;
$$;
revoke all on function public.ops_dispatch_candidates(uuid, integer) from public, anon;
grant execute on function public.ops_dispatch_candidates(uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Queue and offers.
-- ---------------------------------------------------------------------------
/** The dispatch queue: bookings to offer, being offered, or accepted and waiting for a truck. */
create or replace function public.ops_dispatch_queue(p_account uuid)
returns table (
  id uuid, ref text, status text, pickup_window_start timestamptz, pickup_window_end timestamptz,
  truck_type_slug text, shipper_name text, from_city text, to_city text, fare_paise bigint,
  target_paise bigint, sla_due_at timestamptz, offers_pending integer, offers_total integer,
  transporter_name text, transporter_cost_paise bigint, auto_cascade boolean, escalated_at timestamptz,
  material text, weight_tonnes numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_permission(p_account, 'dispatch.view') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
  select b.id, b.ref, b.status, b.pickup_window_start, b.pickup_window_end, b.truck_type_slug,
    s.name, r.from_city, r.to_city, b.shipper_fare_paise, app.booking_target_paise(b), b.sla_due_at,
    (select count(*)::int from public.booking_offers o where o.booking_id = b.id and o.status in ('pending', 'countered')),
    (select count(*)::int from public.booking_offers o where o.booking_id = b.id),
    t.name, b.transporter_cost_paise, b.auto_cascade, b.escalated_at, b.material, b.weight_tonnes
  from public.bookings b
  join public.shippers s on s.id = b.shipper_id
  left join public.transporters t on t.id = b.transporter_id
  left join lateral app.booking_route(b.id) r on true
  where b.client_account_id = p_account and b.status in ('confirmed', 'offered', 'accepted')
  order by b.pickup_window_start, b.sla_due_at nulls last
  limit 300;
end;
$$;
revoke all on function public.ops_dispatch_queue(uuid) from public, anon;
grant execute on function public.ops_dispatch_queue(uuid) to authenticated;

/** Offers on a booking, newest first, with the transporter's name and contact. */
create or replace function public.ops_booking_offers(p_booking uuid)
returns table (
  id uuid, transporter_id uuid, transporter_name text, transporter_ref text, phone_masked text,
  offered_rate_paise bigint, counter_rate_paise bigint, accepted_rate_paise bigint, channel text,
  status text, decline_reason text, call_outcome text, call_back_at timestamptz, expires_at timestamptz,
  responded_at timestamptz, created_at timestamptz, score numeric, batch integer,
  approval_status text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_account uuid := (select client_account_id from public.bookings where bookings.id = p_booking);
begin
  if v_account is null or not app.has_permission(v_account, 'dispatch.view') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  return query
  select o.id, o.transporter_id, t.name, t.ref,
    (select c.phone_masked from public.transporter_contacts c where c.transporter_id = t.id
      order by c.is_primary desc, c.created_at limit 1),
    o.offered_rate_paise, o.counter_rate_paise, o.accepted_rate_paise, o.channel, o.status, o.decline_reason,
    o.call_outcome, o.call_back_at, o.expires_at, o.responded_at, o.created_at, o.score, o.batch,
    (select a.status from public.approval_requests a where a.offer_id = o.id and a.status <> 'cancelled'
      order by a.created_at desc limit 1)
  from public.booking_offers o
  join public.transporters t on t.id = o.transporter_id
  where o.booking_id = p_booking
  order by o.created_at desc;
end;
$$;
revoke all on function public.ops_booking_offers(uuid) from public, anon;
grant execute on function public.ops_booking_offers(uuid) to authenticated;

/** Queues a WhatsApp template to a transporter's primary contact (sent by the phase 7 hub). */
create or replace function app.queue_transporter_message(p_account uuid, p_transporter uuid, p_booking uuid,
  p_template text, p_summary text, p_staff uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id,
    staff_id, summary, disposition, delivery_status)
  values (p_account, 'whatsapp', 'outbound', 'transporter', p_transporter, p_booking, p_staff, p_summary,
    'template:' || p_template || ':' || coalesce((select c.preferred_language from public.transporter_contacts c
      where c.transporter_id = p_transporter order by c.is_primary desc, c.created_at limit 1), 'en'),
    'queued')
$$;

/**
 * Creates offers without a permission check. Used by ops_offer_booking (after
 * its check) and by the sweep job (auto-cascade). Returns how many were made.
 */
create or replace function app.create_offers(p_booking public.bookings, p_transporters uuid[], p_rate bigint,
  p_channel text, p_batch integer, p_staff uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_timeout numeric := app.setting_num(p_booking.client_account_id, 'offer_timeout_minutes', 30);
  v_route record;
  v_t uuid;
  v_n integer := 0;
  v_scores jsonb;
begin
  select * into v_route from app.booking_route(p_booking.id);
  -- Score snapshot at the time of the offer (for reporting).
  select coalesce(jsonb_object_agg(c.transporter_id::text, jsonb_build_object('score', c.score, 'breakdown', c.breakdown)), '{}')
    into v_scores
  from app.dispatch_candidates(p_booking.id, 100) c;

  foreach v_t in array p_transporters loop
    if exists (select 1 from public.booking_offers o where o.booking_id = p_booking.id and o.transporter_id = v_t
               and o.status in ('pending', 'countered')) then
      continue;
    end if;
    insert into public.booking_offers (client_account_id, booking_id, transporter_id, offered_rate_paise, channel,
      status, expires_at, score, score_breakdown, batch, created_by)
    values (p_booking.client_account_id, p_booking.id, v_t, p_rate, p_channel, 'pending',
      now() + make_interval(mins => v_timeout::int),
      (v_scores -> v_t::text ->> 'score')::numeric, v_scores -> v_t::text -> 'breakdown', p_batch,
      (select s.user_id from public.staff s where s.id = p_staff));
    if p_channel = 'whatsapp' then
      perform app.queue_transporter_message(p_booking.client_account_id, v_t, p_booking.id, 'load_offer',
        'Load offer ' || p_booking.ref || ': ' || coalesce(v_route.from_city, '?') || ' to ' || coalesce(v_route.to_city, '?') ||
          ', ' || p_booking.truck_type_slug || ', ' ||
          to_char(p_booking.pickup_window_start at time zone 'Asia/Kolkata', 'DD Mon HH12:MI am') ||
          ', Rs ' || to_char(p_rate / 100.0, 'FM99,99,99,990') || ' (Accept / Decline)',
        p_staff);
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

/**
 * Offers a booking to 1..N transporters at a rate. Moves a confirmed
 * booking to offered. Channel `whatsapp` queues the load_offer template;
 * `call` puts them on the agent's call list.
 */
create or replace function public.ops_offer_booking(p_booking uuid, p_transporters uuid[], p_rate_paise bigint,
  p_channel text default 'whatsapp', p_auto_cascade boolean default false)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_me uuid;
  v_n integer;
  v_batch integer;
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or not app.has_permission(v_b.client_account_id, 'dispatch.create') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  if v_b.status not in ('confirmed', 'offered') then
    raise exception 'This booking is % and can''t be offered', v_b.status using errcode = '23514', hint = 'invalid_state';
  end if;
  if p_channel not in ('whatsapp', 'call') then
    raise exception 'Offer by WhatsApp or call' using errcode = '23514';
  end if;
  if coalesce(array_length(p_transporters, 1), 0) = 0 or array_length(p_transporters, 1) > 20 then
    raise exception 'Pick 1 to 20 transporters' using errcode = '23514';
  end if;
  if p_rate_paise is null or p_rate_paise <= 0 or p_rate_paise >= v_b.shipper_fare_paise then
    raise exception 'The offered rate must be above zero and below the shipper fare' using errcode = '23514',
      hint = 'invalid_rate';
  end if;
  -- Only candidates (eligible now) can be offered.
  if exists (select 1 from unnest(p_transporters) x(id)
             where x.id not in (select c.transporter_id from app.dispatch_candidates(p_booking, 100) c)) then
    raise exception 'One of the transporters is not eligible for this load (status, truck or lane)'
      using errcode = '23514', hint = 'not_candidate';
  end if;
  v_me := app.my_staff_id(v_b.client_account_id);
  v_batch := coalesce((select max(o.batch) from public.booking_offers o where o.booking_id = p_booking), 0) + 1;

  if v_b.status = 'confirmed' then
    perform public.ops_transition_booking(p_booking, 'offered', null, '{}'::jsonb);
  end if;
  perform set_config('app.reason', 'Offered to ' || array_length(p_transporters, 1) || ' transporter(s)', true);
  update public.bookings set
    first_offered_at = coalesce(first_offered_at, now()),
    auto_cascade = p_auto_cascade
  where id = p_booking;
  v_n := app.create_offers(v_b, p_transporters, p_rate_paise, p_channel, v_batch, v_me);
  return v_n;
end;
$$;
revoke all on function public.ops_offer_booking(uuid, uuid[], bigint, text, boolean) from public, anon;
grant execute on function public.ops_offer_booking(uuid, uuid[], bigint, text, boolean) to authenticated;

/**
 * Accepts an offer at a rate (the offered rate, or the counter). Locks the
 * booking first, so of two agents accepting at once only one succeeds; the
 * unique index on accepted offers backs this up. Other open offers are
 * withdrawn and told the load is taken.
 */
create or replace function app.accept_offer(p_offer uuid, p_rate bigint, p_via text, p_staff uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_o public.booking_offers;
  v_b public.bookings;
  v_other record;
begin
  select * into v_o from public.booking_offers where id = p_offer;
  select * into v_b from public.bookings where id = v_o.booking_id for update;
  -- Re-read the offer under the booking lock.
  select * into v_o from public.booking_offers where id = p_offer;
  if v_b.status <> 'offered' or exists (select 1 from public.booking_offers o
       where o.booking_id = v_b.id and o.status = 'accepted') then
    raise exception 'This load is already assigned to another transporter' using errcode = 'P0001',
      hint = 'already_accepted';
  end if;
  if v_o.status not in ('pending', 'countered') then
    raise exception 'This offer is % and can''t be accepted', v_o.status using errcode = '23514', hint = 'invalid_state';
  end if;

  perform set_config('app.reason', 'Offer accepted at Rs ' || to_char(p_rate / 100.0, 'FM99,99,99,990'), true);
  update public.booking_offers set status = 'accepted', accepted_rate_paise = p_rate,
    responded_at = coalesce(responded_at, now()), responded_via = coalesce(p_via, responded_via)
  where id = p_offer;
  perform public.ops_transition_booking(v_b.id, 'accepted', null,
    jsonb_build_object('transporter_id', v_o.transporter_id));
  perform set_config('app.reason', 'Transporter cost from the accepted offer', true);
  update public.bookings set transporter_cost_paise = p_rate,
    accepted_at = now()
  where id = v_b.id;

  for v_other in
    select o.id, o.transporter_id from public.booking_offers o
    where o.booking_id = v_b.id and o.id <> p_offer and o.status in ('pending', 'countered')
  loop
    perform set_config('app.reason', 'Load assigned to another transporter', true);
    update public.booking_offers set status = 'withdrawn', decline_reason = 'Already assigned' where id = v_other.id;
    perform app.queue_transporter_message(v_b.client_account_id, v_other.transporter_id, v_b.id, 'load_taken',
      'Load ' || v_b.ref || ' is already assigned. Thank you.', p_staff);
  end loop;
end;
$$;

/** Is a transporter cost inside the margin rule for this booking? */
create or replace function app.cost_within_margin(p_booking public.bookings, p_cost bigint)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_booking.shipper_fare_paise - p_cost
    >= ceil(p_booking.shipper_fare_paise * app.setting_num(p_booking.client_account_id, 'min_margin_pct', 8) / 100)
$$;

/**
 * Records a transporter's answer. `accepted` accepts at the offered rate;
 * `countered` stores the counter (accept it with ops_accept_counter);
 * `declined` needs a reason; `no_answer` / `call_back` keep the offer open.
 */
create or replace function public.ops_record_offer_response(p_offer uuid, p_outcome text, p_reason text default null,
  p_counter_paise bigint default null, p_call_back_at timestamptz default null, p_via text default 'call')
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_o public.booking_offers;
  v_b public.bookings;
  v_me uuid;
  v_summary text;
begin
  select * into v_o from public.booking_offers where id = p_offer;
  if not found or not app.has_permission(v_o.client_account_id, 'dispatch.edit') then
    raise exception 'Offer not found' using errcode = '42501';
  end if;
  select * into v_b from public.bookings where id = v_o.booking_id;
  v_me := app.my_staff_id(v_o.client_account_id);
  if p_via not in ('call', 'whatsapp', 'app') then
    raise exception 'Unknown channel' using errcode = '23514';
  end if;

  if p_outcome = 'accepted' then
    perform app.accept_offer(p_offer, v_o.offered_rate_paise, p_via, v_me);
    v_summary := 'Accepted at Rs ' || to_char(v_o.offered_rate_paise / 100.0, 'FM99,99,99,990');
  else
    if v_o.status not in ('pending', 'countered') then
      raise exception 'This offer is already %', v_o.status using errcode = '23514', hint = 'invalid_state';
    end if;
    if p_outcome = 'declined' then
      if coalesce(char_length(btrim(p_reason)), 0) < 3 then
        raise exception 'Give the reason for declining' using errcode = 'P0001', hint = 'reason_required';
      end if;
      perform set_config('app.reason', 'Declined: ' || btrim(p_reason), true);
      update public.booking_offers set status = 'declined', decline_reason = btrim(p_reason),
        responded_at = now(), responded_via = p_via, call_outcome = null
      where id = p_offer;
      v_summary := 'Declined: ' || btrim(p_reason);
    elsif p_outcome = 'countered' then
      if p_counter_paise is null or p_counter_paise <= 0 then
        raise exception 'Enter the counter amount' using errcode = '23514';
      end if;
      perform set_config('app.reason', 'Counter offer Rs ' || to_char(p_counter_paise / 100.0, 'FM99,99,99,990'), true);
      update public.booking_offers set status = 'countered', counter_rate_paise = p_counter_paise,
        responded_at = now(), responded_via = p_via, call_outcome = null
      where id = p_offer;
      v_summary := 'Counter offer Rs ' || to_char(p_counter_paise / 100.0, 'FM99,99,99,990');
    elsif p_outcome = 'no_answer' then
      perform set_config('app.reason', 'No answer', true);
      update public.booking_offers set call_outcome = 'no_answer', call_back_at = null where id = p_offer;
      v_summary := 'No answer';
    elsif p_outcome = 'call_back' then
      if p_call_back_at is null or p_call_back_at < now() then
        raise exception 'Enter when to call back' using errcode = '23514';
      end if;
      perform set_config('app.reason', 'Call back requested', true);
      update public.booking_offers set call_outcome = 'call_back', call_back_at = p_call_back_at where id = p_offer;
      v_summary := 'Call back at ' || to_char(p_call_back_at at time zone 'Asia/Kolkata', 'DD Mon HH12:MI am');
    else
      raise exception 'Unknown outcome %', p_outcome using errcode = '23514';
    end if;
  end if;

  if p_via = 'call' then
    insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id,
      staff_id, summary, disposition)
    values (v_o.client_account_id, 'call', 'outbound', 'transporter', v_o.transporter_id, v_o.booking_id, v_me,
      'Offer ' || v_b.ref || ': ' || v_summary, 'offer:' || p_outcome);
  end if;
  return p_outcome;
end;
$$;
revoke all on function public.ops_record_offer_response(uuid, text, text, bigint, timestamptz, text) from public, anon;
grant execute on function public.ops_record_offer_response(uuid, text, text, bigint, timestamptz, text) to authenticated;

/**
 * Accepts a counter offer: directly when the margin rule holds, otherwise
 * only with an approved counter_above_margin request for this counter.
 */
create or replace function public.ops_accept_counter(p_offer uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_o public.booking_offers;
  v_b public.bookings;
begin
  select * into v_o from public.booking_offers where id = p_offer;
  if not found or not app.has_permission(v_o.client_account_id, 'dispatch.edit') then
    raise exception 'Offer not found' using errcode = '42501';
  end if;
  if v_o.status <> 'countered' or v_o.counter_rate_paise is null then
    raise exception 'There is no counter offer to accept' using errcode = '23514', hint = 'invalid_state';
  end if;
  select * into v_b from public.bookings where id = v_o.booking_id;
  if not app.cost_within_margin(v_b, v_o.counter_rate_paise)
     and not exists (select 1 from public.approval_requests a where a.offer_id = p_offer
                     and a.status = 'approved' and a.requested_fare_paise >= v_o.counter_rate_paise) then
    raise exception 'The counter leaves less than the minimum margin. Ask a team lead to approve it.'
      using errcode = 'P0001', hint = 'counter_above_margin';
  end if;
  perform app.accept_offer(p_offer, v_o.counter_rate_paise, null, app.my_staff_id(v_o.client_account_id));
end;
$$;
revoke all on function public.ops_accept_counter(uuid) from public, anon;
grant execute on function public.ops_accept_counter(uuid) to authenticated;

create or replace function public.ops_request_counter_approval(p_offer uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_o public.booking_offers;
  v_b public.bookings;
  v_me uuid;
  v_id uuid;
  v_max bigint;
  v_approver record;
begin
  select * into v_o from public.booking_offers where id = p_offer;
  if not found or not app.has_permission(v_o.client_account_id, 'dispatch.edit') then
    raise exception 'Offer not found' using errcode = '42501';
  end if;
  if v_o.status <> 'countered' then
    raise exception 'There is no counter offer to approve' using errcode = '23514', hint = 'invalid_state';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'Give a reason (at least 5 characters)' using errcode = 'P0001', hint = 'reason_required';
  end if;
  select * into v_b from public.bookings where id = v_o.booking_id;
  v_me := app.my_staff_id(v_o.client_account_id);
  v_max := v_b.shipper_fare_paise
    - ceil(v_b.shipper_fare_paise * app.setting_num(v_b.client_account_id, 'min_margin_pct', 8) / 100)::bigint;

  perform set_config('app.reason', 'Replaced by a new counter approval request', true);
  update public.approval_requests set status = 'cancelled' where offer_id = p_offer and status = 'pending';
  perform set_config('app.reason', btrim(p_reason), true);
  insert into public.approval_requests (client_account_id, kind, offer_id, requested_by, requested_fare_paise,
    floor_paise, suggested_paise, reason)
  values (v_o.client_account_id, 'counter_above_margin', p_offer, v_me, v_o.counter_rate_paise, v_max,
    app.booking_target_paise(v_b), btrim(p_reason))
  returning id into v_id;

  for v_approver in
    select s.id from public.staff s
    where s.client_account_id = v_o.client_account_id and s.active and s.id <> v_me
      and app.role_has_permission(s.role_id, 'dispatch.approve')
  loop
    insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
    values (v_o.client_account_id, v_approver.id, 'approval', 'Counter approval: ' || v_b.ref,
      'Rs ' || to_char(v_o.counter_rate_paise / 100.0, 'FM99,99,99,990') || ' (most without approval Rs ' ||
        to_char(v_max / 100.0, 'FM99,99,99,990') || '). ' || btrim(p_reason),
      '/bookings/approvals');
  end loop;
  return v_id;
end;
$$;
revoke all on function public.ops_request_counter_approval(uuid, text) from public, anon;
grant execute on function public.ops_request_counter_approval(uuid, text) to authenticated;

/** Decides fare and counter approvals (maker-checker). Counters need dispatch.approve. */
create or replace function public.ops_decide_fare_approval(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.approval_requests;
  v_me uuid;
  v_perm text;
  v_link text;
  v_what text;
begin
  select * into v_req from public.approval_requests where id = p_id for update;
  v_perm := case when v_req.kind = 'counter_above_margin' then 'dispatch.approve' else 'bookings.approve' end;
  if not found or not app.has_permission(v_req.client_account_id, v_perm) then
    raise exception 'Only a team lead or manager can decide approvals' using errcode = '42501';
  end if;
  v_me := app.my_staff_id(v_req.client_account_id);
  if v_me = v_req.requested_by then
    raise exception 'You cannot approve your own request' using errcode = '42501', hint = 'maker_checker';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'This request was already %', v_req.status using errcode = '23514';
  end if;
  if not p_approve and coalesce(char_length(btrim(p_note)), 0) < 5 then
    raise exception 'Give a reason for rejecting' using errcode = 'P0001', hint = 'reason_required';
  end if;
  v_what := case when v_req.kind = 'counter_above_margin' then 'Counter' else 'Fare' end;
  perform set_config('app.reason', coalesce(nullif(btrim(p_note), ''), v_what || ' approved'), true);
  update public.approval_requests set
    status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = v_me, decided_at = now(), decision_note = nullif(btrim(p_note), '')
  where id = p_id;
  v_link := case when v_req.kind = 'counter_above_margin'
    then '/dispatch?booking=' || (select o.booking_id from public.booking_offers o where o.id = v_req.offer_id)
    else '/bookings/new?quote=' || v_req.quote_id end;
  insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
  values (v_req.client_account_id, v_req.requested_by, 'approval',
    v_what || case when p_approve then ' approved' else ' rejected' end,
    coalesce(nullif(btrim(p_note), ''), 'Rs ' || to_char(v_req.requested_fare_paise / 100.0, 'FM99,99,99,990')),
    v_link);
end;
$$;

create or replace function public.ops_withdraw_offer(p_offer uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_o public.booking_offers;
begin
  select * into v_o from public.booking_offers where id = p_offer;
  if not found or not app.has_permission(v_o.client_account_id, 'dispatch.edit') then
    raise exception 'Offer not found' using errcode = '42501';
  end if;
  if v_o.status not in ('pending', 'countered') then
    raise exception 'This offer is already %', v_o.status using errcode = '23514', hint = 'invalid_state';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'Give a reason (at least 5 characters)' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  update public.booking_offers set status = 'withdrawn', decline_reason = btrim(p_reason) where id = p_offer;
end;
$$;
revoke all on function public.ops_withdraw_offer(uuid, text) from public, anon;
grant execute on function public.ops_withdraw_offer(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Assignment.
-- ---------------------------------------------------------------------------
/** Trucks and drivers of the booking's transporter, each with whether it can be used and why not. */
create or replace function public.ops_assignable(p_booking uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_day date;
begin
  select * into v_b from public.bookings where id = p_booking;
  if not found or not app.has_permission(v_b.client_account_id, 'dispatch.view') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  if v_b.transporter_id is null then
    return jsonb_build_object('trucks', '[]'::jsonb, 'drivers', '[]'::jsonb);
  end if;
  v_day := (v_b.pickup_window_start at time zone 'Asia/Kolkata')::date;
  return jsonb_build_object(
    'trucks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', t.id, 'vehicle_number', t.vehicle_number, 'truck_type_slug', t.truck_type_slug, 'status', t.status,
        'ok', t.truck_type_slug = v_b.truck_type_slug and app.truck_is_dispatchable(t.id, v_day)
              and (t.status = 'available' or t.id = v_b.truck_id),
        'reason', case when t.truck_type_slug <> v_b.truck_type_slug then 'Different truck type'
                       when not app.truck_is_dispatchable(t.id, v_day) then coalesce(t.blocked_reason, 'Documents not valid on the pickup date')
                       when t.status <> 'available' and t.id is distinct from v_b.truck_id then 'Not available (' || t.status || ')'
                       end)
        order by (t.truck_type_slug = v_b.truck_type_slug) desc, t.vehicle_number)
      from public.trucks t where t.transporter_id = v_b.transporter_id), '[]'::jsonb),
    'drivers', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'name', d.name, 'phone_masked', d.phone_masked, 'languages', d.languages,
        'licence_expiry', d.licence_expiry,
        'ok', d.status = 'active' and coalesce(d.licence_expiry, '-infinity') >= v_day,
        'reason', case when d.status <> 'active' then 'Driver ' || d.status
                       when coalesce(d.licence_expiry, '-infinity') < v_day then 'Licence not valid on the pickup date' end)
        order by d.name)
      from public.drivers d where d.transporter_id = v_b.transporter_id), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.ops_assignable(uuid) from public, anon;
grant execute on function public.ops_assignable(uuid) to authenticated;

create or replace function app.check_driver(p_booking public.bookings, p_driver uuid)
returns public.drivers
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_d public.drivers;
begin
  select * into v_d from public.drivers where id = p_driver;
  if not found or v_d.transporter_id is distinct from p_booking.transporter_id then
    raise exception 'The driver must belong to the assigned transporter' using errcode = '23514', hint = 'invalid_driver';
  end if;
  if v_d.status <> 'active'
     or coalesce(v_d.licence_expiry, '-infinity') < (p_booking.pickup_window_start at time zone 'Asia/Kolkata')::date then
    raise exception 'This driver can''t be assigned (inactive or licence not valid on the pickup date)'
      using errcode = '23514', hint = 'invalid_driver';
  end if;
  return v_d;
end;
$$;

/** Queues the shipper and driver confirmations for an assignment (sent by the phase 7 hub). */
create or replace function app.queue_assignment_messages(p_booking uuid, p_template_suffix text, p_staff uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_t public.trucks;
  v_d public.drivers;
  v_r record;
  v_eta timestamptz;
begin
  select * into v_b from public.bookings where id = p_booking;
  select * into v_t from public.trucks where id = v_b.truck_id;
  select * into v_d from public.drivers where id = v_b.driver_id;
  select * into v_r from app.booking_route(p_booking);
  v_eta := (select tr.eta from public.trips tr where tr.booking_id = p_booking);

  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id,
    staff_id, summary, disposition, delivery_status)
  values (v_b.client_account_id, 'whatsapp', 'outbound', 'shipper', v_b.shipper_id, p_booking, p_staff,
    'Truck ' || v_t.vehicle_number || ', driver ' || v_d.name || ' (' || coalesce(v_d.phone_masked, '') || ')' ||
      coalesce(', ETA ' || to_char(v_eta at time zone 'Asia/Kolkata', 'DD Mon HH12:MI am'), '') || ' for ' || v_b.ref,
    'template:truck_' || p_template_suffix || ':' ||
      coalesce((select s.preferred_language from public.shippers s where s.id = v_b.shipper_id), 'en'),
    'queued');

  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id,
    staff_id, summary, disposition, delivery_status)
  values (v_b.client_account_id, 'whatsapp', 'outbound', 'driver', v_d.id, p_booking, p_staff,
    'Pickup ' || v_b.ref || ': ' || coalesce(v_r.pickup_address, v_r.from_city, '') ||
      coalesce(' (https://www.google.com/maps/search/?api=1&query=' || v_r.from_lat || ',' || v_r.from_lng || ')', '') ||
      coalesce(', contact ' || v_r.pickup_contact, '') ||
      ', ' || to_char(v_b.pickup_window_start at time zone 'Asia/Kolkata', 'DD Mon HH12:MI am') ||
      coalesce('. ' || nullif(btrim(v_b.instructions), ''), ''),
    'template:driver_' || p_template_suffix || ':' || coalesce(v_d.languages[1], 'en'),
    'queued');
end;
$$;

/** Confirms truck and driver for an accepted booking; creates the trip and queues confirmations. */
create or replace function public.ops_assign_truck(p_booking uuid, p_truck uuid, p_driver uuid, p_eta timestamptz default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_t public.trucks;
  v_me uuid;
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or not app.has_permission(v_b.client_account_id, 'dispatch.edit') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  if v_b.status <> 'accepted' then
    raise exception 'Assign a truck once a transporter has accepted (booking is %)', v_b.status
      using errcode = '23514', hint = 'invalid_state';
  end if;
  select * into v_t from public.trucks where id = p_truck;
  if not found or v_t.transporter_id is distinct from v_b.transporter_id then
    raise exception 'The truck must belong to the transporter who accepted' using errcode = '23514', hint = 'invalid_truck';
  end if;
  if v_t.truck_type_slug <> v_b.truck_type_slug then
    raise exception 'The booking needs a % truck', v_b.truck_type_slug using errcode = '23514', hint = 'invalid_truck';
  end if;
  if v_t.status <> 'available' then
    raise exception 'This truck is % right now', v_t.status using errcode = '23514', hint = 'invalid_truck';
  end if;
  perform app.check_driver(v_b, p_driver);
  v_me := app.my_staff_id(v_b.client_account_id);

  -- The transition checks the truck's documents on the pickup date.
  perform public.ops_transition_booking(p_booking, 'assigned', null,
    jsonb_build_object('truck_id', p_truck, 'driver_id', p_driver));
  perform set_config('app.reason', 'Truck assigned', true);
  update public.bookings set assigned_at = now() where id = p_booking;
  update public.trucks set status = 'on_trip' where id = p_truck;
  insert into public.trips (client_account_id, booking_id, truck_id, driver_id, eta, created_by)
  values (v_b.client_account_id, p_booking, p_truck, p_driver, p_eta, auth.uid())
  on conflict (booking_id) do update set truck_id = excluded.truck_id, driver_id = excluded.driver_id,
    eta = coalesce(excluded.eta, public.trips.eta);
  perform app.queue_assignment_messages(p_booking, 'assigned', v_me);
end;
$$;
revoke all on function public.ops_assign_truck(uuid, uuid, uuid, timestamptz) from public, anon;
grant execute on function public.ops_assign_truck(uuid, uuid, uuid, timestamptz) to authenticated;

/** Changes truck and/or driver after assignment, with a reason; everyone is told. */
create or replace function public.ops_change_assignment(p_booking uuid, p_truck uuid, p_driver uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_t public.trucks;
  v_me uuid;
  v_old_truck uuid;
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or not app.has_permission(v_b.client_account_id, 'dispatch.edit') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  if v_b.status not in ('assigned', 'reached_pickup') then
    raise exception 'The truck can be changed only before loading (booking is %)', v_b.status
      using errcode = '23514', hint = 'invalid_state';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'Give a reason (at least 5 characters)' using errcode = 'P0001', hint = 'reason_required';
  end if;
  if p_truck is distinct from v_b.truck_id then
    select * into v_t from public.trucks where id = p_truck;
    if not found or v_t.transporter_id is distinct from v_b.transporter_id or v_t.truck_type_slug <> v_b.truck_type_slug
       or v_t.status <> 'available' then
      raise exception 'Pick an available % truck of the same transporter', v_b.truck_type_slug
        using errcode = '23514', hint = 'invalid_truck';
    end if;
  end if;
  perform app.check_driver(v_b, p_driver);
  v_me := app.my_staff_id(v_b.client_account_id);
  v_old_truck := v_b.truck_id;

  perform set_config('app.reason', btrim(p_reason), true);
  -- bookings_truck_guard checks the new truck's documents.
  update public.bookings set truck_id = p_truck, driver_id = p_driver where id = p_booking;
  if p_truck is distinct from v_old_truck then
    update public.trucks set status = 'available' where id = v_old_truck and status = 'on_trip';
    update public.trucks set status = 'on_trip' where id = p_truck;
  end if;
  update public.trips set truck_id = p_truck, driver_id = p_driver where booking_id = p_booking;
  perform app.queue_assignment_messages(p_booking, 'changed', v_me);
end;
$$;
revoke all on function public.ops_change_assignment(uuid, uuid, uuid, text) from public, anon;
grant execute on function public.ops_change_assignment(uuid, uuid, uuid, text) to authenticated;

/** A cancelled booking frees its truck (unless another live booking holds it). */
create or replace function app.release_truck_on_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' and old.truck_id is not null then
    update public.trucks set status = 'available'
    where id = old.truck_id and status = 'on_trip'
      and not exists (select 1 from public.bookings b where b.truck_id = old.truck_id and b.id <> new.id
        and b.status in ('assigned', 'reached_pickup', 'loading', 'in_transit', 'reached_drop', 'unloading'));
  end if;
  return new;
end;
$$;
create trigger bookings_release_truck after update of status on public.bookings
  for each row execute function app.release_truck_on_cancel();

-- ---------------------------------------------------------------------------
-- 6. Sweep: expiry, auto-cascade, escalation.
-- ---------------------------------------------------------------------------
create or replace function app.run_dispatch_sweep()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_expired integer := 0;
  v_cascaded integer := 0;
  v_escalated integer := 0;
  v_b public.bookings;
  v_next uuid[];
  v_rate bigint;
  v_lead record;
begin
  perform set_config('app.reason', 'Offer expired (no answer in time)', true);
  with x as (
    update public.booking_offers set status = 'expired'
    where status = 'pending' and expires_at < now()
    returning 1
  ) select count(*) into v_expired from x;

  -- Auto-cascade: offered bookings with nothing open get the next batch.
  for v_b in
    select b.* from public.bookings b
    where b.status = 'offered' and b.auto_cascade
      and not exists (select 1 from public.booking_offers o where o.booking_id = b.id and o.status in ('pending', 'countered'))
  loop
    select array_agg(c.transporter_id) into v_next from (
      select c.transporter_id from app.dispatch_candidates(v_b.id, 100) c
      where not exists (select 1 from public.booking_offers o where o.booking_id = v_b.id and o.transporter_id = c.transporter_id)
      order by c.score desc
      limit app.setting_num(v_b.client_account_id, 'offer_batch_size', 3)::int
    ) c;
    v_rate := (select o.offered_rate_paise from public.booking_offers o where o.booking_id = v_b.id
               order by o.created_at desc limit 1);
    if v_next is not null and v_rate is not null then
      perform set_config('app.reason', 'Auto-cascade: next batch', true);
      v_cascaded := v_cascaded + app.create_offers(v_b, v_next, v_rate, 'whatsapp',
        coalesce((select max(o.batch) from public.booking_offers o where o.booking_id = v_b.id), 0) + 1, null);
    end if;
  end loop;

  -- Escalation: pickup close and no truck yet.
  for v_b in
    select b.* from public.bookings b
    where b.status in ('confirmed', 'offered', 'accepted') and b.escalated_at is null
      and b.pickup_window_start > now() - interval '12 hours'
      and b.pickup_window_start < now() + make_interval(hours =>
        app.setting_num(b.client_account_id, 'escalate_unassigned_hours', 4)::int)
  loop
    for v_lead in
      select s.id from public.staff s
      where s.client_account_id = v_b.client_account_id and s.active
        and app.role_has_permission(s.role_id, 'dispatch.approve')
    loop
      insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
      values (v_b.client_account_id, v_lead.id, 'sla_breach', 'No truck yet: ' || v_b.ref,
        'Pickup ' || to_char(v_b.pickup_window_start at time zone 'Asia/Kolkata', 'DD Mon HH12:MI am') ||
          ', booking is ' || v_b.status,
        '/dispatch?booking=' || v_b.id);
    end loop;
    perform set_config('app.reason', 'Escalated: pickup close, no truck', true);
    update public.bookings set escalated_at = now() where id = v_b.id;
    v_escalated := v_escalated + 1;
  end loop;

  return jsonb_build_object('expired', v_expired, 'cascaded', v_cascaded, 'escalated', v_escalated);
end;
$$;
revoke all on function app.run_dispatch_sweep() from public, anon, authenticated;

select cron.schedule('ops-dispatch-sweep', '* * * * *', 'select app.run_dispatch_sweep()');

-- ---------------------------------------------------------------------------
-- 7. Metrics for reporting.
-- ---------------------------------------------------------------------------
/** Time to assign (confirmed to truck assigned) and offers per assignment, by day (IST). */
create or replace function public.ops_dispatch_metrics(p_account uuid, p_from date, p_to date)
returns table (day date, assigned integer, avg_minutes_to_assign numeric, avg_offers_per_assignment numeric,
  avg_margin_pct numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.has_permission(p_account, 'dispatch.view') and not app.has_permission(p_account, 'reports.view') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  return query
  select (b.assigned_at at time zone 'Asia/Kolkata')::date, count(*)::int,
    round(avg(extract(epoch from b.assigned_at - b.created_at) / 60)::numeric, 1),
    round(avg((select count(*) from public.booking_offers o where o.booking_id = b.id))::numeric, 1),
    round(avg(100.0 * b.margin_paise / nullif(b.shipper_fare_paise, 0))::numeric, 1)
  from public.bookings b
  where b.client_account_id = p_account and b.assigned_at is not null
    and (b.assigned_at at time zone 'Asia/Kolkata')::date between p_from and p_to
  group by 1 order by 1;
end;
$$;
revoke all on function public.ops_dispatch_metrics(uuid, date, date) from public, anon;
grant execute on function public.ops_dispatch_metrics(uuid, date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. WhatsApp templates (drafts, approved by the client before Meta).
-- ---------------------------------------------------------------------------
insert into public.message_templates (client_account_id, key, channel, language, body, variables, status)
select a.id, t.key, 'whatsapp', t.lang, t.body, t.vars, 'draft'
from public.client_accounts a
cross join (values
  ('load_offer', 'en', 'TruckBuck load {{ref}}: {{route}}, {{truck}}, pickup {{pickup}}. Rate Rs {{rate}}. Reply ACCEPT or DECLINE.', array['ref', 'route', 'truck', 'pickup', 'rate']),
  ('load_offer', 'hi', 'TruckBuck लोड {{ref}}: {{route}}, {{truck}}, पिकअप {{pickup}}। रेट Rs {{rate}}। ACCEPT या DECLINE लिखें।', array['ref', 'route', 'truck', 'pickup', 'rate']),
  ('load_offer', 'ta', 'TruckBuck லோடு {{ref}}: {{route}}, {{truck}}, பிக்அப் {{pickup}}. கட்டணம் Rs {{rate}}. ACCEPT அல்லது DECLINE என பதிலளிக்கவும்.', array['ref', 'route', 'truck', 'pickup', 'rate']),
  ('load_taken', 'en', 'TruckBuck load {{ref}} is already assigned. Thank you, we will send the next one soon.', array['ref']),
  ('load_taken', 'hi', 'TruckBuck लोड {{ref}} पहले ही दे दिया गया है। धन्यवाद, अगला लोड जल्द भेजेंगे।', array['ref']),
  ('load_taken', 'ta', 'TruckBuck லோடு {{ref}} ஏற்கனவே ஒதுக்கப்பட்டது. நன்றி, அடுத்ததை விரைவில் அனுப்புவோம்.', array['ref']),
  ('truck_assigned', 'en', 'Your TruckBuck booking {{ref}}: truck {{vehicle}}, driver {{driver}} ({{driver_phone}}), ETA {{eta}}.', array['ref', 'vehicle', 'driver', 'driver_phone', 'eta']),
  ('truck_assigned', 'hi', 'आपकी TruckBuck बुकिंग {{ref}}: ट्रक {{vehicle}}, ड्राइवर {{driver}} ({{driver_phone}}), ETA {{eta}}।', array['ref', 'vehicle', 'driver', 'driver_phone', 'eta']),
  ('truck_assigned', 'ta', 'உங்கள் TruckBuck பதிவு {{ref}}: லாரி {{vehicle}}, ஓட்டுநர் {{driver}} ({{driver_phone}}), வருகை {{eta}}.', array['ref', 'vehicle', 'driver', 'driver_phone', 'eta']),
  ('truck_changed', 'en', 'Change for TruckBuck booking {{ref}}: truck {{vehicle}}, driver {{driver}} ({{driver_phone}}).', array['ref', 'vehicle', 'driver', 'driver_phone']),
  ('truck_changed', 'hi', 'TruckBuck बुकिंग {{ref}} में बदलाव: ट्रक {{vehicle}}, ड्राइवर {{driver}} ({{driver_phone}})।', array['ref', 'vehicle', 'driver', 'driver_phone']),
  ('truck_changed', 'ta', 'TruckBuck பதிவு {{ref}} மாற்றம்: லாரி {{vehicle}}, ஓட்டுநர் {{driver}} ({{driver_phone}}).', array['ref', 'vehicle', 'driver', 'driver_phone']),
  ('driver_assigned', 'en', 'TruckBuck pickup {{ref}} at {{pickup_time}}: {{address}} {{map_link}}. Contact {{contact}}. {{instructions}}', array['ref', 'pickup_time', 'address', 'map_link', 'contact', 'instructions']),
  ('driver_assigned', 'hi', 'TruckBuck पिकअप {{ref}}, {{pickup_time}}: {{address}} {{map_link}}। संपर्क {{contact}}। {{instructions}}', array['ref', 'pickup_time', 'address', 'map_link', 'contact', 'instructions']),
  ('driver_assigned', 'ta', 'TruckBuck பிக்அப் {{ref}}, {{pickup_time}}: {{address}} {{map_link}}. தொடர்பு {{contact}}. {{instructions}}', array['ref', 'pickup_time', 'address', 'map_link', 'contact', 'instructions']),
  ('driver_changed', 'en', 'TruckBuck trip {{ref}} has changed: pickup {{pickup_time}} at {{address}} {{map_link}}.', array['ref', 'pickup_time', 'address', 'map_link']),
  ('driver_changed', 'hi', 'TruckBuck ट्रिप {{ref}} बदली गई: पिकअप {{pickup_time}}, {{address}} {{map_link}}।', array['ref', 'pickup_time', 'address', 'map_link']),
  ('driver_changed', 'ta', 'TruckBuck பயணம் {{ref}} மாற்றப்பட்டது: பிக்அப் {{pickup_time}}, {{address}} {{map_link}}.', array['ref', 'pickup_time', 'address', 'map_link'])
) as t (key, lang, body, vars)
on conflict (client_account_id, key, channel, language) do nothing;
