-- FR8 parity phase 3: shipper login and web booking (apps/portal).
--
-- Identity. Customers sign in with mobile + OTP (Supabase Auth). Their profile
-- is the mobile app's (public.mobile_profiles, written by mobile_complete_sign_up),
-- so one phone number is one customer on the web and in the app. Those mobile_*
-- objects are owned by the mobile project and are NOT created here: this file
-- only reads them, at run time, inside functions. Apply the mobile project's
-- schema first on any database this runs on.
--
--   1. Staff-only reference tables. Until now every signed-in user was staff,
--      so seven reference tables were readable by anyone signed in. They now
--      need an active staff row (app.is_any_staff()).
--   2. portal_memberships: a customer login -> the console shipper they book as.
--      Customers never read console tables. They use the portal_* functions,
--      which check the membership, refuse staff logins, and never return
--      transporter cost, margin, target cost or transporter details.
--   3. Booking state 'requested' (desk: shipper, 30 minutes). An agent moves it
--      to 'confirmed' (bookings.edit) and normal dispatch runs; or cancels it.
--      The customer may cancel it free while it is still 'requested'.
--   4. Truck check: when a truck is assigned to a portal booking, the customer
--      has 30 minutes (setting portal_truck_check_minutes) to confirm it or ask
--      for a change. No answer counts as accepted.
--   5. Prices: the portal-booking Edge Function prices the trip with the
--      website's code (laneRate) and creates the booking through
--      portal_create_booking_as (service role only). A price is flagged sample
--      when the rate card or the lane's trips are sample data.
-- Rollback: supabase/rollbacks/20261222090000_portal_shipper_booking.down.sql

-- ---------------------------------------------------------------------------
-- 1. Staff-only reference tables.
-- ---------------------------------------------------------------------------
/** True when the caller is active staff in any active account. */
create or replace function app.is_any_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.staff s
    join public.client_accounts a on a.id = s.client_account_id and a.active
    where s.user_id = (select auth.uid()) and s.active
  )
$$;
revoke all on function app.is_any_staff() from public;
grant execute on function app.is_any_staff() to authenticated, service_role;

alter policy "staff read booking states" on public.booking_states using ((select app.is_any_staff()));
alter policy "staff read booking transitions" on public.booking_transitions using ((select app.is_any_staff()));
alter policy "document_types_read" on public.document_types using ((select app.is_any_staff()));
alter policy "staff read exception playbooks" on public.exception_playbooks using ((select app.is_any_staff()));
alter policy "staff read finance accounts" on public.finance_accounts using ((select app.is_any_staff()));
alter policy "staff read gst states" on public.gst_states using ((select app.is_any_staff()));
alter policy "staff read the permission catalogue" on public.permissions using ((select app.is_any_staff()));

-- ---------------------------------------------------------------------------
-- 2. Customer memberships.
-- ---------------------------------------------------------------------------
create table public.portal_memberships (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  user_id            uuid not null references auth.users (id) on delete cascade,
  shipper_id         uuid not null,
  role               text not null default 'owner' check (role in ('owner', 'booker', 'accounts')),
  active             boolean not null default true,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  unique (user_id, shipper_id),
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id)
);
-- Phase 3: one company per login. Team users (Phase 5) relax this.
create unique index portal_memberships_one_active_idx on public.portal_memberships (user_id) where active;
create index portal_memberships_shipper_idx on public.portal_memberships (shipper_id);
comment on table public.portal_memberships is
  'Customer login -> console shipper. Written only by portal_register_shipper. Customers never read it directly.';

create trigger portal_memberships_stamp before insert or update on public.portal_memberships
  for each row execute function app.stamp();
alter table public.portal_memberships enable row level security;
revoke all on public.portal_memberships from anon, authenticated;
grant select on public.portal_memberships to authenticated;
grant all on public.portal_memberships to service_role;
create policy "staff read portal memberships" on public.portal_memberships
  for select to authenticated using (app.has_permission(client_account_id, 'shippers.view'));

-- Portal settings (editable without a deploy).
insert into public.site_config (key, value, note) values (
  'portal',
  '{"allow_sample_lane_rates": false, "max_open_requests": 10, "max_requests_per_day": 20}'::jsonb,
  'Customer portal: use sample lane trips for prices (staging only), and request limits per company.'
) on conflict (key) do nothing;

create or replace function app.portal_setting(p_key text, p_default integer)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select (c.value ->> p_key)::integer from public.site_config c where c.key = 'portal'), p_default)
$$;
revoke all on function app.portal_setting(text, integer) from public, anon, authenticated;

