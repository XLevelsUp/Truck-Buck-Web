-- Ops Phase 4: booking desk.
--
-- 1. Provisional settings: fare adjustment limits per role, transporter
--    target cost %, quote validity. Business values the client has not
--    decided yet; editable on the Settings screen.
-- 2. Quotes are priced on the server only. The fare-quote Edge Function
--    runs priceQuote() (@truckbuck/pricing, shared with the website) and
--    saves the result through ops_save_quote_as (service role only). Staff
--    can't insert or edit quote amounts directly.
-- 3. Fare floor: an agent may go below the suggested fare only by their
--    role's limit. Lower needs an approved fare approval request, decided by
--    someone other than the requester (bookings.approve).
-- 4. Enquiries: round-robin assignment to available shipper-desk agents,
--    claim / release, first-contact SLA, status moves.
-- 5. ops_create_booking: one call creates N linked bookings (multi-truck),
--    their stops, accepts the quote and converts the enquiry.
-- 6. Quote sending: ops_prepare_quote_send marks the quote sent and queues
--    the WhatsApp template (sent by the phase 7 hub); the quote-pdf Edge
--    Function renders the PDF into the private quote-pdfs bucket.
-- 7. Cancel with reason and charge; booking timeline; shipper context.
-- Rollback: supabase/rollbacks/20261206090000_ops_booking_desk.down.sql

-- ---------------------------------------------------------------------------
-- 1. Settings (provisional).
-- ---------------------------------------------------------------------------
select set_config('app.reason', 'Phase 4 provisional settings (booking desk)', true);
insert into public.settings (client_account_id, key, value, description)
select a.id, d.key, d.value, d.description
from public.client_accounts a
cross join (values
  ('fare_adjust_limits', '{"shipper_agent":5,"team_lead":10,"ops_manager":20,"super_admin":100}'::jsonb,
   'PROVISIONAL. How far below the suggested fare (%) each role may quote without approval.'),
  ('target_cost_pct', '88'::jsonb,
   'PROVISIONAL. Transporter target cost as % of the shipper fare when the lane has no contract rate.'),
  ('quote_valid_hours', '24'::jsonb, 'PROVISIONAL. Hours a sent quote stays valid.')
) as d (key, value, description)
on conflict (client_account_id, key) do nothing;

create or replace function app.setting_num(p_account uuid, p_key text, p_default numeric)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select case when jsonb_typeof(value) = 'number' then value::text::numeric end
     from public.settings where client_account_id = p_account and key = p_key),
    p_default)
$$;
revoke all on function app.setting_num(uuid, text, numeric) from public, anon;
grant execute on function app.setting_num(uuid, text, numeric) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Quotes: server-priced.
-- ---------------------------------------------------------------------------
alter table public.quotes
  add column suggested_fare_paise bigint check (suggested_fare_paise is null or suggested_fare_paise > 0),
  add column gst_pct numeric(5, 2),
  add column distance_km numeric(8, 1),
  add column distance_source text check (distance_source is null or distance_source in ('google', 'approximate')),
  add column pickup_label text,
  add column drop_label text,
  add column from_city text,
  add column to_city text,
  add column pickup_at timestamptz,
  add column contract_rate_id uuid references public.contract_rates (id),
  add column pdf_path text,
  add column sent_at timestamptz;

-- Amounts only through the functions below; staff read them (column grants, RLS still applies).
revoke insert, update on public.quotes from authenticated;
grant select (suggested_fare_paise, gst_pct, distance_km, distance_source, pickup_label, drop_label,
  from_city, to_city, pickup_at, contract_rate_id, sent_at) on public.quotes to authenticated;

-- The bookings table records how the shipper confirmed, and any cancellation charge.
alter table public.bookings
  add column confirmed_via text check (confirmed_via is null or confirmed_via in ('call', 'whatsapp', 'link')),
  add column confirmation_ref text,
  add column cancellation_charge_paise bigint check (cancellation_charge_paise is null or cancellation_charge_paise >= 0);
-- Readable by staff; written only by ops_create_booking / ops_cancel_booking.
grant select (confirmed_via, confirmation_ref, cancellation_charge_paise) on public.bookings to authenticated;

