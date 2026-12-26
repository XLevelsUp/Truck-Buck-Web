-- FR8 parity phase 6: the truck owner side of the customer portal (apps/portal).
--
-- A truck owner signs in with mobile + OTP like a customer and picks "I own
-- trucks" (mobile_profiles.roles has 'transporter'). The owner side uses the
-- console's own records, so dispatch, verification, payables and payouts work
-- unchanged:
--
--   1. transporter_portal_access: a login -> the console transporter it acts
--      for. Written by portal_register_transporter (a new owner) or, for a
--      number the team already has on a transporter, granted by staff
--      (ops_grant_owner_access) and claimed by the owner on sign-in. A phone
--      already on a transporter is never linked by itself.
--   2. Fleet and KYC: the owner adds trucks and drivers and uploads papers into
--      the private kyc-documents bucket (signed upload from the trip-documents
--      Edge Function). Each file is a pending document on the verification
--      desk; approval copies expiries onto trucks and drivers as before. Bank
--      details go to finance approval (transporter_bank_accounts). "Send for
--      review" moves the transporter to under_review; staff activate it with
--      the existing rules (PAN approved, a truck with valid papers).
--   3. Load board: open loads (confirmed or offered, no transporter yet, pickup
--      ahead) matched to the owner's truck types and lanes, return loads, and
--      invitations (pending offers). Visible before KYC. The rate shown is the
--      board rate (staff may set it per booking) or the dispatch target cost.
--      Setting load_board (PROVISIONAL): open by default, days ahead shown.
--   4. Accept: the booking row is locked and one accepted offer per booking is
--      a unique index, so two owners can never both win; the rest are
--      withdrawn and told. Needs an active transporter, not blocked for the
--      shipper, with a truck of the type whose papers are valid on pickup day.
--   5. Trip: assign truck and driver (same checks as the console), the LR,
--      signed LR upload, POD upload (source 'owner') into the POD check.
--   6. Money: payables and payouts finance already keeps, with UTR.
--   7. Console: load board on/off and rate per booking, owner access.
--
-- Every portal_owner_* function goes through app.owner_member(): staff and
-- shipper logins are refused, and an owner only reaches their own transporter.
-- Nothing here returns the shipper fare, margin, the shipper's name or
-- another transporter.
-- Rollback: supabase/rollbacks/20261225090000_portal_truck_owners.down.sql
select set_config('app.reason', 'FR8 parity phase 6 (migration)', true);

-- ---------------------------------------------------------------------------
-- 1. Settings and columns.
-- ---------------------------------------------------------------------------
insert into public.settings (client_account_id, key, value, description)
select a.id, 'load_board', '{"auto_open": true, "days_ahead": 7}'::jsonb,
  'PROVISIONAL. Truck owner load board: auto_open puts every confirmed booking on the board unless staff take it off; days_ahead limits how far ahead pickups are shown.'
from public.client_accounts a
on conflict (client_account_id, key) do nothing;

alter table public.bookings
  add column board_open       boolean,
  add column board_rate_paise bigint check (board_rate_paise is null or board_rate_paise > 0);
comment on column public.bookings.board_open is
  'Load board: true / false set by staff; null follows the load_board setting.';
grant select (board_open, board_rate_paise) on public.bookings to authenticated;
revoke update (board_open, board_rate_paise) on public.bookings from authenticated;

alter table public.pods drop constraint pods_source_check;
alter table public.pods add constraint pods_source_check
  check (source in ('agent', 'whatsapp', 'driver_app', 'shipper', 'owner'));

-- ---------------------------------------------------------------------------
-- 2. Owner access.
-- ---------------------------------------------------------------------------
create table public.transporter_portal_access (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  transporter_id     uuid not null,
  phone_e164         text not null check (phone_e164 ~ '^\+91[6-9][0-9]{9}$'),
  user_id            uuid references auth.users (id) on delete cascade,
  active             boolean not null default true,
  granted_by         uuid references public.staff (id),
  claimed_at         timestamptz,
  revoked_reason     text,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  foreign key (transporter_id, client_account_id) references public.transporters (id, client_account_id)
);
create unique index transporter_portal_access_user_idx on public.transporter_portal_access (user_id) where active;
create unique index transporter_portal_access_phone_idx on public.transporter_portal_access (transporter_id, phone_e164)
  where active;
create index transporter_portal_access_waiting_idx on public.transporter_portal_access (phone_e164)
  where active and user_id is null;
comment on table public.transporter_portal_access is
  'Owner login -> console transporter. user_id is null until the owner claims a staff grant. Written only by functions.';
select app.setup_ops_table('public.transporter_portal_access', 'transporters', array['phone_e164']);
revoke insert, update on public.transporter_portal_access from authenticated;

/**
 * The caller's owner access. Refuses staff logins and anyone without one, so
 * a staff or shipper session can never act as a truck owner.
 */
create or replace function app.owner_member()
returns public.transporter_portal_access
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.transporter_portal_access;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first' using errcode = '42501', hint = 'not_signed_in';
  end if;
  if app.is_any_staff() then
    raise exception 'Staff accounts cannot use the truck owner portal' using errcode = '42501', hint = 'staff_account';
  end if;
  select x.* into v from public.transporter_portal_access x
  join public.client_accounts a on a.id = x.client_account_id and a.active
  join public.transporters t on t.id = x.transporter_id and t.merged_into is null
    and t.status not in ('blacklisted')
  where x.user_id = (select auth.uid()) and x.active;
  if not found then
    raise exception 'Finish signing up as a truck owner first' using errcode = '42501', hint = 'not_registered';
  end if;
  return v;
end;
$$;
revoke all on function app.owner_member() from public, anon;
grant execute on function app.owner_member() to authenticated, service_role;

/** The caller's transporter (locked when asked). */
create or replace function app.owner_transporter(p_lock boolean default false)
returns public.transporters
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_m public.transporter_portal_access := app.owner_member();
  v public.transporters;
begin
  if p_lock then
    select * into v from public.transporters where id = v_m.transporter_id for update;
  else
    select * into v from public.transporters where id = v_m.transporter_id;
  end if;
  return v;
end;
$$;
revoke all on function app.owner_transporter(boolean) from public, anon, authenticated;

/** A booking the caller's transporter carries (accepted or later). */
create or replace function app.owner_booking(p_ref text, p_lock boolean default false)
returns public.bookings
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter();
  v public.bookings;
begin
  if p_lock then
    select * into v from public.bookings b
    where b.client_account_id = v_t.client_account_id and b.ref = upper(btrim(coalesce(p_ref, '')))
      and b.transporter_id = v_t.id
    for update;
  else
    select * into v from public.bookings b
    where b.client_account_id = v_t.client_account_id and b.ref = upper(btrim(coalesce(p_ref, '')))
      and b.transporter_id = v_t.id;
  end if;
  if v.id is null then
    raise exception 'Trip not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  return v;
end;
$$;
revoke all on function app.owner_booking(text, boolean) from public, anon, authenticated;