/**
 * The caller's active membership. Refuses staff logins and anyone without a
 * phone sign-up, so a staff session can never act as a customer.
 */
create or replace function app.portal_member()
returns public.portal_memberships
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.portal_memberships;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first' using errcode = '42501', hint = 'not_signed_in';
  end if;
  if app.is_any_staff() then
    raise exception 'Staff accounts cannot use the customer portal' using errcode = '42501', hint = 'staff_account';
  end if;
  select m.* into v from public.portal_memberships m
  join public.client_accounts a on a.id = m.client_account_id and a.active
  where m.user_id = (select auth.uid()) and m.active;
  if not found then
    raise exception 'Finish signing up first' using errcode = '42501', hint = 'not_registered';
  end if;
  return v;
end;
$$;
revoke all on function app.portal_member() from public, anon;
grant execute on function app.portal_member() to authenticated, service_role;

/** Signed-in phone number (E.164), or null. */
create or replace function app.portal_phone()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when nullif(u.phone, '') is null then null
    when left(u.phone, 1) = '+' then u.phone else '+' || u.phone end
  from auth.users u where u.id = (select auth.uid())
$$;
revoke all on function app.portal_phone() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Booking changes.
-- ---------------------------------------------------------------------------
insert into public.booking_states (key, label, seq, desk, sla_minutes, is_terminal)
values ('requested', 'Requested online', 5, 'shipper', 30, false);
insert into public.booking_transitions (from_state, to_state, permission_key, required_fields, requires_reason) values
  ('requested', 'confirmed', 'bookings.edit', '{}', false),
  ('requested', 'cancelled', 'bookings.edit', '{}', true);

alter table public.bookings drop constraint bookings_confirmed_via_check;
alter table public.bookings add constraint bookings_confirmed_via_check
  check (confirmed_via is null or confirmed_via in ('call', 'whatsapp', 'link', 'portal'));

alter table public.bookings
  add column requested_by        uuid references auth.users (id) on delete set null,
  add column owner_staff_id      uuid references public.staff (id) on delete set null,
  add column payment_option      text check (payment_option is null or payment_option in ('after_loading', 'on_delivery')),
  add column price_basis         text check (price_basis is null or price_basis in ('contract', 'market', 'estimate')),
  add column price_is_sample     boolean not null default false,
  add column truck_check_due_at  timestamptz,
  add column truck_check         text check (truck_check is null or truck_check in ('confirmed', 'change_requested')),
  add column truck_check_at      timestamptz,
  add column truck_check_note    text check (truck_check_note is null or char_length(truck_check_note) <= 500);
create index bookings_requested_by_idx on public.bookings (requested_by, created_at desc) where requested_by is not null;
comment on column public.bookings.requested_by is 'The customer login that requested this booking on the portal.';
comment on column public.bookings.price_is_sample is 'The fare came from a sample rate card or sample trips: not a real price.';
-- Staff read them; only the portal_* functions and triggers write them.
grant select (requested_by, owner_staff_id, payment_option, price_basis, price_is_sample,
  truck_check_due_at, truck_check, truck_check_at, truck_check_note) on public.bookings to authenticated;
revoke insert (requested_by, owner_staff_id, payment_option, price_basis, price_is_sample,
  truck_check_due_at, truck_check, truck_check_at, truck_check_note) on public.bookings from authenticated;
revoke update (requested_by, owner_staff_id, payment_option, price_basis, price_is_sample,
  truck_check_due_at, truck_check, truck_check_at, truck_check_note) on public.bookings from authenticated;

/**
 * Portal bookings: the agent who confirms an unowned request becomes its owner
 * (the named agent the customer sees), and a truck assigned (or changed) opens
 * the customer's truck check.
 */
create or replace function app.bookings_truck_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'requested' and new.status = 'confirmed' and new.owner_staff_id is null then
    new.owner_staff_id := app.my_staff_id(new.client_account_id);
  end if;
  if new.requested_by is not null and new.status in ('assigned', 'reached_pickup')
    and ((new.status = 'assigned' and old.status is distinct from 'assigned')
         or new.truck_id is distinct from old.truck_id) then
    new.truck_check_due_at := now() + make_interval(mins =>
      app.setting_num(new.client_account_id, 'portal_truck_check_minutes', 30)::int);
    new.truck_check := null;
    new.truck_check_at := null;
    new.truck_check_note := null;
  end if;
  return new;