/**
 * Saves a quote priced by the fare-quote Edge Function, acting as the agent
 * (p_user) so the audit log and created_by name them. Service role only.
 */
create or replace function public.ops_save_quote_as(p_user uuid, p_quote jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid := (p_quote ->> 'client_account_id')::uuid;
  v_id uuid;
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  if not (app.has_permission(v_account, 'quotes.create') or app.has_permission(v_account, 'bookings.create')) then
    raise exception 'Your role cannot price bookings' using errcode = '42501';
  end if;
  perform set_config('app.reason', 'Fare quote', true);
  insert into public.quotes (
    client_account_id, enquiry_id, shipper_id, truck_type_slug, shipper_fare_paise,
    suggested_fare_paise, transporter_target_paise, rate_card_version, breakdown, gst_pct,
    distance_km, distance_source, pickup_label, drop_label, from_city, to_city, pickup_at,
    contract_rate_id, valid_until, status
  ) values (
    v_account,
    nullif(p_quote ->> 'enquiry_id', '')::uuid,
    nullif(p_quote ->> 'shipper_id', '')::uuid,
    p_quote ->> 'truck_type_slug',
    (p_quote ->> 'suggested_fare_paise')::bigint,
    (p_quote ->> 'suggested_fare_paise')::bigint,
    nullif(p_quote ->> 'transporter_target_paise', '')::bigint,
    p_quote ->> 'rate_card_version',
    coalesce(p_quote -> 'breakdown', '{}'::jsonb),
    (p_quote ->> 'gst_pct')::numeric,
    (p_quote ->> 'distance_km')::numeric,
    p_quote ->> 'distance_source',
    p_quote ->> 'pickup_label',
    p_quote ->> 'drop_label',
    p_quote ->> 'from_city',
    p_quote ->> 'to_city',
    (p_quote ->> 'pickup_at')::timestamptz,
    nullif(p_quote ->> 'contract_rate_id', '')::uuid,
    now() + make_interval(hours => app.setting_num(v_account, 'quote_valid_hours', 24)::int),
    'draft'
  ) returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.ops_save_quote_as(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.ops_save_quote_as(uuid, jsonb) to service_role;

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
  return jsonb_build_object(
    'rate_card', v_card,
    'contract_rate', v_contract,
    'target_cost_pct', app.setting_num(p_account, 'target_cost_pct', 88),
    'fare_limit_pct', app.fare_adjust_limit_pct(p_account)
  );
end;
$$;
revoke all on function public.ops_quote_inputs(uuid, text, uuid, text, text) from public, anon;
grant execute on function public.ops_quote_inputs(uuid, text, uuid, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Fare floor and approvals.
-- ---------------------------------------------------------------------------
/** % below the suggested fare the caller's role may go without approval. */
create or replace function app.fare_adjust_limit_pct(p_account uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  -- The setting, else the provisional defaults (accounts created later have no row).
  select coalesce(
    (select (coalesce(
        (select s.value from public.settings s
         where s.client_account_id = p_account and s.key = 'fare_adjust_limits'),
        '{"shipper_agent":5,"team_lead":10,"ops_manager":20,"super_admin":100}'::jsonb
      ) ->> r.key)::numeric
     from public.roles r where r.id = app.my_role_id(p_account)),
    0)
$$;

create or replace function app.fare_floor_paise(p_account uuid, p_suggested bigint)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select ceil(p_suggested * (100 - least(greatest(app.fare_adjust_limit_pct(p_account), 0), 100)) / 100)::bigint
$$;

create table public.approval_requests (
  id                    uuid primary key default gen_random_uuid(),
  client_account_id     uuid not null references public.client_accounts (id),
  kind                  text not null default 'fare_below_floor' check (kind in ('fare_below_floor')),
  quote_id              uuid not null,
  requested_by          uuid not null references public.staff (id),
  requested_fare_paise  bigint not null check (requested_fare_paise > 0),
  floor_paise           bigint not null,
  suggested_paise       bigint not null,
  reason                text not null check (char_length(btrim(reason)) >= 5),
  status                text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by            uuid references public.staff (id),
  decided_at            timestamptz,
  decision_note         text,
  created_at            timestamptz not null default now(),
  created_by            uuid,
  updated_at            timestamptz not null default now(),
  updated_by            uuid,
  foreign key (quote_id, client_account_id) references public.quotes (id, client_account_id),
  check (decided_by is null or decided_by <> requested_by)
);
create index approval_requests_pending_idx on public.approval_requests (client_account_id, created_at)
  where status = 'pending';
create index approval_requests_quote_idx on public.approval_requests (quote_id, status);
select app.setup_ops_table('public.approval_requests', 'bookings');
revoke insert, update on public.approval_requests from authenticated;

/** Raises if p_fare is below the caller's floor for the quote and no approval covers it. */
create or replace function app.check_quote_fare(p_quote public.quotes, p_fare bigint)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_floor bigint := app.fare_floor_paise(p_quote.client_account_id, p_quote.suggested_fare_paise);
begin
  if p_fare is null or p_fare <= 0 then
    raise exception 'Enter a fare' using errcode = '23514';
  end if;
  if p_fare >= v_floor then
    return;
  end if;
  if exists (
    select 1 from public.approval_requests a
    where a.quote_id = p_quote.id and a.status = 'approved' and p_fare >= a.requested_fare_paise
  ) then
    return;
  end if;
  raise exception 'Fare is below your limit (lowest without approval: % paise). Ask a team lead to approve it.', v_floor
    using errcode = 'P0001', hint = 'fare_below_floor';
end;
$$;

create or replace function public.ops_request_fare_approval(p_quote uuid, p_fare bigint, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quote public.quotes;
  v_me uuid;
  v_id uuid;
  v_approver record;
begin
  select * into v_quote from public.quotes where id = p_quote;
  if not found or not app.has_permission(v_quote.client_account_id, 'bookings.create') then
    raise exception 'Quote not found' using errcode = '42501';
  end if;
  v_me := app.my_staff_id(v_quote.client_account_id);
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'Give a reason (at least 5 characters)' using errcode = 'P0001', hint = 'reason_required';
  end if;
  -- One open request per quote: a new one replaces the old.
  perform set_config('app.reason', 'Replaced by a new fare approval request', true);
  update public.approval_requests set status = 'cancelled'
  where quote_id = p_quote and status = 'pending';
  perform set_config('app.reason', btrim(p_reason), true);
  insert into public.approval_requests (client_account_id, quote_id, requested_by, requested_fare_paise,
    floor_paise, suggested_paise, reason)
  values (v_quote.client_account_id, p_quote, v_me, p_fare,
    app.fare_floor_paise(v_quote.client_account_id, v_quote.suggested_fare_paise),
    v_quote.suggested_fare_paise, btrim(p_reason))
  returning id into v_id;

  -- Tell everyone who can approve (team leads and up), except the requester.
  for v_approver in
    select s.id from public.staff s
    where s.client_account_id = v_quote.client_account_id and s.active and s.id <> v_me
      and app.role_has_permission(s.role_id, 'bookings.approve')
  loop
    insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
    values (v_quote.client_account_id, v_approver.id, 'approval',
      'Fare approval: ' || v_quote.ref,
      'Rs ' || to_char(p_fare / 100.0, 'FM99,99,99,990') || ' (suggested Rs ' ||
        to_char(v_quote.suggested_fare_paise / 100.0, 'FM99,99,99,990') || '). ' || btrim(p_reason),
      '/bookings/approvals');
  end loop;
  return v_id;
end;
$$;
revoke all on function public.ops_request_fare_approval(uuid, bigint, text) from public, anon;
grant execute on function public.ops_request_fare_approval(uuid, bigint, text) to authenticated;

create or replace function public.ops_decide_fare_approval(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.approval_requests;
  v_me uuid;
begin
  select * into v_req from public.approval_requests where id = p_id for update;
  if not found or not app.has_permission(v_req.client_account_id, 'bookings.approve') then
    raise exception 'Only a team lead or manager can decide fare approvals' using errcode = '42501';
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
  perform set_config('app.reason', coalesce(nullif(btrim(p_note), ''), 'Fare approved'), true);
  update public.approval_requests set
    status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = v_me, decided_at = now(), decision_note = nullif(btrim(p_note), '')
  where id = p_id;
  insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
  select v_req.client_account_id, v_req.requested_by, 'approval',
    case when p_approve then 'Fare approved' else 'Fare rejected' end,
    coalesce(nullif(btrim(p_note), ''), 'Rs ' || to_char(v_req.requested_fare_paise / 100.0, 'FM99,99,99,990')),
    '/bookings/new?quote=' || v_req.quote_id;
end;
$$;
revoke all on function public.ops_decide_fare_approval(uuid, boolean, text) from public, anon;
grant execute on function public.ops_decide_fare_approval(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Enquiries: assignment, claim, status.
-- ---------------------------------------------------------------------------
/**
 * Round robin among active shipper-desk agents who are Available, the one
 * assigned least recently first. Nobody available: the enquiry stays in the
 * team queue (unassigned). Sets the first-contact deadline.
 */
create or replace function app.enquiries_assign()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.first_contact_due_at := coalesce(new.first_contact_due_at,
    coalesce(new.created_at, now()) + make_interval(mins =>
      app.setting_num(new.client_account_id, 'enquiry_first_contact_minutes', 15)::int));
  if new.assigned_to is null and new.status = 'new' then
    select s.id into new.assigned_to
    from public.staff s
    join public.roles r on r.id = s.role_id and r.key = 'shipper_agent'
    join public.agent_presence p on p.staff_id = s.id and p.status = 'available'
    where s.client_account_id = new.client_account_id and s.active
    order by (select max(e.created_at) from public.enquiries e where e.assigned_to = s.id) asc nulls first, s.id
    limit 1;
  end if;
  return new;
end;
$$;
create trigger enquiries_assign before insert on public.enquiries
  for each row execute function app.enquiries_assign();

/** Claim (take) or release an enquiry. Taking someone else's needs bookings.approve (team leads and up). */
create or replace function public.ops_claim_enquiry(p_id uuid, p_claim boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enq public.enquiries;
  v_me uuid;
begin
  select * into v_enq from public.enquiries where id = p_id for update;
  if not found or not app.has_permission(v_enq.client_account_id, 'enquiries.edit') then
    raise exception 'Enquiry not found' using errcode = '42501';
  end if;
  v_me := app.my_staff_id(v_enq.client_account_id);
  if p_claim then
    if v_enq.assigned_to is not null and v_enq.assigned_to <> v_me
      and not app.has_permission(v_enq.client_account_id, 'bookings.approve') then
      raise exception 'Already assigned to someone else' using errcode = '42501';
    end if;
    perform set_config('app.reason', 'Claimed', true);
    update public.enquiries set assigned_to = v_me where id = p_id;
  else
    if v_enq.assigned_to is distinct from v_me
      and not app.has_permission(v_enq.client_account_id, 'bookings.approve') then
      raise exception 'Only the assignee or a team lead can release it' using errcode = '42501';
    end if;
    perform set_config('app.reason', 'Released to the team queue', true);
    update public.enquiries set assigned_to = null where id = p_id;
  end if;
end;
$$;
revoke all on function public.ops_claim_enquiry(uuid, boolean) from public, anon;
grant execute on function public.ops_claim_enquiry(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Create bookings.
-- ---------------------------------------------------------------------------
create or replace function app.booking_stop_from(p jsonb, p_kind text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('kind', p_kind) || coalesce(p, '{}'::jsonb)
$$;

/**
 * Creates a confirmed booking (or N linked ones for a multi-truck order)
 * from a server-priced quote. Fare below the caller's floor needs an
 * approved request. Returns the booking ids, parent first.
 */
create or replace function public.ops_create_booking(p jsonb)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid := (p ->> 'client_account_id')::uuid;
  v_quote public.quotes;
  v_fare bigint := (p ->> 'shipper_fare_paise')::bigint;
  v_qty int := coalesce((p ->> 'quantity')::int, 1);
  v_ids uuid[] := '{}';
  v_id uuid;
  v_parent uuid;
  v_stop jsonb;
  v_seq int;
  v_enquiry uuid := nullif(p ->> 'enquiry_id', '')::uuid;
  v_shipper uuid := (p ->> 'shipper_id')::uuid;
  v_target bigint;
  v_me uuid;
begin
  if not app.has_permission(v_account, 'bookings.create') then
    raise exception 'Your role cannot create bookings' using errcode = '42501';
  end if;
  v_me := app.my_staff_id(v_account);
  if v_qty < 1 or v_qty > 20 then
    raise exception 'Quantity must be 1 to 20 trucks' using errcode = '23514';
  end if;
  select * into v_quote from public.quotes
  where id = (p ->> 'quote_id')::uuid and client_account_id = v_account for update;
  if not found then
    raise exception 'Price the trip first (no quote)' using errcode = '23502', hint = 'quote_required';
  end if;
  if v_quote.truck_type_slug is distinct from (p ->> 'truck_type_slug') then
    raise exception 'The truck type changed: re-price the trip' using errcode = '23514', hint = 'reprice';
  end if;
  if v_quote.status in ('rejected', 'expired') then
    raise exception 'This quote is %', v_quote.status using errcode = '23514';
  end if;
  perform app.check_quote_fare(v_quote, v_fare);
  if coalesce(p ->> 'confirmed_via', '') not in ('call', 'whatsapp', 'link') then
    raise exception 'Record how the shipper confirmed' using errcode = '23502', hint = 'confirmation_required';
  end if;
  if (p -> 'pickup' ->> 'address') is null or (p -> 'drop' ->> 'address') is null then
    raise exception 'Pickup and drop addresses are required' using errcode = '23502';
  end if;

  -- Target cost scales with the agreed fare (contract target stays fixed).
  v_target := case
    when v_quote.contract_rate_id is not null then v_quote.transporter_target_paise
    else round(v_fare * app.setting_num(v_account, 'target_cost_pct', 88) / 100)
  end;

  perform set_config('app.reason', 'Booking confirmed (' || (p ->> 'confirmed_via') || ')', true);
  for i in 1 .. v_qty loop
    insert into public.bookings (
      client_account_id, enquiry_id, quote_id, parent_booking_id, shipper_id, shipper_contact_id,
      truck_type_slug, pickup_window_start, pickup_window_end, material, weight_tonnes, packages,
      loading_by, unloading_by, instructions, billing_entity, payment_terms_days,
      shipper_fare_paise, confirmed_via, confirmation_ref
    ) values (
      v_account, v_enquiry, v_quote.id, v_parent, v_shipper,
      nullif(p ->> 'shipper_contact_id', '')::uuid,
      p ->> 'truck_type_slug',
      (p ->> 'pickup_window_start')::timestamptz,
      nullif(p ->> 'pickup_window_end', '')::timestamptz,
      nullif(btrim(p ->> 'material'), ''),
      nullif(p ->> 'weight_tonnes', '')::numeric,
      nullif(p ->> 'packages', '')::int,
      nullif(p ->> 'loading_by', ''),
      nullif(p ->> 'unloading_by', ''),
      nullif(btrim(p ->> 'instructions'), ''),
      coalesce(p -> 'billing_entity', '{}'::jsonb),
      coalesce((p ->> 'payment_terms_days')::int, 0),
      v_fare, p ->> 'confirmed_via', nullif(btrim(p ->> 'confirmation_ref'), '')
    ) returning id into v_id;
    if v_parent is null then v_parent := v_id; end if;
    v_ids := v_ids || v_id;

    v_seq := 0;
    foreach v_stop in array array[app.booking_stop_from(p -> 'pickup', 'pickup'), app.booking_stop_from(p -> 'drop', 'drop')] loop
      v_seq := v_seq + 1;
      insert into public.booking_stops (client_account_id, booking_id, seq, kind, address_id, address, city,
        lat, lng, contact_name, contact_phone_e164)
      values (v_account, v_id, v_seq, v_stop ->> 'kind',
        nullif(v_stop ->> 'address_id', '')::uuid, v_stop ->> 'address',
        coalesce(nullif(v_stop ->> 'city', ''), v_stop ->> 'address'),
        nullif(v_stop ->> 'lat', '')::double precision, nullif(v_stop ->> 'lng', '')::double precision,
        nullif(btrim(v_stop ->> 'contact_name'), ''), nullif(v_stop ->> 'contact_phone_e164', ''));
    end loop;
  end loop;

  update public.quotes set status = 'accepted', shipper_fare_paise = v_fare,
    transporter_target_paise = coalesce(v_target, transporter_target_paise),
    shipper_id = coalesce(shipper_id, v_shipper)
  where id = v_quote.id;
  if v_enquiry is not null then
    update public.enquiries set status = 'converted', shipper_id = coalesce(shipper_id, v_shipper)
    where id = v_enquiry and client_account_id = v_account;
  end if;

  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id,
    enquiry_id, staff_id, summary, disposition)
  values (v_account, case when p ->> 'confirmed_via' = 'call' then 'call' else 'note' end,
    case when p ->> 'confirmed_via' = 'call' then 'inbound' else 'internal' end,
    'shipper', v_shipper, v_parent, v_enquiry, v_me,
    'Booking confirmed by the shipper (' || (p ->> 'confirmed_via') || ')' ||
      case when v_qty > 1 then ', ' || v_qty || ' trucks' else '' end,
    coalesce('recording:' || nullif(btrim(p ->> 'confirmation_ref'), ''), 'confirmed'));
  return v_ids;
end;
$$;
revoke all on function public.ops_create_booking(jsonb) from public, anon;
grant execute on function public.ops_create_booking(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Send a quote (WhatsApp template queued for phase 7).
-- ---------------------------------------------------------------------------
create or replace function public.ops_prepare_quote_send(p_quote uuid, p_fare bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_quote public.quotes;
  v_me uuid;
  v_lang text;
  v_phone text;
  v_party uuid;
  v_name text;
  v_path text;
begin
  select * into v_quote from public.quotes where id = p_quote for update;
  if not found or not app.has_permission(v_quote.client_account_id, 'quotes.edit') then
    raise exception 'Quote not found' using errcode = '42501';
  end if;
  perform app.check_quote_fare(v_quote, p_fare);
  v_me := app.my_staff_id(v_quote.client_account_id);
  v_path := v_quote.client_account_id || '/' || v_quote.id || '.pdf';

  select s.preferred_language, s.id, s.name into v_lang, v_party, v_name
  from public.shippers s where s.id = v_quote.shipper_id;
  if v_party is null and v_quote.enquiry_id is not null then
    select e.contact_name, e.phone_e164 into v_name, v_phone from public.enquiries e where e.id = v_quote.enquiry_id;
  end if;

  perform set_config('app.reason', 'Quote sent', true);
  update public.quotes set shipper_fare_paise = p_fare, status = 'sent', sent_at = now(), pdf_path = v_path,
    valid_until = now() + make_interval(hours => app.setting_num(v_quote.client_account_id, 'quote_valid_hours', 24)::int)
  where id = p_quote
  returning * into v_quote;
  if v_quote.enquiry_id is not null then
    update public.enquiries set status = 'quoted' where id = v_quote.enquiry_id and status in ('new', 'contacted');
  end if;

  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, enquiry_id,
    staff_id, summary, disposition, delivery_status)
  values (v_quote.client_account_id, 'whatsapp', 'outbound', 'shipper', v_party, v_quote.enquiry_id, v_me,
    'Quote ' || v_quote.ref || ': Rs ' || to_char(p_fare / 100.0, 'FM99,99,99,990') || ' + GST, ' ||
      coalesce(v_quote.from_city, v_quote.pickup_label, '') || ' to ' || coalesce(v_quote.to_city, v_quote.drop_label, '') ||
      ' (PDF ' || v_path || ')',
    'template:quote_sent:' || coalesce(v_lang, 'en'), 'queued');

  return jsonb_build_object(
    'ref', v_quote.ref, 'path', v_path, 'shipper_name', v_name,
    'truck_type', (select t.name from public.truck_types t where t.slug = v_quote.truck_type_slug),
    'pickup', coalesce(v_quote.pickup_label, v_quote.from_city), 'drop', coalesce(v_quote.drop_label, v_quote.to_city),
    'pickup_at', v_quote.pickup_at, 'distance_km', v_quote.distance_km,
    'fare_paise', v_quote.shipper_fare_paise, 'gst_pct', v_quote.gst_pct,
    'valid_until', v_quote.valid_until, 'breakdown', v_quote.breakdown, 'created_at', v_quote.created_at
  );
end;
$$;
revoke all on function public.ops_prepare_quote_send(uuid, bigint) from public, anon;
grant execute on function public.ops_prepare_quote_send(uuid, bigint) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('quote-pdfs', 'quote-pdfs', false, 2097152, array['application/pdf'])
on conflict (id) do update set public = false;

insert into public.message_templates (client_account_id, key, channel, language, body, variables, status)
select a.id, 'quote_sent', 'whatsapp', l.lang, l.body, array['name', 'route', 'truck', 'fare', 'valid_until'], 'draft'
from public.client_accounts a
cross join (values
  ('en', 'Hello {{name}}, your TruckBuck quote for {{route}} ({{truck}}): Rs {{fare}} + GST, valid until {{valid_until}}. The PDF is attached. Reply YES to confirm.'),
  ('hi', 'नमस्ते {{name}}, {{route}} ({{truck}}) के लिए TruckBuck कोटेशन: Rs {{fare}} + GST, {{valid_until}} तक मान्य। PDF संलग्न है। पुष्टि के लिए YES लिखें।'),
  ('ta', 'வணக்கம் {{name}}, {{route}} ({{truck}}) க்கான TruckBuck மதிப்பீடு: Rs {{fare}} + GST, {{valid_until}} வரை செல்லும். PDF இணைக்கப்பட்டுள்ளது. உறுதிப்படுத்த YES என பதிலளிக்கவும்.')
) as l (lang, body)
on conflict (client_account_id, key, channel, language) do nothing;

-- ---------------------------------------------------------------------------
-- 7. Cancel, timeline, shipper context.
-- ---------------------------------------------------------------------------
create or replace function public.ops_cancel_booking(p_id uuid, p_reason text, p_charge_paise bigint default 0)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid;
begin
  select client_account_id into v_account from public.bookings where id = p_id;
  if v_account is null or not app.has_permission(v_account, 'bookings.view') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  if coalesce(p_charge_paise, 0) < 0 then
    raise exception 'The charge cannot be negative' using errcode = '23514';
  end if;
  -- The transition checks the permission (later states need bookings.approve) and the reason.
  perform public.ops_transition_booking(p_id, 'cancelled', p_reason);
  perform set_config('app.reason', btrim(p_reason), true);
  update public.bookings set cancellation_charge_paise = nullif(p_charge_paise, 0) where id = p_id;
end;
$$;
revoke all on function public.ops_cancel_booking(uuid, text, bigint) from public, anon;
grant execute on function public.ops_cancel_booking(uuid, text, bigint) to authenticated;

/** Everything that happened to a booking, from the enquiry to now, oldest first. */
create or replace function public.ops_booking_timeline(p_id uuid)
returns table (at timestamptz, kind text, title text, detail text, actor text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
begin
  select * into v_b from public.bookings where id = p_id;
  if not found or not app.has_permission(v_b.client_account_id, 'bookings.view') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  return query
  select e.created_at, 'enquiry'::text, 'Enquiry ' || e.ref || ' (' || e.source || ')',
    concat_ws(' to ', e.pickup_text, e.drop_text), null::text
  from public.enquiries e where e.id = v_b.enquiry_id
  union all
  select q.created_at, 'quote', 'Quote ' || q.ref || ' priced',
    'Suggested Rs ' || to_char(q.suggested_fare_paise / 100.0, 'FM99,99,99,990') || coalesce(', ' || q.distance_km || ' km', ''),
    (select s.full_name from public.staff s where s.user_id = q.created_by and s.client_account_id = q.client_account_id)
  from public.quotes q where q.id = v_b.quote_id
  union all
  select q.sent_at, 'quote', 'Quote ' || q.ref || ' sent on WhatsApp',
    'Rs ' || to_char(q.shipper_fare_paise / 100.0, 'FM99,99,99,990') || ' + GST', null
  from public.quotes q where q.id = v_b.quote_id and q.sent_at is not null
  union all
  select coalesce(a.decided_at, a.created_at), 'approval',
    'Fare approval ' || a.status,
    'Rs ' || to_char(a.requested_fare_paise / 100.0, 'FM99,99,99,990') || ': ' || a.reason ||
      coalesce(' / ' || a.decision_note, ''),
    (select s.full_name from public.staff s where s.id = coalesce(a.decided_by, a.requested_by))
  from public.approval_requests a where a.quote_id = v_b.quote_id
  union all
  select l.at, 'status',
    case when l.action = 'INSERT' then 'Booking created (' || (l.after ->> 'status') || ')'
         else 'Status: ' || (l.before ->> 'status') || ' to ' || (l.after ->> 'status') end,
    l.reason,
    (select s.full_name from public.staff s where s.id = l.actor_staff_id)
  from audit.log l
  where l.table_name = 'bookings' and l.row_id = p_id::text
    and (l.action = 'INSERT' or 'status' = any (l.changed))
  union all
  select i.occurred_at, i.channel,
    initcap(i.direction) || ' ' || i.channel || coalesce(' (' || i.delivery_status || ')', ''),
    i.summary,
    (select s.full_name from public.staff s where s.id = i.staff_id)
  from public.interactions i
  where i.booking_id = p_id or (v_b.enquiry_id is not null and i.enquiry_id = v_b.enquiry_id and i.booking_id is null)
  order by 1;
end;
$$;
revoke all on function public.ops_booking_timeline(uuid) from public, anon;
grant execute on function public.ops_booking_timeline(uuid) to authenticated;

/** What the agent needs on screen while a shipper is on the call. */
create or replace function public.ops_shipper_context(p_shipper uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_s public.shippers;
begin
  select * into v_s from public.shippers where id = p_shipper;
  if not found or not app.has_permission(v_s.client_account_id, 'shippers.view') then
    raise exception 'Shipper not found' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'id', v_s.id, 'ref', v_s.ref, 'name', v_s.name, 'status', v_s.status, 'notes', v_s.notes,
    'credit_terms_days', v_s.credit_terms_days, 'credit_limit_paise', v_s.credit_limit_paise,
    'preferred_language', v_s.preferred_language,
    'dues_paise', coalesce((select sum(i.total_paise) from public.invoices i
                            where i.shipper_id = v_s.id and i.status = 'issued'), 0),
    'recent', coalesce((
      select jsonb_agg(r order by r.pickup desc) from (
        select b.id, b.ref, b.status, b.pickup_window_start as pickup, b.truck_type_slug as truck,
          b.shipper_fare_paise as fare,
          (select st.city from public.booking_stops st where st.booking_id = b.id and st.kind = 'pickup' order by st.seq limit 1) as from_city,
          (select st.city from public.booking_stops st where st.booking_id = b.id and st.kind = 'drop' order by st.seq desc limit 1) as to_city
        from public.bookings b where b.shipper_id = v_s.id and b.parent_booking_id is null
        order by b.pickup_window_start desc limit 5
      ) r), '[]'::jsonb),
    'preferred_transporters', coalesce((
      select jsonb_agg(t) from (
        select tr.id, tr.name, count(*) as trips
        from public.bookings b join public.transporters tr on tr.id = b.transporter_id
        where b.shipper_id = v_s.id and b.status not in ('cancelled')
        group by tr.id, tr.name order by count(*) desc limit 3
      ) t), '[]'::jsonb),
    'addresses', coalesce((
      select jsonb_agg(jsonb_build_object('id', a.id, 'label', a.label, 'address', a.address, 'city', a.city,
        'lat', a.lat, 'lng', a.lng, 'place_id', a.place_id) order by a.label)
      from public.shipper_addresses a where a.shipper_id = v_s.id), '[]'::jsonb)
  );
end;
$$;
revoke all on function public.ops_shipper_context(uuid) from public, anon;
grant execute on function public.ops_shipper_context(uuid) to authenticated;