/** Moves a booking's status without a staff permission (callers check). */
create or replace function app.owner_move_booking(p_booking uuid, p_to text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('app.reason', p_reason, true);
  perform set_config('app.booking_transition', 'on', true);
  update public.bookings set status = p_to, status_changed_at = now(), status_reason = p_reason,
    sla_due_at = now() + make_interval(mins => coalesce((select s.sla_minutes from public.booking_states s
      where s.key = p_to), 0))
  where id = p_booking;
  perform set_config('app.booking_transition', 'off', true);
end;
$$;
revoke all on function app.owner_move_booking(uuid, text, text) from public, anon, authenticated;

-- portal_me: the owner side. 'truck_owner' becomes 'owner_signup' (sign up or
-- join a grant) and 'owner' (ready).
create or replace function public.portal_me()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_phone text := app.portal_phone();
  v_profile jsonb;
  v_company jsonb;
  v_owner jsonb;
  v_grant jsonb;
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
  select jsonb_build_object('name', t.name, 'ref', t.ref, 'status', t.status, 'city', t.home_city)
    into v_owner
  from public.transporter_portal_access x
  join public.transporters t on t.id = x.transporter_id and t.merged_into is null and t.status <> 'blacklisted'
  where x.user_id = v_uid and x.active;
  if v_owner is null and v_phone is not null then
    select jsonb_build_object('id', x.id, 'name', t.name) into v_grant
    from public.transporter_portal_access x
    join public.transporters t on t.id = x.transporter_id and t.merged_into is null and t.status <> 'blacklisted'
    where x.phone_e164 = v_phone and x.user_id is null and x.active
    order by x.created_at desc limit 1;
  end if;
  return jsonb_build_object(
    'phone_masked', app.mask_phone(v_phone),
    'profile', v_profile,
    'company', v_company,
    'owner', v_owner,
    'owner_grant', v_grant,
    'next', case
      when v_profile is null then 'sign_up'
      when v_profile ->> 'status' <> 'active' then 'blocked'
      when v_company is not null then 'ready'
      when v_owner is not null then 'owner'
      when exists (select 1 from public.portal_team_invites i where i.phone_e164 = v_phone
                   and i.status = 'invited' and i.expires_at > now()) then 'invite'
      when v_profile -> 'roles' ? 'shipper' then 'company'
      else 'owner_signup'
    end);
end;
$$;
revoke all on function public.portal_me() from public, anon;
grant execute on function public.portal_me() to authenticated;

/** Lanes as stored on transporters.service_lanes: [{from, to}], to may be '*'. */
create or replace function app.clean_lanes(p jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v jsonb := '[]'::jsonb;
  v_l jsonb;
  v_from text;
  v_to text;
begin
  if p is null or jsonb_typeof(p) <> 'array' then
    return v;
  end if;
  if jsonb_array_length(p) > 20 then
    raise exception 'Add up to 20 lanes' using errcode = '22023', hint = 'invalid_lanes';
  end if;
  for v_l in select * from jsonb_array_elements(p) loop
    v_from := btrim(coalesce(v_l ->> 'from', ''));
    v_to := coalesce(nullif(btrim(coalesce(v_l ->> 'to', '')), ''), '*');
    if char_length(v_from) not between 2 and 80 or (v_to <> '*' and char_length(v_to) not between 2 and 80) then
      raise exception 'Each lane needs a from city (and a to city, or any)' using errcode = '22023', hint = 'invalid_lanes';
    end if;
    v := v || jsonb_build_array(jsonb_build_object('from', v_from, 'to', v_to));
  end loop;
  return v;
end;
$$;
revoke all on function app.clean_lanes(jsonb) from public, anon, authenticated;

/** Truck types: known slugs only, at least one. */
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
  select coalesce(array_agg(distinct x), '{}') into v from unnest(coalesce(p, '{}')) x;
  if cardinality(v) = 0 or exists (select 1 from unnest(v) x where x not in (select slug from public.truck_types)) then
    raise exception 'Pick the truck types you run' using errcode = '22023', hint = 'invalid_truck_types';
  end if;
  return v;
end;
$$;
revoke all on function app.clean_truck_types(text[]) from public, anon, authenticated;

/**
 * Registers a truck owner: creates the console transporter (documents
 * pending) with the phone as its primary contact, and links the login.
 * p: name, owner_name, pan, city, truck_types[], lanes[{from, to}].
 */
create or replace function public.portal_register_transporter(p jsonb)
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
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_owner text := btrim(coalesce(p ->> 'owner_name', ''));
  v_city text := btrim(coalesce(p ->> 'city', ''));
  v_pan text := upper(regexp_replace(coalesce(p ->> 'pan', ''), '\s', '', 'g'));
  v_types text[];
  v_lanes jsonb := app.clean_lanes(p -> 'lanes');
  v_t uuid;
begin
  if v_uid is null or v_phone is null then
    raise exception 'Sign in with your mobile number first' using errcode = '42501', hint = 'not_signed_in';
  end if;
  if app.is_any_staff() then
    raise exception 'Staff accounts cannot use the truck owner portal' using errcode = '42501', hint = 'staff_account';
  end if;
  select * into v_profile from public.mobile_profiles where user_id = v_uid;
  if not found or not ('transporter' = any (v_profile.roles)) then
    raise exception 'Choose "I own trucks" first' using errcode = '42501', hint = 'not_signed_up';
  end if;
  if v_profile.status <> 'active' then
    raise exception 'This account is not active' using errcode = '42501', hint = 'blocked';
  end if;
  if exists (select 1 from public.transporter_portal_access where user_id = v_uid and active) then
    return public.portal_me();
  end if;
  if exists (select 1 from public.portal_memberships where user_id = v_uid and active) then
    raise exception 'This number books trucks for a company. Use another number for your trucks.'
      using errcode = '42501', hint = 'shipper_account';
  end if;
  if exists (select 1 from public.transporter_portal_access x where x.phone_e164 = v_phone and x.user_id is null
             and x.active) then
    raise exception 'We have already given this number access. Join below.' using errcode = '23505', hint = 'access_waiting';
  end if;
  if exists (select 1 from public.transporter_contacts c where c.client_account_id = v_account and c.phone_e164 = v_phone)
     or exists (select 1 from public.drivers d where d.client_account_id = v_account and d.phone_e164 = v_phone) then
    -- Never attach to an existing transporter by phone alone: staff grant access.
    raise exception 'This number is already with us. Call us and we will give you access.'
      using errcode = '23505', hint = 'phone_known';
  end if;
  if char_length(v_name) not between 2 and 160 then
    raise exception 'Enter your company or trading name' using errcode = '22023', hint = 'invalid_name';
  end if;
  if char_length(v_owner) not between 2 and 120 then
    raise exception 'Enter the owner''s name' using errcode = '22023', hint = 'invalid_owner_name';
  end if;
  if char_length(v_city) not between 2 and 80 then
    raise exception 'Enter your home city' using errcode = '22023', hint = 'invalid_city';
  end if;
  if not app.is_valid_pan(v_pan) then
    raise exception 'That PAN is not valid' using errcode = '22023', hint = 'invalid_pan';
  end if;
  if exists (select 1 from public.transporters t where t.client_account_id = v_account and upper(t.pan) = v_pan
             and t.merged_into is null) then
    raise exception 'This PAN is already registered. Call us and we will give you access.'
      using errcode = '23505', hint = 'pan_taken';
  end if;
  v_types := app.clean_truck_types(array(select jsonb_array_elements_text(coalesce(p -> 'truck_types', '[]'::jsonb))));

  perform set_config('app.reason', 'Signed up on the truck owner portal', true);
  insert into public.transporters (client_account_id, name, owner_name, pan, home_city, service_lanes,
    preferred_truck_types, status, notes)
  values (v_account, v_name, v_owner, v_pan, v_city, v_lanes, v_types, 'documents_pending',
    'Signed up on the truck owner portal.')
  returning id into v_t;
  insert into public.transporter_contacts (client_account_id, transporter_id, name, designation, phone_e164,
    is_primary, preferred_language)
  values (v_account, v_t, v_owner, 'Owner', v_phone, true,
    case when v_profile.preferred_language in ('en', 'hi', 'ta') then v_profile.preferred_language else 'en' end);
  insert into public.transporter_portal_access (client_account_id, transporter_id, phone_e164, user_id, claimed_at)
  values (v_account, v_t, v_phone, v_uid, now());
  return public.portal_me();
end;
$$;
revoke all on function public.portal_register_transporter(jsonb) from public, anon;
grant execute on function public.portal_register_transporter(jsonb) to authenticated;

/** Joins the transporter that staff gave this number access to. */
create or replace function public.portal_join_transporter(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_phone text := app.portal_phone();
  v public.transporter_portal_access;
begin
  if v_uid is null or v_phone is null then
    raise exception 'Sign in with your mobile number first' using errcode = '42501', hint = 'not_signed_in';
  end if;
  if app.is_any_staff() then
    raise exception 'Staff accounts cannot use the truck owner portal' using errcode = '42501', hint = 'staff_account';
  end if;
  if exists (select 1 from public.transporter_portal_access where user_id = v_uid and active) then
    return public.portal_me();
  end if;
  if exists (select 1 from public.portal_memberships where user_id = v_uid and active) then
    raise exception 'This number books trucks for a company. Use another number for your trucks.'
      using errcode = '42501', hint = 'shipper_account';
  end if;
  select * into v from public.transporter_portal_access
  where id = p_id and phone_e164 = v_phone and user_id is null and active for update;
  if not found then
    raise exception 'This access is no longer open' using errcode = 'P0002', hint = 'not_found';
  end if;
  perform set_config('app.reason', 'Owner joined on the portal', true);
  update public.transporter_portal_access set user_id = v_uid, claimed_at = now() where id = v.id;
  return public.portal_me();
end;
$$;
revoke all on function public.portal_join_transporter(uuid) from public, anon;
grant execute on function public.portal_join_transporter(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Profile, fleet and KYC.
-- ---------------------------------------------------------------------------
/** Latest document of a type for an owner record: {id, status, expires_on, reason, at}. */
create or replace function app.owner_doc(p_owner_type text, p_owner_id uuid, p_doc_type text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', d.id, 'status', d.status, 'expires_on', d.expires_on, 'number', d.number,
    'uploaded_at', d.created_at,
    'reason', (select a.reason from audit.log a where a.table_name = 'documents' and a.row_id = d.id::text
               and d.status in ('rejected', 'reupload_requested') order by a.at desc limit 1))
  from public.documents d
  where d.owner_type = p_owner_type and d.owner_id = p_owner_id and d.doc_type = p_doc_type
  order by d.created_at desc limit 1
$$;
revoke all on function app.owner_doc(text, uuid, text) from public, anon, authenticated;

/** What is still missing before the owner can send for review, as plain keys. */
create or replace function app.owner_missing(p_t public.transporters)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select array_remove(array[
    case when not exists (select 1 from public.documents d where d.owner_type = 'transporter' and d.owner_id = p_t.id
      and d.doc_type = 'pan' and d.status in ('pending', 'approved')) then 'pan' end,
    case when not exists (select 1 from public.transporter_bank_accounts b where b.transporter_id = p_t.id
      and b.status in ('pending_approval', 'active')) then 'bank' end,
    case when not exists (select 1 from public.documents d where d.owner_type = 'transporter' and d.owner_id = p_t.id
      and d.doc_type = 'bank_proof' and d.status in ('pending', 'approved')) then 'bank_proof' end,
    case when not exists (select 1 from public.trucks k where k.transporter_id = p_t.id and k.status <> 'inactive'
      and (select count(distinct d.doc_type) from public.documents d where d.owner_type = 'truck' and d.owner_id = k.id
           and d.doc_type in ('rc', 'insurance', 'permit', 'fitness') and d.status in ('pending', 'approved')) = 4)
      then 'truck' end,
    case when not exists (select 1 from public.drivers v where v.transporter_id = p_t.id and v.status = 'active'
      and exists (select 1 from public.documents d where d.owner_type = 'driver' and d.owner_id = v.id
                  and d.doc_type = 'licence' and d.status in ('pending', 'approved'))) then 'driver' end
  ], null)
$$;
revoke all on function app.owner_missing(public.transporters) from public, anon, authenticated;

/** A truck the owner can put on a load of this type on this day. */
create or replace function app.owner_has_ready_truck(p_transporter uuid, p_type text, p_day date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.trucks k where k.transporter_id = p_transporter and k.truck_type_slug = p_type
    and k.status = 'available' and app.truck_is_dispatchable(k.id, p_day))
$$;
revoke all on function app.owner_has_ready_truck(uuid, text, date) from public, anon, authenticated;

/** The owner's profile, papers checklist and bank account. */
create or replace function public.portal_owner()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter();
  v_bank jsonb;
begin
  select jsonb_build_object('holder_name', b.holder_name, 'account_masked', b.account_masked, 'ifsc', b.ifsc,
      'bank_name', b.bank_name, 'status', b.status, 'reason', b.decision_reason, 'at', b.created_at)
    into v_bank
  from public.transporter_bank_accounts b where b.transporter_id = v_t.id
    and b.status in ('pending_approval', 'active', 'rejected')
  order by case b.status when 'pending_approval' then 0 when 'active' then 1 else 2 end, b.created_at desc limit 1;
  return jsonb_build_object(
    'id', v_t.id, 'ref', v_t.ref, 'name', v_t.name, 'owner_name', v_t.owner_name,
    'pan_masked', case when v_t.pan is null then null else left(v_t.pan, 2) || '••••' || right(v_t.pan, 4) end,
    'gstin', v_t.gstin, 'city', v_t.home_city, 'truck_types', to_jsonb(v_t.preferred_truck_types),
    'lanes', v_t.service_lanes, 'status', v_t.status,
    'status_reason', case when v_t.status in ('suspended') then v_t.status_reason end,
    'papers', jsonb_build_object(
      'pan', app.owner_doc('transporter', v_t.id, 'pan'),
      'aadhaar', app.owner_doc('transporter', v_t.id, 'aadhaar'),
      'gst', app.owner_doc('transporter', v_t.id, 'gst'),
      'bank_proof', app.owner_doc('transporter', v_t.id, 'bank_proof')),
    'bank', v_bank,
    'missing', to_jsonb(app.owner_missing(v_t)),
    'can_send', v_t.status = 'documents_pending' and cardinality(app.owner_missing(v_t)) = 0,
    'verified', v_t.status = 'active',
    'phone_masked', app.mask_phone(app.portal_phone()));
end;
$$;
revoke all on function public.portal_owner() from public, anon;
grant execute on function public.portal_owner() to authenticated;

/** Updates home city, truck types and lanes; name and PAN only before review. */
create or replace function public.portal_owner_update(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter(true);
  v_name text := nullif(btrim(coalesce(p ->> 'name', '')), '');
  v_owner text := nullif(btrim(coalesce(p ->> 'owner_name', '')), '');
  v_city text := nullif(btrim(coalesce(p ->> 'city', '')), '');
  v_pan text := nullif(upper(regexp_replace(coalesce(p ->> 'pan', ''), '\s', '', 'g')), '');
begin
  if (v_name is not null and v_name is distinct from v_t.name) or (v_pan is not null and v_pan is distinct from v_t.pan)
     or (v_owner is not null and v_owner is distinct from v_t.owner_name) then
    if v_t.status <> 'documents_pending' then
      raise exception 'Call us to change your name or PAN' using errcode = '23514', hint = 'locked';
    end if;
    if v_name is not null and char_length(v_name) not between 2 and 160 then
      raise exception 'Enter your company or trading name' using errcode = '22023', hint = 'invalid_name';
    end if;
    if v_owner is not null and char_length(v_owner) not between 2 and 120 then
      raise exception 'Enter the owner''s name' using errcode = '22023', hint = 'invalid_owner_name';
    end if;
    if v_pan is not null and not app.is_valid_pan(v_pan) then
      raise exception 'That PAN is not valid' using errcode = '22023', hint = 'invalid_pan';
    end if;
    if v_pan is not null and exists (select 1 from public.transporters t where t.client_account_id = v_t.client_account_id
        and upper(t.pan) = v_pan and t.id <> v_t.id and t.merged_into is null) then
      raise exception 'This PAN is already registered. Call us.' using errcode = '23505', hint = 'pan_taken';
    end if;
  end if;
  if v_city is not null and char_length(v_city) not between 2 and 80 then
    raise exception 'Enter your home city' using errcode = '22023', hint = 'invalid_city';
  end if;
  perform set_config('app.reason', 'Owner updated their profile on the portal', true);
  update public.transporters set
    name = coalesce(v_name, name),
    owner_name = coalesce(v_owner, owner_name),
    pan = coalesce(v_pan, pan),
    home_city = coalesce(v_city, home_city),
    preferred_truck_types = case when p ? 'truck_types'
      then app.clean_truck_types(array(select jsonb_array_elements_text(p -> 'truck_types')))
      else preferred_truck_types end,
    service_lanes = case when p ? 'lanes' then app.clean_lanes(p -> 'lanes') else service_lanes end
  where id = v_t.id;
  return public.portal_owner();
end;
$$;
revoke all on function public.portal_owner_update(jsonb) from public, anon;
grant execute on function public.portal_owner_update(jsonb) to authenticated;

/** Trucks and drivers with their papers. */
create or replace function public.portal_owner_fleet()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter();
begin
  return jsonb_build_object(
    'trucks', coalesce((select jsonb_agg(jsonb_build_object(
        'id', k.id, 'vehicle_number', k.vehicle_number, 'truck_type', k.truck_type_slug,
        'truck_type_name', tt.name, 'capacity_tonnes', k.capacity_tonnes, 'status', k.status,
        'ready_today', k.status in ('available', 'on_trip') and app.truck_is_dispatchable(k.id, app.today_ist()),
        'papers', jsonb_build_object(
          'rc', app.owner_doc('truck', k.id, 'rc'),
          'insurance', app.owner_doc('truck', k.id, 'insurance'),
          'permit', app.owner_doc('truck', k.id, 'permit'),
          'fitness', app.owner_doc('truck', k.id, 'fitness'),
          'puc', app.owner_doc('truck', k.id, 'puc')))
        order by k.vehicle_number)
      from public.trucks k left join public.truck_types tt on tt.slug = k.truck_type_slug
      where k.transporter_id = v_t.id), '[]'::jsonb),
    'drivers', coalesce((select jsonb_agg(jsonb_build_object(
        'id', d.id, 'name', d.name, 'phone_masked', d.phone_masked, 'licence_number', d.licence_number,
        'licence_expiry', d.licence_expiry, 'status', d.status,
        'papers', jsonb_build_object('licence', app.owner_doc('driver', d.id, 'licence'),
          'aadhaar', app.owner_doc('driver', d.id, 'aadhaar')))
        order by d.name)
      from public.drivers d where d.transporter_id = v_t.id), '[]'::jsonb));
end;
$$;
revoke all on function public.portal_owner_fleet() from public, anon;
grant execute on function public.portal_owner_fleet() to authenticated;

create or replace function public.portal_owner_add_truck(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter(true);
  v_number text := app.normalize_vehicle_number(coalesce(p ->> 'vehicle_number', ''));
  v_type text := p ->> 'truck_type';
  v_tonnes numeric := nullif(p ->> 'capacity_tonnes', '')::numeric;
begin
  if v_number is null or not app.is_valid_vehicle_number(v_number) then
    raise exception 'Enter the vehicle number as on the RC, for example TN 38 AB 1234' using errcode = '22023',
      hint = 'invalid_vehicle_number';
  end if;
  if not exists (select 1 from public.truck_types where slug = v_type) then
    raise exception 'Pick the truck type' using errcode = '22023', hint = 'invalid_truck_type';
  end if;
  if v_tonnes is not null and (v_tonnes <= 0 or v_tonnes > 60) then
    raise exception 'Enter the capacity in tonnes' using errcode = '22023', hint = 'invalid_capacity';
  end if;
  if (select count(*) from public.trucks where transporter_id = v_t.id) >= 200 then
    raise exception 'Call us to add more trucks' using errcode = '54000', hint = 'too_many';
  end if;
  if exists (select 1 from public.trucks k where k.client_account_id = v_t.client_account_id
             and k.vehicle_number = v_number) then
    raise exception 'This truck is already with us. Call us if it is yours.' using errcode = '23505', hint = 'truck_taken';
  end if;
  perform set_config('app.reason', 'Owner added a truck on the portal', true);
  insert into public.trucks (client_account_id, transporter_id, vehicle_number, truck_type_slug, capacity_tonnes,
    body_type, status)
  values (v_t.client_account_id, v_t.id, v_number, v_type, v_tonnes,
    nullif(btrim(coalesce(p ->> 'body_type', '')), ''), 'available');
  update public.transporters set fleet_size = (select count(*) from public.trucks k where k.transporter_id = v_t.id
      and k.status <> 'inactive'),
    preferred_truck_types = case when v_type = any (preferred_truck_types) then preferred_truck_types
      else preferred_truck_types || v_type end
  where id = v_t.id;
  return public.portal_owner_fleet();
end;
$$;
revoke all on function public.portal_owner_add_truck(jsonb) from public, anon;
grant execute on function public.portal_owner_add_truck(jsonb) to authenticated;

/** available / maintenance / inactive; not while on a trip. */
create or replace function public.portal_owner_set_truck(p_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter();
  v_k public.trucks;
begin
  select * into v_k from public.trucks where id = p_id and transporter_id = v_t.id for update;
  if not found then
    raise exception 'Truck not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  if p_status not in ('available', 'maintenance', 'inactive') then
    raise exception 'Unknown truck status' using errcode = '22023';
  end if;
  if v_k.status = 'on_trip' then
    raise exception 'This truck is on a trip' using errcode = '23514', hint = 'on_trip';
  end if;
  perform set_config('app.reason', 'Owner set the truck ' || p_status || ' on the portal', true);
  update public.trucks set status = p_status where id = p_id;
  update public.transporters set fleet_size = (select count(*) from public.trucks k where k.transporter_id = v_t.id
    and k.status <> 'inactive') where id = v_t.id;
  return public.portal_owner_fleet();
end;
$$;
revoke all on function public.portal_owner_set_truck(uuid, text) from public, anon;
grant execute on function public.portal_owner_set_truck(uuid, text) to authenticated;

create or replace function public.portal_owner_add_driver(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter(true);
  v_name text := btrim(coalesce(p ->> 'name', ''));
  v_phone text := app.india_mobile(p ->> 'phone');
  v_licence text := nullif(upper(regexp_replace(coalesce(p ->> 'licence_number', ''), '\s', '', 'g')), '');
begin
  if char_length(v_name) not between 2 and 120 then
    raise exception 'Enter the driver''s name' using errcode = '22023', hint = 'invalid_name';
  end if;
  if v_phone is null then
    raise exception 'Enter a 10-digit mobile number' using errcode = '22023', hint = 'invalid_phone';
  end if;
  if v_licence is not null and v_licence !~ '^[A-Z]{2}[0-9A-Z-]{8,16}$' then
    raise exception 'Enter the licence number as printed' using errcode = '22023', hint = 'invalid_licence';
  end if;
  if (select count(*) from public.drivers where transporter_id = v_t.id) >= 300 then
    raise exception 'Call us to add more drivers' using errcode = '54000', hint = 'too_many';
  end if;
  if exists (select 1 from public.drivers d where d.client_account_id = v_t.client_account_id and d.phone_e164 = v_phone) then
    raise exception 'This driver is already with us. Call us if they drive for you.' using errcode = '23505',
      hint = 'driver_taken';
  end if;
  perform set_config('app.reason', 'Owner added a driver on the portal', true);
  insert into public.drivers (client_account_id, transporter_id, name, phone_e164, licence_number, status)
  values (v_t.client_account_id, v_t.id, v_name, v_phone, v_licence, 'active');
  return public.portal_owner_fleet();
end;
$$;
revoke all on function public.portal_owner_add_driver(jsonb) from public, anon;
grant execute on function public.portal_owner_add_driver(jsonb) to authenticated;

create or replace function public.portal_owner_set_driver(p_id uuid, p_active boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter();
  v_d public.drivers;
begin
  select * into v_d from public.drivers where id = p_id and transporter_id = v_t.id for update;
  if not found then
    raise exception 'Driver not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  if v_d.status = 'blocked' then
    raise exception 'Call us about this driver' using errcode = '23514', hint = 'blocked';
  end if;
  if not p_active and exists (select 1 from public.bookings b where b.driver_id = p_id
      and b.status in ('assigned', 'reached_pickup', 'loaded', 'in_transit', 'reached_drop')) then
    raise exception 'This driver is on a trip' using errcode = '23514', hint = 'on_trip';
  end if;
  perform set_config('app.reason', case when p_active then 'Owner set the driver active' else 'Owner removed the driver' end, true);
  update public.drivers set status = case when p_active then 'active' else 'inactive' end where id = p_id;
  return public.portal_owner_fleet();
end;
$$;
revoke all on function public.portal_owner_set_driver(uuid, boolean) from public, anon;
grant execute on function public.portal_owner_set_driver(uuid, boolean) to authenticated;

/** Checks that an owner record belongs to the caller and the paper fits it. */
create or replace function app.owner_paper_target(p_owner_type text, p_owner_id uuid, p_doc_type text)
returns public.transporters
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter();
begin
  if not (
    (p_owner_type = 'transporter' and p_owner_id = v_t.id and p_doc_type in ('pan', 'aadhaar', 'gst', 'bank_proof'))
    or (p_owner_type = 'truck' and p_doc_type in ('rc', 'insurance', 'permit', 'fitness', 'puc')
        and exists (select 1 from public.trucks k where k.id = p_owner_id and k.transporter_id = v_t.id))
    or (p_owner_type = 'driver' and p_doc_type in ('licence', 'aadhaar')
        and exists (select 1 from public.drivers d where d.id = p_owner_id and d.transporter_id = v_t.id))) then
    raise exception 'Not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  return v_t;
end;
$$;
revoke all on function app.owner_paper_target(text, uuid, text) from public, anon, authenticated;

/** Where an owner's paper upload goes (the Edge Function signs the upload). */
create or replace function public.portal_owner_paper_path(p_owner_type text, p_owner_id uuid, p_doc_type text, p_mime text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_paper_target(p_owner_type, p_owner_id, p_doc_type);
begin
  if p_mime not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') then
    raise exception 'Upload a PDF or a photo' using errcode = '22023', hint = 'file_type';
  end if;
  return v_t.client_account_id || '/' || p_owner_type || '/' || p_owner_id || '/portal-' || gen_random_uuid()
    || case p_mime when 'application/pdf' then '.pdf' when 'image/png' then '.png' when 'image/webp' then '.webp'
       else '.jpg' end;
end;
$$;
revoke all on function public.portal_owner_paper_path(text, uuid, text, text) from public, anon;
grant execute on function public.portal_owner_paper_path(text, uuid, text, text) to authenticated;

/**
 * Records an uploaded paper as a pending document on the verification desk.
 * p: owner_type, owner_id, doc_type, path, file_name, mime, size, number,
 * expires_on (needed for papers with an expiry).
 */
create or replace function public.portal_owner_add_paper(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type text := p ->> 'owner_type';
  v_owner uuid := (p ->> 'owner_id')::uuid;
  v_doc text := p ->> 'doc_type';
  v_t public.transporters := app.owner_paper_target(v_type, v_owner, v_doc);
  v_path text := coalesce(p ->> 'path', '');
  v_prefix text := v_t.client_account_id || '/' || v_type || '/' || v_owner || '/portal-';
  v_kind public.document_types;
  v_expires date := nullif(p ->> 'expires_on', '')::date;
  v_number text := nullif(upper(btrim(coalesce(p ->> 'number', ''))), '');
begin
  select * into v_kind from public.document_types where key = v_doc;
  if left(v_path, char_length(v_prefix)) <> v_prefix
     or not exists (select 1 from storage.objects o where o.bucket_id = 'kyc-documents' and o.name = v_path) then
    raise exception 'The file was not uploaded. Try again.' using errcode = '23514', hint = 'file';
  end if;
  if exists (select 1 from public.documents d where d.storage_path = v_path) then
    raise exception 'This file was already added' using errcode = '23505', hint = 'duplicate';
  end if;
  if v_kind.expiry_required and v_expires is null then
    raise exception 'Enter the date this paper is valid until' using errcode = '22023', hint = 'expiry_required';
  end if;
  if v_expires is not null and v_expires < app.today_ist() then
    raise exception 'This paper has expired. Upload the renewed one.' using errcode = '22023', hint = 'expired';
  end if;
  if v_number is not null and char_length(v_number) > 40 then
    raise exception 'The number is too long' using errcode = '22023', hint = 'invalid_number';
  end if;
  if (select count(*) from public.documents d where d.owner_id = v_owner and d.created_at > now() - interval '1 day') >= 30 then
    raise exception 'Too many uploads today. Try again tomorrow.' using errcode = '54000', hint = 'too_many';
  end if;
  perform set_config('app.reason', 'Uploaded by the owner on the portal', true);
  insert into public.documents (client_account_id, owner_type, owner_id, doc_type, number, storage_path, expires_on,
    uploaded_via, file_name, mime_type, size_bytes)
  values (v_t.client_account_id, v_type, v_owner, v_doc, v_number, v_path, v_expires, 'app',
    left(nullif(btrim(coalesce(p ->> 'file_name', '')), ''), 200),
    case when p ->> 'mime' in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') then p ->> 'mime' end,
    case when (p ->> 'size')::bigint between 1 and 10485760 then (p ->> 'size')::bigint end);
  if v_type = 'driver' and v_doc = 'licence' and v_number is not null then
    update public.drivers set licence_number = coalesce(licence_number, v_number) where id = v_owner;
  end if;
  return case when v_type = 'transporter' then public.portal_owner() else public.portal_owner_fleet() end;
end;
$$;
revoke all on function public.portal_owner_add_paper(jsonb) from public, anon;
grant execute on function public.portal_owner_add_paper(jsonb) to authenticated;

/** Bank details for payouts: a request finance approves (a second person). */
create or replace function public.portal_owner_set_bank(p_holder text, p_account_number text, p_ifsc text,
  p_bank_name text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter(true);
  v_number text := regexp_replace(coalesce(p_account_number, ''), '\s', '', 'g');
  v_ifsc text := upper(btrim(coalesce(p_ifsc, '')));
begin
  if char_length(btrim(coalesce(p_holder, ''))) not between 2 and 120 then
    raise exception 'Enter the account holder''s name' using errcode = '22023', hint = 'invalid_holder';
  end if;
  if v_number !~ '^[0-9]{9,18}$' then
    raise exception 'Enter the account number (9 to 18 digits)' using errcode = '22023', hint = 'invalid_account';
  end if;
  if v_ifsc !~ '^[A-Z]{4}0[A-Z0-9]{6}$' then
    raise exception 'Enter the 11-character IFSC' using errcode = '22023', hint = 'invalid_ifsc';
  end if;
  if (select count(*) from public.transporter_bank_accounts b where b.transporter_id = v_t.id
      and b.created_at > now() - interval '1 day') >= 5 then
    raise exception 'Too many changes today. Call us.' using errcode = '54000', hint = 'too_many';
  end if;
  perform set_config('app.reason', 'Bank details added by the owner on the portal', true);
  update public.transporter_bank_accounts set status = 'rejected', decision_reason = 'Superseded by a newer request',
    decided_at = now()
  where transporter_id = v_t.id and status = 'pending_approval';
  insert into public.transporter_bank_accounts (client_account_id, transporter_id, holder_name, account_number, ifsc,
    bank_name, request_reason)
  values (v_t.client_account_id, v_t.id, btrim(p_holder), v_number, v_ifsc, nullif(btrim(coalesce(p_bank_name, '')), ''),
    'Added by the owner on the portal');
  return public.portal_owner();
end;
$$;
revoke all on function public.portal_owner_set_bank(text, text, text, text) from public, anon;
grant execute on function public.portal_owner_set_bank(text, text, text, text) to authenticated;

/** Sends the papers for review: documents_pending -> under_review. */
create or replace function public.portal_owner_send_for_review()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter(true);
  v_missing text[] := app.owner_missing(v_t);
begin
  if v_t.status <> 'documents_pending' then
    raise exception 'Your papers are already with us' using errcode = '23514', hint = 'invalid_state';
  end if;
  if cardinality(v_missing) > 0 then
    raise exception 'Add the missing papers first' using errcode = '23514', hint = 'missing';
  end if;
  perform set_config('app.reason', 'Owner sent their papers for review', true);
  perform set_config('app.transporter_status', 'on', true);
  update public.transporters set status = 'under_review' where id = v_t.id;
  perform set_config('app.transporter_status', 'off', true);
  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, summary, disposition)
  values (v_t.client_account_id, 'note', 'inbound', 'transporter', v_t.id,
    'Sent papers for review on the truck owner portal', 'owner_review');
  return public.portal_owner();
end;
$$;
revoke all on function public.portal_owner_send_for_review() from public, anon;
grant execute on function public.portal_owner_send_for_review() to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Load board and accepting.
-- ---------------------------------------------------------------------------
/** Is the booking on the load board (open, untaken, pickup ahead)? */
create or replace function app.board_is_open(p_b public.bookings)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_b.status in ('confirmed', 'offered')
    and p_b.transporter_id is null
    and p_b.pickup_window_start > now()
    and p_b.pickup_window_start < now() + make_interval(days =>
      coalesce((app.setting(p_b.client_account_id, 'load_board') ->> 'days_ahead')::int, 7))
    and coalesce(p_b.board_open, coalesce((app.setting(p_b.client_account_id, 'load_board') ->> 'auto_open')::boolean, true))
    and not exists (select 1 from public.booking_offers o where o.booking_id = p_b.id and o.status = 'accepted')
$$;
revoke all on function app.board_is_open(public.bookings) from public, anon, authenticated;

/** The rate on offer: the board rate, else the dispatch target, in whole rupees. */
create or replace function app.board_rate(p_b public.bookings)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(p_b.board_rate_paise, round(app.booking_target_paise(p_b) / 100.0)::bigint * 100)
$$;
revoke all on function app.board_rate(public.bookings) from public, anon, authenticated;

/** A load as an owner sees it: route, truck, dates and goods. No shipper, no fare. */
create or replace function app.owner_load_json(p_b public.bookings, p_rate bigint, p_match text, p_offer public.booking_offers)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'ref', p_b.ref, 'from_city', r.from_city, 'to_city', r.to_city,
    'truck_type', p_b.truck_type_slug, 'truck_type_name', tt.name,
    'pickup_from', p_b.pickup_window_start, 'pickup_to', p_b.pickup_window_end,
    'material', p_b.material, 'weight_tonnes', p_b.weight_tonnes,
    'rate_paise', p_rate, 'sample', coalesce(p_b.price_is_sample, false), 'match', p_match,
    'invitation', case when p_offer.id is not null then
      jsonb_build_object('expires_at', p_offer.expires_at, 'rate_paise', p_offer.offered_rate_paise) end)
  from app.booking_route(p_b.id) r
  left join public.truck_types tt on tt.slug = p_b.truck_type_slug
$$;
revoke all on function app.owner_load_json(public.bookings, bigint, text, public.booking_offers) from public, anon, authenticated;

/**
 * The load board. p (all optional): from, to, truck_type, date (YYYY-MM-DD).
 * {invitations, loads, verified}: invitations are pending offers to this
 * owner; loads match the owner's truck types and lanes (declared lane, home
 * city or near it, or a return load from where a truck is heading).
 */
create or replace function public.portal_owner_loads(p jsonb default '{}'::jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter();
  v_types text[];
  v_radius numeric := app.setting_num(v_t.client_account_id, 'dispatch_home_radius_km', 150);
  v_home_lat double precision;
  v_home_lng double precision;
  v_from text := lower(nullif(btrim(coalesce(p ->> 'from', '')), ''));
  v_to text := lower(nullif(btrim(coalesce(p ->> 'to', '')), ''));
  v_type text := nullif(p ->> 'truck_type', '');
  v_day date := nullif(p ->> 'date', '')::date;
  v_inv jsonb;
  v_loads jsonb;
begin
  select coalesce(array_agg(distinct x), '{}') into v_types
  from (select unnest(v_t.preferred_truck_types) x
        union select k.truck_type_slug from public.trucks k where k.transporter_id = v_t.id and k.status <> 'inactive') s;
  select sa.lat, sa.lng into v_home_lat, v_home_lng from public.service_areas sa where lower(sa.name) = lower(v_t.home_city) limit 1;

  select coalesce(jsonb_agg(app.owner_load_json(b, o.offered_rate_paise, 'invited', o) order by b.pickup_window_start), '[]')
    into v_inv
  from public.booking_offers o
  join public.bookings b on b.id = o.booking_id
  where o.transporter_id = v_t.id and o.status = 'pending' and coalesce(o.expires_at, 'infinity') > now()
    and b.status = 'offered' and b.transporter_id is null;

  with open_loads as (
    select b.*, r.from_city, r.to_city, r.from_lat, r.from_lng
    from public.bookings b
    cross join lateral app.booking_route(b.id) r
    where b.client_account_id = v_t.client_account_id
      and b.status in ('confirmed', 'offered')
      and app.board_is_open(b)
      and b.truck_type_slug = any (v_types)
      and not exists (select 1 from public.shipper_transporter_rules x where x.shipper_id = b.shipper_id
                      and x.transporter_id = v_t.id and x.rule = 'blocked')
      and not exists (select 1 from public.booking_offers o where o.booking_id = b.id and o.transporter_id = v_t.id
                      and o.status in ('pending', 'declined'))
  ),
  matched as (
    select l.*,
      case
        when exists (select 1 from public.bookings mb cross join lateral app.booking_route(mb.id) mr
                     where mb.transporter_id = v_t.id
                       and mb.status in ('assigned', 'reached_pickup', 'loaded', 'in_transit', 'reached_drop', 'unloaded')
                       and lower(mr.to_city) = lower(l.from_city)) then 'return_load'
        when exists (select 1 from jsonb_array_elements(case when jsonb_typeof(v_t.service_lanes) = 'array'
                       then v_t.service_lanes else '[]'::jsonb end) x
                     where lower(x ->> 'from') = lower(l.from_city)
                       and (x ->> 'to' = '*' or lower(x ->> 'to') = lower(l.to_city))) then 'your_lane'
        when lower(v_t.home_city) = lower(l.from_city)
          or coalesce(app.distance_km(v_home_lat, v_home_lng, l.from_lat, l.from_lng), v_radius + 1) <= v_radius
          then 'near_you'
      end as match
    from open_loads l
  )
  select coalesce(jsonb_agg(app.owner_load_json(b, app.board_rate(b), m.match, null)
      order by case m.match when 'return_load' then 0 when 'your_lane' then 1 else 2 end, b.pickup_window_start), '[]')
    into v_loads
  from matched m
  join public.bookings b on b.id = m.id
  where m.match is not null
    and (v_from is null or lower(m.from_city) like v_from || '%')
    and (v_to is null or lower(m.to_city) like v_to || '%')
    and (v_type is null or m.truck_type_slug = v_type)
    and (v_day is null or (m.pickup_window_start at time zone 'Asia/Kolkata')::date = v_day);

  return jsonb_build_object('invitations', v_inv, 'loads', v_loads, 'verified', v_t.status = 'active',
    'status', v_t.status, 'truck_types', to_jsonb(v_types));
end;
$$;
revoke all on function public.portal_owner_loads(jsonb) from public, anon;
grant execute on function public.portal_owner_loads(jsonb) to authenticated;

/**
 * Accepts a load at the rate shown (an invitation's rate, else the board
 * rate). Locks the booking, so of two owners accepting at once only one
 * wins; the unique index on accepted offers backs this up. p_rate_paise must
 * equal the rate now on offer.
 */
create or replace function public.portal_owner_accept(p_ref text, p_rate_paise bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter();
  v_b public.bookings;
  v_o public.booking_offers;
  v_rate bigint;
  v_other record;
  v_text text;
begin
  select * into v_b from public.bookings b
  where b.client_account_id = v_t.client_account_id and b.ref = upper(btrim(coalesce(p_ref, '')))
  for update;
  if v_b.id is null or exists (select 1 from public.shipper_transporter_rules x where x.shipper_id = v_b.shipper_id
                               and x.transporter_id = v_t.id and x.rule = 'blocked') then
    raise exception 'Load not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  if v_b.transporter_id is not null or v_b.status not in ('confirmed', 'offered')
     or exists (select 1 from public.booking_offers o where o.booking_id = v_b.id and o.status = 'accepted') then
    raise exception 'Another truck owner took this load' using errcode = 'P0001', hint = 'already_taken';
  end if;
  if v_t.status <> 'active' then
    raise exception 'We are still checking your papers. You can accept loads once you are verified.'
      using errcode = '42501', hint = 'not_verified';
  end if;
  select * into v_o from public.booking_offers o where o.booking_id = v_b.id and o.transporter_id = v_t.id
    and o.status = 'pending' and coalesce(o.expires_at, 'infinity') > now()
  order by o.created_at desc limit 1;
  if v_o.id is null and not app.board_is_open(v_b) then
    raise exception 'This load is no longer on the board' using errcode = 'P0001', hint = 'not_open';
  end if;
  if v_o.id is null and not (v_b.truck_type_slug = any (v_t.preferred_truck_types)
      or exists (select 1 from public.trucks k where k.transporter_id = v_t.id and k.truck_type_slug = v_b.truck_type_slug)) then
    raise exception 'Load not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  if not app.owner_has_ready_truck(v_t.id, v_b.truck_type_slug,
      (v_b.pickup_window_start at time zone 'Asia/Kolkata')::date) then
    raise exception 'You need a free % truck with valid papers on the pickup date', v_b.truck_type_slug
      using errcode = '23514', hint = 'no_truck';
  end if;
  v_rate := coalesce(v_o.offered_rate_paise, app.board_rate(v_b));
  if p_rate_paise is distinct from v_rate then
    raise exception 'The rate is now %', v_rate using errcode = '23514', hint = 'rate_changed';
  end if;
  if v_rate >= v_b.shipper_fare_paise then
    raise exception 'Load not found' using errcode = 'P0002', hint = 'not_found';
  end if;

  v_text := 'Accepted by ' || v_t.name || ' on the truck owner portal';
  if v_b.status = 'confirmed' then
    perform app.owner_move_booking(v_b.id, 'offered', 'Taken from the load board');
    perform set_config('app.reason', 'Taken from the load board', true);
    update public.bookings set first_offered_at = coalesce(first_offered_at, now()) where id = v_b.id;
  end if;
  if v_o.id is null then
    perform set_config('app.reason', 'Load board acceptance', true);
    insert into public.booking_offers (client_account_id, booking_id, transporter_id, offered_rate_paise, channel,
      status, expires_at, batch, created_by)
    values (v_b.client_account_id, v_b.id, v_t.id, v_rate, 'app', 'pending', now(),
      coalesce((select max(o.batch) from public.booking_offers o where o.booking_id = v_b.id), 0) + 1, auth.uid())
    returning * into v_o;
  end if;
  perform set_config('app.reason', 'Offer accepted on the portal at Rs ' || to_char(v_rate / 100.0, 'FM99,99,99,990'), true);
  update public.booking_offers set status = 'accepted', accepted_rate_paise = v_rate, responded_at = now(),
    responded_via = 'app'
  where id = v_o.id;
  perform set_config('app.booking_transition', 'on', true);
  perform set_config('app.reason', v_text, true);
  update public.bookings set status = 'accepted', status_changed_at = now(), status_reason = v_text,
    sla_due_at = now() + make_interval(mins => coalesce((select s.sla_minutes from public.booking_states s
      where s.key = 'accepted'), 0)),
    transporter_id = v_t.id, transporter_cost_paise = v_rate, accepted_at = now()
  where id = v_b.id;
  perform set_config('app.booking_transition', 'off', true);

  for v_other in
    select o.id, o.transporter_id from public.booking_offers o
    where o.booking_id = v_b.id and o.id <> v_o.id and o.status in ('pending', 'countered')
  loop
    perform set_config('app.reason', 'Load assigned to another transporter', true);
    update public.booking_offers set status = 'withdrawn', decline_reason = 'Already assigned' where id = v_other.id;
    perform app.queue_transporter_message(v_b.client_account_id, v_other.transporter_id, v_b.id, 'load_taken',
      'Load ' || v_b.ref || ' is already assigned. Thank you.', null);
  end loop;
  if v_b.owner_staff_id is not null then
    insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
    values (v_b.client_account_id, v_b.owner_staff_id, 'system', 'Load ' || v_b.ref || ' accepted on the portal',
      v_t.name || ' accepted at Rs ' || to_char(v_rate / 100.0, 'FM99,99,99,990') || '. They will pick the truck.',
      '/bookings/' || v_b.id);
  end if;
  return public.portal_owner_trip(v_b.ref);
end;
$$;

/** Declines an invitation with a reason. */
create or replace function public.portal_owner_decline(p_ref text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter();
  v_o public.booking_offers;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  select o.* into v_o from public.booking_offers o
  join public.bookings b on b.id = o.booking_id
  where b.client_account_id = v_t.client_account_id and b.ref = upper(btrim(coalesce(p_ref, '')))
    and o.transporter_id = v_t.id and o.status = 'pending'
  order by o.created_at desc limit 1
  for update of o;
  if v_o.id is null then
    raise exception 'Invitation not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  if char_length(v_reason) not between 3 and 200 then
    raise exception 'Tell us why' using errcode = '22023', hint = 'reason_required';
  end if;
  perform set_config('app.reason', 'Declined on the portal: ' || v_reason, true);
  update public.booking_offers set status = 'declined', decline_reason = v_reason, responded_at = now(),
    responded_via = 'app'
  where id = v_o.id;
  return public.portal_owner_loads('{}'::jsonb);
end;
$$;
revoke all on function public.portal_owner_decline(text, text) from public, anon;
grant execute on function public.portal_owner_decline(text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Trips.
-- ---------------------------------------------------------------------------
create or replace function app.owner_trip_row(p_b public.bookings)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'ref', p_b.ref, 'status', p_b.status, 'from_city', r.from_city, 'to_city', r.to_city,
    'truck_type', p_b.truck_type_slug, 'pickup_from', p_b.pickup_window_start, 'pickup_to', p_b.pickup_window_end,
    'rate_paise', p_b.transporter_cost_paise, 'vehicle_number', k.vehicle_number, 'driver', d.name,
    'accepted_at', p_b.accepted_at,
    'to_do', case
      when p_b.status = 'accepted' then 'assign'
      when p_b.status in ('loaded', 'in_transit', 'reached_drop', 'unloaded')
        and exists (select 1 from public.lorry_receipts l where l.booking_id = p_b.id and l.signed_path is null)
        then 'signed_lr'
      when p_b.status = 'unloaded' then 'pod'
      when p_b.status = 'pod_collected' and (select pd.status from public.pods pd where pd.booking_id = p_b.id
        order by pd.created_at desc limit 1) = 'rejected' then 'pod'
    end)
  from app.booking_route(p_b.id) r
  left join public.trucks k on k.id = p_b.truck_id
  left join public.drivers d on d.id = p_b.driver_id
$$;
revoke all on function app.owner_trip_row(public.bookings) from public, anon, authenticated;

/** The owner's trips: running first, then done. */
create or replace function public.portal_owner_trips(p_limit integer default 50, p_offset integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter();
begin
  return coalesce((
    select jsonb_agg(app.owner_trip_row(b) order by
      (b.status in ('accepted', 'assigned', 'reached_pickup', 'loaded', 'in_transit', 'reached_drop', 'unloaded')) desc,
      b.pickup_window_start desc)
    from (select * from public.bookings b where b.transporter_id = v_t.id
          order by (b.status in ('accepted', 'assigned', 'reached_pickup', 'loaded', 'in_transit', 'reached_drop',
            'unloaded')) desc, b.pickup_window_start desc
          limit least(greatest(p_limit, 1), 100) offset greatest(p_offset, 0)) b), '[]'::jsonb);
end;
$$;
revoke all on function public.portal_owner_trips(integer, integer) from public, anon;
grant execute on function public.portal_owner_trips(integer, integer) to authenticated;

/** One trip: route with addresses, milestones, papers, assignable trucks and drivers, and its money. */
create or replace function public.portal_owner_trip(p_ref text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_b public.bookings := app.owner_booking(p_ref);
  v_day date := (v_b.pickup_window_start at time zone 'Asia/Kolkata')::date;
  v_route record;
  v_tr public.trips;
  v_lr public.lorry_receipts;
begin
  select * into v_route from app.booking_route(v_b.id);
  select * into v_tr from public.trips where booking_id = v_b.id;
  select * into v_lr from public.lorry_receipts where booking_id = v_b.id;
  return app.owner_trip_row(v_b) || jsonb_build_object(
    'pickup_address', v_route.pickup_address, 'pickup_contact', v_route.pickup_contact,
    'drop_address', v_route.drop_address,
    'material', v_b.material, 'weight_tonnes', v_b.weight_tonnes, 'packages', v_b.packages,
    'instructions', v_b.instructions,
    'milestones', jsonb_build_object('assigned', v_b.assigned_at, 'reached_pickup', v_tr.reached_pickup_at,
      'loaded', v_tr.loaded_at, 'reached_drop', v_tr.reached_drop_at, 'unloaded', v_tr.unloaded_at),
    'eta', v_tr.eta, 'last_location', v_tr.last_location_text,
    'lr', case when v_lr.id is not null then jsonb_build_object('number', v_lr.lr_number, 'issued_at', v_lr.issued_at,
      'signed', v_lr.signed_path is not null, 'signed_at', v_lr.signed_at) end,
    'pods', coalesce((select jsonb_agg(jsonb_build_object('status', pd.status, 'received_by', pd.received_by,
        'at', pd.created_at, 'reason', pd.rejection_reason,
        'files', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.file_name)) from public.pod_files f
          where f.pod_id = pd.id), '[]'::jsonb)) order by pd.created_at desc)
      from public.pods pd where pd.booking_id = v_b.id), '[]'::jsonb),
    'assignable', case when v_b.status = 'accepted' then jsonb_build_object(
      'trucks', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'vehicle_number', k.vehicle_number,
          'ok', k.status = 'available' and app.truck_is_dispatchable(k.id, v_day),
          'reason', case when k.status <> 'available' then 'Not free (' || replace(k.status, '_', ' ') || ')'
                         when not app.truck_is_dispatchable(k.id, v_day) then 'Papers not valid on the pickup date' end)
          order by k.vehicle_number)
        from public.trucks k where k.transporter_id = v_b.transporter_id and k.truck_type_slug = v_b.truck_type_slug
          and k.status <> 'inactive'), '[]'::jsonb),
      'drivers', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'phone_masked', d.phone_masked,
          'ok', d.status = 'active' and coalesce(d.licence_expiry, '-infinity') >= v_day,
          'reason', case when d.status <> 'active' then 'Not active'
                         when coalesce(d.licence_expiry, '-infinity') < v_day then 'Licence not checked or not valid on the pickup date' end)
          order by d.name)
        from public.drivers d where d.transporter_id = v_b.transporter_id and d.status <> 'inactive'), '[]'::jsonb)) end,
    'money', coalesce((select jsonb_agg(jsonb_build_object('kind', y.kind, 'amount_paise', y.amount_paise,
        'deductions_paise', y.deductions_paise, 'deduction_reason', y.deduction_reason, 'due_on', y.due_on,
        'status', y.status) order by y.created_at)
      from public.payables y where y.booking_id = v_b.id and y.transporter_id = v_b.transporter_id
        and y.status <> 'cancelled'), '[]'::jsonb));
end;
$$;
revoke all on function public.portal_owner_trip(text) from public, anon;
grant execute on function public.portal_owner_trip(text) to authenticated;
revoke all on function public.portal_owner_accept(text, bigint) from public, anon;
grant execute on function public.portal_owner_accept(text, bigint) to authenticated;

/** Picks the truck and driver for an accepted load (the console's checks). */
create or replace function public.portal_owner_assign(p_ref text, p_truck uuid, p_driver uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings := app.owner_booking(p_ref, true);
  v_k public.trucks;
begin
  if v_b.status <> 'accepted' then
    raise exception 'The truck is already picked for this trip' using errcode = '23514', hint = 'invalid_state';
  end if;
  select * into v_k from public.trucks where id = p_truck and transporter_id = v_b.transporter_id for update;
  if v_k.id is null or v_k.truck_type_slug <> v_b.truck_type_slug then
    raise exception 'Pick a % truck of yours', v_b.truck_type_slug using errcode = '23514', hint = 'invalid_truck';
  end if;
  if v_k.status <> 'available' then
    raise exception 'This truck is not free' using errcode = '23514', hint = 'invalid_truck';
  end if;
  if not app.truck_is_dispatchable(v_k.id, (v_b.pickup_window_start at time zone 'Asia/Kolkata')::date) then
    raise exception 'This truck''s papers are not valid on the pickup date' using errcode = '23514',
      hint = 'truck_not_dispatchable';
  end if;
  perform app.check_driver(v_b, p_driver);

  perform set_config('app.reason', 'Truck picked by the owner on the portal', true);
  perform set_config('app.booking_transition', 'on', true);
  update public.bookings set status = 'assigned', status_changed_at = now(),
    status_reason = 'Truck picked by the owner on the portal',
    sla_due_at = now() + make_interval(mins => coalesce((select s.sla_minutes from public.booking_states s
      where s.key = 'assigned'), 0)),
    truck_id = p_truck, driver_id = p_driver, assigned_at = now()
  where id = v_b.id;
  perform set_config('app.booking_transition', 'off', true);
  update public.trucks set status = 'on_trip' where id = p_truck;
  insert into public.trips (client_account_id, booking_id, truck_id, driver_id, created_by)
  values (v_b.client_account_id, v_b.id, p_truck, p_driver, auth.uid())
  on conflict (booking_id) do update set truck_id = excluded.truck_id, driver_id = excluded.driver_id;
  perform app.queue_assignment_messages(v_b.id, 'assigned', null);
  if v_b.owner_staff_id is not null then
    insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
    values (v_b.client_account_id, v_b.owner_staff_id, 'system', 'Truck picked for ' || v_b.ref,
      'The owner picked ' || v_k.vehicle_number || ' on the portal.', '/bookings/' || v_b.id);
  end if;
  return public.portal_owner_trip(v_b.ref);
end;
$$;
revoke all on function public.portal_owner_assign(text, uuid, uuid) from public, anon;
grant execute on function public.portal_owner_assign(text, uuid, uuid) to authenticated;

/** Where a trip upload goes: lr_signed (trip-documents) or pod (pod-files). */
create or replace function public.portal_owner_trip_upload_path(p_ref text, p_kind text, p_mime text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings := app.owner_booking(p_ref);
  v_ext text;
begin
  if p_mime not in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp') then
    raise exception 'Upload a PDF or a photo' using errcode = '22023', hint = 'file_type';
  end if;
  v_ext := case p_mime when 'application/pdf' then '.pdf' when 'image/png' then '.png' when 'image/webp' then '.webp'
    else '.jpg' end;
  if p_kind = 'lr_signed' then
    if not exists (select 1 from public.lorry_receipts where booking_id = v_b.id)
       or v_b.status not in ('loaded', 'in_transit', 'reached_drop', 'unloaded', 'pod_collected') then
      raise exception 'The signed LR is added after loading' using errcode = '23514', hint = 'invalid_state';
    end if;
    return jsonb_build_object('bucket', 'trip-documents',
      'path', v_b.client_account_id || '/' || v_b.id || '/lr-signed/' || gen_random_uuid() || v_ext);
  elsif p_kind = 'pod' then
    if v_b.status not in ('unloaded', 'pod_collected') then
      raise exception 'The POD is added once the load is unloaded' using errcode = '23514', hint = 'invalid_state';
    end if;
    return jsonb_build_object('bucket', 'pod-files',
      'path', v_b.client_account_id || '/' || v_b.id || '/' || gen_random_uuid() || v_ext);
  end if;
  raise exception 'Unknown upload' using errcode = '22023';
end;
$$;
revoke all on function public.portal_owner_trip_upload_path(text, text, text) from public, anon;
grant execute on function public.portal_owner_trip_upload_path(text, text, text) to authenticated;

create or replace function public.portal_owner_save_signed_lr(p_ref text, p_path text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings := app.owner_booking(p_ref, true);
begin
  if not exists (select 1 from public.lorry_receipts where booking_id = v_b.id) then
    raise exception 'The LR is issued when the truck is loaded' using errcode = '23514', hint = 'no_lr';
  end if;
  if v_b.status not in ('loaded', 'in_transit', 'reached_drop', 'unloaded', 'pod_collected') then
    raise exception 'The signed LR can no longer be changed here' using errcode = '23514', hint = 'invalid_state';
  end if;
  if not app.trip_file_ok(v_b, 'lr-signed', p_path) then
    raise exception 'The signed LR was not uploaded. Try again.' using errcode = '23514', hint = 'file';
  end if;
  perform set_config('app.reason', 'Signed LR uploaded by the owner', true);
  update public.lorry_receipts set signed_path = p_path, signed_at = now(), signed_by = null where booking_id = v_b.id;
  return public.portal_owner_trip(v_b.ref);
end;
$$;
revoke all on function public.portal_owner_save_signed_lr(text, text) from public, anon;
grant execute on function public.portal_owner_save_signed_lr(text, text) to authenticated;

/**
 * Submits the POD (source 'owner') into the console's POD check. p:
 * received_by, received_at, packages_received, shortage_notes, damage_notes,
 * files [{path, name, mime}] already uploaded to pod-files.
 */
create or replace function public.portal_owner_submit_pod(p_ref text, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings := app.owner_booking(p_ref, true);
  v_latest public.pods;
  v_id uuid;
  v_f jsonb;
  v_prefix text := v_b.client_account_id || '/' || v_b.id || '/';
begin
  select * into v_latest from public.pods where booking_id = v_b.id order by created_at desc limit 1;
  if not (v_b.status = 'unloaded' or (v_b.status = 'pod_collected' and v_latest.status = 'rejected')) then
    raise exception 'The POD is added once the load is unloaded' using errcode = '23514', hint = 'invalid_state';
  end if;
  if jsonb_typeof(p -> 'files') <> 'array' or jsonb_array_length(p -> 'files') = 0
     or jsonb_array_length(p -> 'files') > 10 then
    raise exception 'Attach 1 to 10 POD photos or PDFs' using errcode = '23514', hint = 'files_required';
  end if;
  if coalesce(char_length(btrim(p ->> 'received_by')), 0) < 2 then
    raise exception 'Who received the load?' using errcode = '23502', hint = 'required_field';
  end if;
  for v_f in select * from jsonb_array_elements(p -> 'files') loop
    if left(coalesce(v_f ->> 'path', ''), char_length(v_prefix)) <> v_prefix
       or not exists (select 1 from storage.objects o where o.bucket_id = 'pod-files' and o.name = v_f ->> 'path')
       or exists (select 1 from public.pod_files f where f.storage_path = v_f ->> 'path') then
      raise exception 'A POD file was not uploaded. Try again.' using errcode = '23514', hint = 'file';
    end if;
  end loop;

  perform set_config('app.reason', 'POD submitted by the owner', true);
  insert into public.pods (client_account_id, booking_id, received_by, received_at, packages_received,
    shortage_notes, damage_notes, source, created_by)
  values (v_b.client_account_id, v_b.id, left(btrim(p ->> 'received_by'), 120),
    coalesce((p ->> 'received_at')::timestamptz, now()), (p ->> 'packages_received')::integer,
    nullif(left(btrim(coalesce(p ->> 'shortage_notes', '')), 500), ''),
    nullif(left(btrim(coalesce(p ->> 'damage_notes', '')), 500), ''), 'owner', auth.uid())
  returning id into v_id;
  insert into public.pod_files (client_account_id, pod_id, booking_id, storage_path, file_name, mime_type, created_by)
  select v_b.client_account_id, v_id, v_b.id, f ->> 'path', left(f ->> 'name', 200),
    case when f ->> 'mime' in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') then f ->> 'mime' end, auth.uid()
  from jsonb_array_elements(p -> 'files') f;
  if v_b.status = 'unloaded' then
    perform app.owner_move_booking(v_b.id, 'pod_collected', 'POD submitted by the owner');
  end if;
  insert into public.trip_events (client_account_id, trip_id, kind, source, payload, created_by)
  select v_b.client_account_id, tr.id, 'note', 'agent',
    jsonb_build_object('text', 'POD submitted by the owner, received by ' || btrim(p ->> 'received_by')), auth.uid()
  from public.trips tr where tr.booking_id = v_b.id;
  return public.portal_owner_trip(v_b.ref);
end;
$$;
revoke all on function public.portal_owner_submit_pod(text, jsonb) from public, anon;
grant execute on function public.portal_owner_submit_pod(text, jsonb) to authenticated;

/** The trip's LR, for the Edge Function to draw (no prices on an LR). */
create or replace function public.portal_owner_lr_document(p_ref text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_b public.bookings := app.owner_booking(p_ref);
  v_lr public.lorry_receipts;
begin
  select * into v_lr from public.lorry_receipts where booking_id = v_b.id;
  if v_lr.id is null then
    raise exception 'The LR is issued when the truck is loaded' using errcode = 'P0002', hint = 'no_lr';
  end if;
  return jsonb_build_object('number', v_lr.lr_number, 'issued_at', v_lr.issued_at, 'details', v_lr.details,
    'path', v_lr.client_account_id || '/' || v_lr.booking_id || '/lr/' || v_lr.lr_number || '.pdf');
end;
$$;
revoke all on function public.portal_owner_lr_document(text) from public, anon;
grant execute on function public.portal_owner_lr_document(text) to authenticated;

/** A trip file for the Edge Function to sign: lr_signed or pod_file (p_id). */
create or replace function public.portal_owner_trip_file(p_ref text, p_kind text, p_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_b public.bookings := app.owner_booking(p_ref);
  v_path text;
  v_name text;
  v_bucket text := 'trip-documents';
begin
  if p_kind = 'lr_signed' then
    select signed_path, lr_number || '-signed' into v_path, v_name from public.lorry_receipts where booking_id = v_b.id;
  elsif p_kind = 'pod_file' then
    select f.storage_path, coalesce(f.file_name, 'pod'), 'pod-files' into v_path, v_name, v_bucket
    from public.pod_files f where f.id = p_id and f.booking_id = v_b.id;
  end if;
  if v_path is null then
    raise exception 'File not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  return jsonb_build_object('bucket', v_bucket, 'path', v_path, 'name', v_name);
end;
$$;
revoke all on function public.portal_owner_trip_file(text, text, uuid) from public, anon;
grant execute on function public.portal_owner_trip_file(text, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Money.
-- ---------------------------------------------------------------------------
/** What the owner is owed and has been paid: payables per trip and payouts with UTR. */
create or replace function public.portal_owner_money()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_t public.transporters := app.owner_transporter();
begin
  return jsonb_build_object(
    'due_paise', coalesce((select sum(y.amount_paise - y.deductions_paise) from public.payables y
      where y.transporter_id = v_t.id and y.status in ('open', 'in_payout')), 0),
    'paid_30_days_paise', coalesce((select sum(o.amount_paise) from public.payouts o
      where o.transporter_id = v_t.id and o.status = 'paid' and o.paid_at > now() - interval '30 days'), 0),
    'payables', coalesce((select jsonb_agg(jsonb_build_object(
        'trip_ref', b.ref, 'kind', y.kind, 'amount_paise', y.amount_paise, 'deductions_paise', y.deductions_paise,
        'deduction_reason', y.deduction_reason, 'due_on', y.due_on, 'status', y.status,
        'payout_ref', (select o.ref from public.payouts o where y.id = any (o.payable_ids)
                       and o.status in ('requested', 'approved', 'paid') order by o.created_at desc limit 1))
        order by y.due_on desc, b.ref, y.kind)
      from public.payables y join public.bookings b on b.id = y.booking_id
      where y.transporter_id = v_t.id and y.status <> 'cancelled'
        and y.created_at > now() - interval '180 days'), '[]'::jsonb),
    'payouts', coalesce((select jsonb_agg(jsonb_build_object(
        'ref', o.ref, 'gross_paise', o.gross_paise, 'tds_paise', o.tds_paise, 'amount_paise', o.amount_paise,
        'status', case when o.status in ('requested', 'approved') then 'processing' else o.status end,
        'utr', o.utr, 'paid_on', o.paid_on, 'account_masked', ba.account_masked,
        'trips', (select jsonb_agg(distinct b.ref) from public.payables y join public.bookings b on b.id = y.booking_id
                  where y.id = any (o.payable_ids)))
        order by o.created_at desc)
      from public.payouts o left join public.transporter_bank_accounts ba on ba.id = o.bank_account_id
      where o.transporter_id = v_t.id and o.status <> 'rejected'
        and o.created_at > now() - interval '180 days'), '[]'::jsonb));
end;
$$;
revoke all on function public.portal_owner_money() from public, anon;
grant execute on function public.portal_owner_money() to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Console.
-- ---------------------------------------------------------------------------
/** Load board state of a booking for the dispatch desk. */
create or replace function public.ops_load_board(p_booking uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
begin
  select * into v_b from public.bookings where id = p_booking;
  if not found or not app.has_permission(v_b.client_account_id, 'dispatch.view') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'open', app.board_is_open(v_b), 'setting', v_b.board_open,
    'auto_open', coalesce((app.setting(v_b.client_account_id, 'load_board') ->> 'auto_open')::boolean, true),
    'rate_paise', app.board_rate(v_b), 'rate_set', v_b.board_rate_paise is not null,
    'target_paise', app.booking_target_paise(v_b),
    'accepted_on_portal', exists (select 1 from public.booking_offers o where o.booking_id = v_b.id
                                  and o.status = 'accepted' and o.responded_via = 'app'));
end;
$$;
revoke all on function public.ops_load_board(uuid) from public, anon;
grant execute on function public.ops_load_board(uuid) to authenticated;

/** Puts a booking on or off the load board, optionally with its own rate (inside the margin rule). */
create or replace function public.ops_set_load_board(p_booking uuid, p_open boolean, p_rate_paise bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or not app.has_permission(v_b.client_account_id, 'dispatch.edit') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  if v_b.status not in ('requested', 'confirmed', 'offered') then
    raise exception 'This booking is % and is no longer on the board', v_b.status using errcode = '23514',
      hint = 'invalid_state';
  end if;
  if p_rate_paise is not null and (p_rate_paise <= 0 or p_rate_paise >= v_b.shipper_fare_paise
      or not app.cost_within_margin(v_b, p_rate_paise)) then
    raise exception 'The board rate must leave the minimum margin' using errcode = '23514', hint = 'invalid_rate';
  end if;
  perform set_config('app.reason', case when p_open then 'Put on the load board' else 'Taken off the load board' end
    || coalesce(' at Rs ' || to_char(p_rate_paise / 100.0, 'FM99,99,99,990'), ''), true);
  update public.bookings set board_open = p_open, board_rate_paise = p_rate_paise where id = p_booking;
  return public.ops_load_board(p_booking);
end;
$$;
revoke all on function public.ops_set_load_board(uuid, boolean, bigint) from public, anon;
grant execute on function public.ops_set_load_board(uuid, boolean, bigint) to authenticated;

/** Portal access for a transporter: logins and waiting grants. */
create or replace function public.ops_owner_access(p_transporter uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_account uuid;
begin
  select client_account_id into v_account from public.transporters where id = p_transporter;
  if v_account is null or not app.has_permission(v_account, 'transporters.view') then
    raise exception 'Transporter not found' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'phone_masked', app.mask_phone(x.phone_e164),
      'contact', (select c.name from public.transporter_contacts c where c.transporter_id = x.transporter_id
                  and c.phone_e164 = x.phone_e164 limit 1),
      'joined', x.user_id is not null, 'claimed_at', x.claimed_at, 'created_at', x.created_at)
      order by x.created_at)
    from public.transporter_portal_access x where x.transporter_id = p_transporter and x.active), '[]'::jsonb);
end;
$$;
revoke all on function public.ops_owner_access(uuid) from public, anon;
grant execute on function public.ops_owner_access(uuid) to authenticated;

/** Gives one of the transporter's contacts portal access (claimed when they sign in with that number). */
create or replace function public.ops_grant_owner_access(p_transporter uuid, p_contact uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_t public.transporters;
  v_c public.transporter_contacts;
begin
  select * into v_t from public.transporters where id = p_transporter for update;
  if v_t.id is null or not app.has_permission(v_t.client_account_id, 'transporters.edit') then
    raise exception 'Transporter not found' using errcode = '42501';
  end if;
  if v_t.status = 'blacklisted' or v_t.merged_into is not null then
    raise exception 'This transporter cannot have portal access' using errcode = '23514', hint = 'invalid_state';
  end if;
  select * into v_c from public.transporter_contacts where id = p_contact and transporter_id = p_transporter;
  if v_c.id is null then
    raise exception 'Pick one of this transporter''s contacts' using errcode = '23514', hint = 'invalid_contact';
  end if;
  if exists (select 1 from public.transporter_portal_access x where x.phone_e164 = v_c.phone_e164 and x.active) then
    raise exception 'This number already has portal access' using errcode = '23505', hint = 'duplicate';
  end if;
  if exists (select 1 from public.portal_memberships m join public.mobile_profiles p on p.user_id = m.user_id
             where m.active and p.phone_e164 = v_c.phone_e164) then
    raise exception 'This number books trucks on the portal for a company' using errcode = '23505',
      hint = 'shipper_account';
  end if;
  perform set_config('app.reason', 'Portal access given to ' || v_c.name, true);
  insert into public.transporter_portal_access (client_account_id, transporter_id, phone_e164, granted_by)
  values (v_t.client_account_id, v_t.id, v_c.phone_e164, app.my_staff_id(v_t.client_account_id));
  return public.ops_owner_access(p_transporter);
end;
$$;
revoke all on function public.ops_grant_owner_access(uuid, uuid) from public, anon;
grant execute on function public.ops_grant_owner_access(uuid, uuid) to authenticated;

create or replace function public.ops_revoke_owner_access(p_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.transporter_portal_access;
begin
  select * into v from public.transporter_portal_access where id = p_id and active for update;
  if v.id is null or not app.has_permission(v.client_account_id, 'transporters.edit') then
    raise exception 'Not found' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'Give a reason (at least 5 characters)' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  update public.transporter_portal_access set active = false, revoked_reason = btrim(p_reason) where id = p_id;
  return public.ops_owner_access(v.transporter_id);
end;
$$;
revoke all on function public.ops_revoke_owner_access(uuid, text) from public, anon;
grant execute on function public.ops_revoke_owner_access(uuid, text) to authenticated;