end;
$$;
revoke all on function app.bookings_truck_check() from public;
create trigger bookings_truck_check before update on public.bookings
  for each row execute function app.bookings_truck_check();

/** Least recently given an available shipper-desk agent, or null (team queue). */
create or replace function app.pick_shipper_agent(p_account uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.id
  from public.staff s
  join public.roles r on r.id = s.role_id and r.key = 'shipper_agent'
  join public.agent_presence p on p.staff_id = s.id and p.status = 'available'
  where s.client_account_id = p_account and s.active
  order by greatest(
      (select max(b.created_at) from public.bookings b where b.owner_staff_id = s.id),
      (select max(e.created_at) from public.enquiries e where e.assigned_to = s.id)) asc nulls first,
    s.id
  limit 1
$$;
revoke all on function app.pick_shipper_agent(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Customer functions. Every one starts from app.portal_member() (or, for
--    sign-up, a phone login that is not staff).
-- ---------------------------------------------------------------------------
/** The signed-in customer: profile, company, and what to do next. */
create or replace function public.portal_me()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile jsonb;
  v_company jsonb;
begin
  if v_uid is null then
    raise exception 'Sign in first' using errcode = '42501', hint = 'not_signed_in';
  end if;
  if app.is_any_staff() then
    raise exception 'Staff accounts cannot use the customer portal' using errcode = '42501', hint = 'staff_account';
  end if;
  select jsonb_build_object('full_name', p.full_name, 'roles', to_jsonb(p.roles), 'status', p.status,
      'phone_masked', app.mask_phone(p.phone_e164))
    into v_profile
  from public.mobile_profiles p where p.user_id = v_uid;
  select jsonb_build_object('name', s.name, 'gstin', s.gstin, 'city', s.billing_address ->> 'city',
      'ref', s.ref, 'role', m.role)
    into v_company
  from public.portal_memberships m
  join public.shippers s on s.id = m.shipper_id
  where m.user_id = v_uid and m.active;
  return jsonb_build_object(
    'phone_masked', app.mask_phone(app.portal_phone()),
    'profile', v_profile,
    'company', v_company,
    'next', case
      when v_profile is null then 'sign_up'
      when v_profile ->> 'status' <> 'active' then 'blocked'
      when v_company is not null then 'ready'
      when v_profile -> 'roles' ? 'shipper' then 'company'
      else 'truck_owner'
    end);
end;
$$;
revoke all on function public.portal_me() from public, anon;
grant execute on function public.portal_me() to authenticated;

/**
 * Creates the console shipper for a signed-up customer (role shipper) and links
 * the login to it. A phone already on another shipper is not linked to that
 * shipper (it could belong to a different company): the new shipper is tagged
 * portal_phone_match so an agent can merge them.
 */
create or replace function public.portal_register_shipper(p_company text, p_city text, p_gstin text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_account uuid := app.default_client_account_id();
  v_profile public.mobile_profiles;
  v_phone text := app.portal_phone();
  v_name text := btrim(coalesce(p_company, ''));
  v_city text := btrim(coalesce(p_city, ''));
  v_gstin text := nullif(upper(regexp_replace(coalesce(p_gstin, ''), '\s', '', 'g')), '');
  v_shipper uuid;
  v_match boolean;
begin
  if v_uid is null or v_phone is null then
    raise exception 'Sign in with your mobile number first' using errcode = '42501', hint = 'not_signed_in';
  end if;
  if app.is_any_staff() then
    raise exception 'Staff accounts cannot use the customer portal' using errcode = '42501', hint = 'staff_account';
  end if;
  select * into v_profile from public.mobile_profiles where user_id = v_uid;
  if not found or not ('shipper' = any (v_profile.roles)) then
    raise exception 'Choose "I book trucks" first' using errcode = '42501', hint = 'not_signed_up';
  end if;
  if v_profile.status <> 'active' then
    raise exception 'This account is not active' using errcode = '42501', hint = 'blocked';
  end if;
  if exists (select 1 from public.portal_memberships where user_id = v_uid and active) then
    return public.portal_me();
  end if;
  if char_length(v_name) not between 2 and 160 then
    raise exception 'Enter your company or trading name' using errcode = '22023', hint = 'invalid_company';
  end if;
  if char_length(v_city) not between 2 and 80 then
    raise exception 'Enter your city' using errcode = '22023', hint = 'invalid_city';
  end if;
  if v_gstin is not null and not app.is_valid_gstin(v_gstin) then
    raise exception 'That GSTIN is not valid' using errcode = '22023', hint = 'invalid_gstin';
  end if;
  if v_gstin is not null and exists (select 1 from public.shippers s
      where s.client_account_id = v_account and upper(s.gstin) = v_gstin) then
    -- Never attach to an existing company by GSTIN alone: an agent links them.
    raise exception 'This GSTIN is already registered. Call us and we will add you to it.'
      using errcode = '23505', hint = 'gstin_taken';
  end if;
  v_match := exists (select 1 from public.shipper_contacts c
    where c.client_account_id = v_account and c.phone_e164 = v_phone);

  perform set_config('app.reason', 'Signed up on the customer portal', true);
  insert into public.shippers (client_account_id, name, gstin, billing_address, tags, notes)
  values (v_account, v_name, v_gstin, jsonb_build_object('city', v_city),
    case when v_match then array['portal', 'portal_phone_match'] else array['portal'] end,
    case when v_match then 'Signed up on the portal with a phone already on another shipper: check and merge.' end)
  returning id into v_shipper;
  if not v_match then
    insert into public.shipper_contacts (client_account_id, shipper_id, name, phone_e164, is_primary, preferred_language)
    values (v_account, v_shipper, v_profile.full_name, v_phone, true,
      case when v_profile.preferred_language in ('en', 'hi', 'ta') then v_profile.preferred_language else 'en' end);
  end if;
  insert into public.portal_memberships (client_account_id, user_id, shipper_id, role)
  values (v_account, v_uid, v_shipper, 'owner');
  return public.portal_me();
end;
$$;
revoke all on function public.portal_register_shipper(text, text, text) from public, anon;
grant execute on function public.portal_register_shipper(text, text, text) to authenticated;

/**
 * What the portal-booking function prices from, read as the customer: the
 * public rate card, the lane's trip summary and the city-to-city distance the
 * website's lane page uses. Nothing about cost or margin.
 */
create or replace function public.portal_quote_inputs(p_truck text, p_from text, p_to text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member public.portal_memberships := app.portal_member();
  v_card jsonb;
  v_truck public.truck_types;
  v_from public.service_areas;
  v_to public.service_areas;
begin
  select * into v_truck from public.truck_types t where t.slug = p_truck and t.active;
  if not found then
    raise exception 'Choose a truck' using errcode = '22023', hint = 'invalid_truck';
  end if;
  select * into v_from from public.service_areas s where s.slug = p_from and s.active;
  select * into v_to from public.service_areas s where s.slug = p_to and s.active;
  if v_from.slug is null or v_to.slug is null or v_from.slug = v_to.slug then
    raise exception 'Choose two different cities we serve' using errcode = '22023', hint = 'invalid_route';
  end if;
  select to_jsonb(r) into v_card from public.rate_cards r
  where r.truck_type_slug = p_truck and r.active
  order by r.is_sample -- a real card wins over the sample one
  limit 1;
  return jsonb_build_object(
    'client_account_id', v_member.client_account_id,
    'rate_card', v_card,
    'truck', jsonb_build_object('slug', v_truck.slug, 'name', v_truck.name, 'payload_tonnes', v_truck.payload_tonnes),
    'lane', jsonb_build_object(
      -- Sample trips only where the portal setting allows them (staging).
      'stats', app.lane_rate_rows(v_from.slug, v_to.slug,
        coalesce((select (c.value ->> 'allow_sample_lane_rates')::boolean
                  from public.site_config c where c.key = 'portal'), false)) -> p_truck,
      'from', jsonb_build_object('slug', v_from.slug, 'name', v_from.name, 'lat', v_from.lat, 'lng', v_from.lng),
      'to', jsonb_build_object('slug', v_to.slug, 'name', v_to.name, 'lat', v_to.lat, 'lng', v_to.lng),
      'site_distance_km', (select round(d.distance_m / 1000.0, 1) from public.distance_cache d
        where d.origin_id = 'area:' || v_from.slug and d.destination_id = 'area:' || v_to.slug
          and d.fetched_at > now() - interval '30 days')));
end;
$$;
revoke all on function public.portal_quote_inputs(text, text, text) from public, anon;
grant execute on function public.portal_quote_inputs(text, text, text) to authenticated, service_role;

/**
 * Creates a 'requested' booking for the customer p_user. Service role only:
 * the fare in p comes from the portal-booking Edge Function, never the browser.
 * Returns the booking ref.
 */
create or replace function public.portal_create_booking_as(p_user uuid, p jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.portal_memberships;
  v_account uuid;
  v_profile public.mobile_profiles;
  v_phone text;
  v_from public.service_areas;
  v_to public.service_areas;
  v_truck public.truck_types;
  v_date date := nullif(p ->> 'pickup_date', '')::date;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_slot text := coalesce(p ->> 'pickup_slot', 'morning');
  v_start timestamptz;
  v_fare bigint := (p ->> 'fare_paise')::bigint;
  v_weight numeric := nullif(p ->> 'weight_tonnes', '')::numeric;
  v_material text := btrim(coalesce(p ->> 'material', ''));
  v_pickup text := btrim(coalesce(p ->> 'pickup_address', ''));
  v_drop text := btrim(coalesce(p ->> 'drop_address', ''));
  v_contact_name text := nullif(btrim(coalesce(p ->> 'contact_name', '')), '');
  v_contact_phone text := nullif(btrim(coalesce(p ->> 'contact_phone', '')), '');
  v_drop_name text := nullif(btrim(coalesce(p ->> 'drop_contact_name', '')), '');
  v_drop_phone text := nullif(btrim(coalesce(p ->> 'drop_contact_phone', '')), '');
  v_note text := nullif(btrim(coalesce(p ->> 'instructions', '')), '');
  v_quote uuid;
  v_booking uuid;
  v_ref text;
  v_owner uuid;
  v_shipper public.shippers;
  v_contact uuid;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  v_member := app.portal_member();
  v_account := v_member.client_account_id;
  select * into v_profile from public.mobile_profiles where user_id = p_user;
  if not found or v_profile.status <> 'active' then
    raise exception 'This account is not active' using errcode = '42501', hint = 'blocked';
  end if;
  v_phone := app.portal_phone();

  -- Request limits per company.
  if (select count(*) from public.bookings b where b.shipper_id = v_member.shipper_id and b.status = 'requested')
      >= app.portal_setting('max_open_requests', 10) then
    raise exception 'You have too many requests waiting. We will call you about them first.'
      using errcode = '54000', hint = 'too_many_open';
  end if;
  if (select count(*) from public.bookings b where b.requested_by = p_user and b.created_at > now() - interval '1 day')
      >= app.portal_setting('max_requests_per_day', 20) then
    raise exception 'Daily booking limit reached. Call us to book more.' using errcode = '54000', hint = 'too_many_today';
  end if;

  select * into v_truck from public.truck_types t where t.slug = p ->> 'truck_type_slug' and t.active;
  select * into v_from from public.service_areas s where s.slug = p ->> 'from_slug' and s.active;
  select * into v_to from public.service_areas s where s.slug = p ->> 'to_slug' and s.active;
  if v_truck.slug is null then
    raise exception 'Choose a truck' using errcode = '22023', hint = 'invalid_truck';
  end if;
  if v_from.slug is null or v_to.slug is null or v_from.slug = v_to.slug then
    raise exception 'Choose two different cities we serve' using errcode = '22023', hint = 'invalid_route';
  end if;
  if v_fare is null or v_fare <= 0 then
    raise exception 'No price for this trip' using errcode = '22023', hint = 'no_price';
  end if;
  if v_date is null or v_date < v_today or v_date > v_today + 60 then
    raise exception 'Choose a pickup date in the next 60 days' using errcode = '22023', hint = 'invalid_date';
  end if;
  v_start := case v_slot
    when 'morning' then (v_date + time '08:00') at time zone 'Asia/Kolkata'
    when 'afternoon' then (v_date + time '12:00') at time zone 'Asia/Kolkata'
    when 'evening' then (v_date + time '16:00') at time zone 'Asia/Kolkata'
  end;
  if v_start is null then
    raise exception 'Choose a pickup time' using errcode = '22023', hint = 'invalid_slot';
  end if;
  if v_start + interval '4 hours' < now() then
    raise exception 'That pickup time has passed' using errcode = '22023', hint = 'invalid_slot';
  end if;
  if char_length(v_pickup) not between 5 and 300 or char_length(v_drop) not between 5 and 300 then
    raise exception 'Enter the pickup and drop addresses' using errcode = '22023', hint = 'invalid_address';
  end if;
  if char_length(v_material) not between 2 and 80 then
    raise exception 'Say what goods you are sending' using errcode = '22023', hint = 'invalid_material';
  end if;
  if v_weight is null or v_weight <= 0 or v_weight > 60 then
    raise exception 'Enter the weight in tonnes' using errcode = '22023', hint = 'invalid_weight';
  end if;
  if coalesce(p ->> 'payment_option', '') not in ('after_loading', 'on_delivery') then
    raise exception 'Choose how you will pay' using errcode = '22023', hint = 'invalid_payment';
  end if;
  if (v_contact_phone is not null and v_contact_phone !~ '^\+91[6-9][0-9]{9}$')
    or (v_drop_phone is not null and v_drop_phone !~ '^\+91[6-9][0-9]{9}$') then
    raise exception 'Enter a 10-digit Indian mobile number' using errcode = '22023', hint = 'invalid_phone';
  end if;
  if char_length(coalesce(v_note, '')) > 500 then
    raise exception 'Keep instructions under 500 characters' using errcode = '22023', hint = 'invalid_note';
  end if;

  select * into v_shipper from public.shippers where id = v_member.shipper_id;
  select c.id into v_contact from public.shipper_contacts c
  where c.shipper_id = v_member.shipper_id and c.phone_e164 = v_phone limit 1;
  v_owner := app.pick_shipper_agent(v_account);

  perform set_config('app.reason', 'Requested on the customer portal', true);
  insert into public.quotes (client_account_id, shipper_id, truck_type_slug, shipper_fare_paise, suggested_fare_paise,
    transporter_target_paise, rate_card_version, breakdown, gst_pct, distance_km, distance_source,
    pickup_label, drop_label, from_city, to_city, pickup_at, valid_until, status)
  values (v_account, v_member.shipper_id, v_truck.slug, v_fare, v_fare,
    round(v_fare * app.setting_num(v_account, 'target_cost_pct', 88) / 100),
    p ->> 'rate_card_version',
    coalesce(p -> 'breakdown', '{}'::jsonb) || jsonb_build_object('source', 'portal',
      'basis', p ->> 'price_basis', 'is_sample', coalesce((p ->> 'price_is_sample')::boolean, true),
      'distance', 'city_centres'),
    nullif(p ->> 'gst_pct', '')::numeric, nullif(p ->> 'distance_km', '')::numeric, 'approximate',
    v_pickup, v_drop, v_from.name, v_to.name, v_start, now() + interval '24 hours', 'accepted')
  returning id into v_quote;

  perform set_config('app.booking_transition', 'on', true);
  insert into public.bookings (client_account_id, quote_id, shipper_id, shipper_contact_id, truck_type_slug,
    pickup_window_start, pickup_window_end, material, weight_tonnes, instructions, billing_entity,
    payment_terms_days, shipper_fare_paise, status, confirmed_via, requested_by, owner_staff_id,
    payment_option, price_basis, price_is_sample)
  values (v_account, v_quote, v_member.shipper_id, v_contact, v_truck.slug,
    v_start, v_start + interval '4 hours', v_material, v_weight, v_note,
    jsonb_build_object('name', v_shipper.name, 'gstin', v_shipper.gstin),
    0, v_fare, 'requested', 'portal', p_user, v_owner,
    p ->> 'payment_option', p ->> 'price_basis', coalesce((p ->> 'price_is_sample')::boolean, true))
  returning id, ref into v_booking, v_ref;
  perform set_config('app.booking_transition', 'off', true);

  insert into public.booking_stops (client_account_id, booking_id, seq, kind, address, city, lat, lng,
    contact_name, contact_phone_e164)
  values
    (v_account, v_booking, 1, 'pickup', v_pickup, v_from.name, v_from.lat, v_from.lng,
      coalesce(v_contact_name, v_profile.full_name), coalesce(v_contact_phone, v_phone)),
    (v_account, v_booking, 2, 'drop', v_drop, v_to.name, v_to.lat, v_to.lng, v_drop_name, v_drop_phone);

  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id,
    staff_id, summary, disposition)
  values (v_account, 'note', 'inbound', 'shipper', v_member.shipper_id, v_booking, null,
    'Requested on the customer portal' ||
      case when coalesce((p ->> 'price_is_sample')::boolean, true) then ' (sample price)' else '' end,
    'requested');
  if v_owner is not null then
    insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
    values (v_account, v_owner, 'assignment', 'New online booking ' || v_ref,
      v_shipper.name || ': ' || v_from.name || ' to ' || v_to.name || ', ' || v_truck.name
        || '. Call to confirm within 30 minutes.',
      '/bookings/' || v_booking);
  end if;
  return v_ref;
end;
$$;
revoke all on function public.portal_create_booking_as(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.portal_create_booking_as(uuid, jsonb) to service_role;

/** One booking as the customer sees it. Null when it is not theirs. */
create or replace function app.portal_booking_json(p_booking public.bookings)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'ref', p_booking.ref,
    'status', p_booking.status,
    'status_changed_at', p_booking.status_changed_at,
    'created_at', p_booking.created_at,
    'online', p_booking.requested_by is not null,
    'truck_type', jsonb_build_object('slug', t.slug, 'name', t.name),
    'from', jsonb_build_object('slug', fa.slug, 'name', pk.city),
    'to', jsonb_build_object('slug', ta.slug, 'name', dr.city),
    'pickup_address', pk.address,
    'drop_address', dr.address,
    'pickup_contact_name', pk.contact_name,
    'pickup_contact_phone', pk.contact_phone_e164,
    'drop_contact_name', dr.contact_name,
    'drop_contact_phone', dr.contact_phone_e164,
    'pickup_window_start', p_booking.pickup_window_start,
    'pickup_window_end', p_booking.pickup_window_end,
    'material', p_booking.material,
    'weight_tonnes', p_booking.weight_tonnes,
    'instructions', p_booking.instructions,
    'payment_option', p_booking.payment_option,
    'fare_paise', p_booking.shipper_fare_paise,
    'gst_pct', q.gst_pct,
    'price_basis', p_booking.price_basis,
    'price_is_sample', p_booking.price_is_sample,
    'cancellation_charge_paise', p_booking.cancellation_charge_paise,
    'agent', case when st.id is null then null
      else jsonb_build_object('name', split_part(st.full_name, ' ', 1)) end,
    'truck', case when p_booking.status in ('assigned', 'reached_pickup', 'loaded', 'in_transit', 'reached_drop',
        'unloaded', 'pod_collected', 'pod_verified', 'invoiced', 'paid', 'settled', 'closed', 'exception')
        and tr.id is not null
      then jsonb_build_object('vehicle_number', tr.vehicle_number, 'driver', split_part(dv.name, ' ', 1))
      else null end,
    'truck_check', case when p_booking.truck_check_due_at is null then null
      else jsonb_build_object('due_at', p_booking.truck_check_due_at, 'answer', p_booking.truck_check,
        'answered_at', p_booking.truck_check_at,
        'open', p_booking.truck_check is null and p_booking.truck_check_due_at > now()
          and p_booking.status in ('assigned', 'reached_pickup')) end,
    'can_cancel', p_booking.status = 'requested')
  from (select 1) one
  left join public.truck_types t on t.slug = p_booking.truck_type_slug
  left join public.booking_stops pk on pk.booking_id = p_booking.id and pk.kind = 'pickup'
  left join public.booking_stops dr on dr.booking_id = p_booking.id and dr.kind = 'drop'
  left join public.service_areas fa on lower(fa.name) = lower(pk.city)
  left join public.service_areas ta on lower(ta.name) = lower(dr.city)
  left join public.quotes q on q.id = p_booking.quote_id
  left join public.staff st on st.id = p_booking.owner_staff_id
  left join public.trucks tr on tr.id = p_booking.truck_id
  left join public.drivers dv on dv.id = p_booking.driver_id
$$;
revoke all on function app.portal_booking_json(public.bookings) from public, anon, authenticated;

/** The company's bookings, newest first. */
create or replace function public.portal_bookings(p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member public.portal_memberships := app.portal_member();
begin
  return coalesce((
    select jsonb_agg(app.portal_booking_json(b) order by b.created_at desc)
    from (select * from public.bookings b
          where b.shipper_id = v_member.shipper_id and b.client_account_id = v_member.client_account_id
            and b.parent_booking_id is null
          order by b.created_at desc
          limit least(greatest(coalesce(p_limit, 50), 1), 100) offset greatest(coalesce(p_offset, 0), 0)) b
  ), '[]'::jsonb);
end;
$$;
revoke all on function public.portal_bookings(integer, integer) from public, anon;
grant execute on function public.portal_bookings(integer, integer) to authenticated;

create or replace function app.portal_own_booking(p_ref text, p_lock boolean default false)
returns public.bookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member public.portal_memberships := app.portal_member();
  v public.bookings;
begin
  if p_lock then
    select * into v from public.bookings b
    where b.ref = upper(btrim(p_ref)) and b.shipper_id = v_member.shipper_id
      and b.client_account_id = v_member.client_account_id for update;
  else
    select * into v from public.bookings b
    where b.ref = upper(btrim(p_ref)) and b.shipper_id = v_member.shipper_id
      and b.client_account_id = v_member.client_account_id;
  end if;
  if not found then
    raise exception 'Booking not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  return v;
end;
$$;
revoke all on function app.portal_own_booking(text, boolean) from public, anon, authenticated;

create or replace function public.portal_booking(p_ref text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return app.portal_booking_json(app.portal_own_booking(p_ref));
end;
$$;
revoke all on function public.portal_booking(text) from public, anon;
grant execute on function public.portal_booking(text) to authenticated;

/** Free cancellation while the request waits for an agent. */
create or replace function public.portal_cancel_booking(p_ref text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings := app.portal_own_booking(p_ref, true);
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v.status <> 'requested' then
    raise exception 'Your agent has confirmed this booking. Call them to cancel.'
      using errcode = '23514', hint = 'cannot_cancel';
  end if;
  if char_length(v_reason) not between 3 and 300 then
    raise exception 'Tell us why you are cancelling' using errcode = '22023', hint = 'reason_required';
  end if;
  perform set_config('app.reason', 'Cancelled by the customer: ' || v_reason, true);
  perform set_config('app.booking_transition', 'on', true);
  update public.bookings set status = 'cancelled', status_changed_at = now(), sla_due_at = null,
    status_reason = 'Cancelled by the customer: ' || v_reason, cancellation_charge_paise = 0
  where id = v.id;
  perform set_config('app.booking_transition', 'off', true);
  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id,
    summary, disposition)
  values (v.client_account_id, 'note', 'inbound', 'shipper', v.shipper_id, v.id,
    'Cancelled on the customer portal: ' || v_reason, 'cancelled');
  if v.owner_staff_id is not null then
    insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
    values (v.client_account_id, v.owner_staff_id, 'system', 'Online booking ' || v.ref || ' cancelled',
      'The customer cancelled: ' || v_reason, '/bookings/' || v.id);
  end if;
  return public.portal_booking(v.ref);
end;
$$;
revoke all on function public.portal_cancel_booking(text, text) from public, anon;
grant execute on function public.portal_cancel_booking(text, text) to authenticated;

/** The customer accepts the assigned truck, or asks for a change, within the window. */
create or replace function public.portal_answer_truck_check(p_ref text, p_ok boolean, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings := app.portal_own_booking(p_ref, true);
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v.truck_check_due_at is null or v.truck_check is not null
    or v.status not in ('assigned', 'reached_pickup') then
    raise exception 'There is no truck waiting for your answer' using errcode = '23514', hint = 'no_truck_check';
  end if;
  if v.truck_check_due_at <= now() then
    raise exception 'The 30 minutes have passed, so the truck stands. Call your agent to change it.'
      using errcode = '23514', hint = 'truck_check_closed';
  end if;
  if not p_ok and char_length(coalesce(v_note, '')) < 5 then
    raise exception 'Tell us what is wrong with the truck' using errcode = '22023', hint = 'reason_required';
  end if;
  if char_length(coalesce(v_note, '')) > 500 then
    raise exception 'Keep it under 500 characters' using errcode = '22023', hint = 'invalid_note';
  end if;
  perform set_config('app.reason', case when p_ok then 'Customer accepted the truck'
    else 'Customer asked for another truck' end, true);
  update public.bookings set truck_check = case when p_ok then 'confirmed' else 'change_requested' end,
    truck_check_at = now(), truck_check_note = v_note
  where id = v.id;
  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id,
    summary, disposition)
  values (v.client_account_id, 'note', 'inbound', 'shipper', v.shipper_id, v.id,
    case when p_ok then 'Customer accepted the truck on the portal'
      else 'Customer asked for another truck: ' || v_note end,
    case when p_ok then 'truck_accepted' else 'truck_change_requested' end);
  if not p_ok and v.owner_staff_id is not null then
    insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
    values (v.client_account_id, v.owner_staff_id, 'system', 'Truck change asked on ' || v.ref, v_note,
      '/bookings/' || v.id);
  end if;
  return public.portal_booking(v.ref);
end;
$$;
revoke all on function public.portal_answer_truck_check(text, boolean, text) from public, anon;
grant execute on function public.portal_answer_truck_check(text, boolean, text) to authenticated;

/** Served cities and active trucks, for the booking form. */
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
revoke all on function public.portal_catalogue() from public;
grant execute on function public.portal_catalogue() to anon, authenticated;
