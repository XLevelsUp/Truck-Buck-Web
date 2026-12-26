-- Ops blueprint (5/9): enquiries, quotes, bookings, stops, offers and the
-- table-driven booking state machine.
--
-- State machine:
--   booking_states       every state, its desk, SLA minutes, terminal flag
--   booking_transitions  allowed (from, to) pairs, the permission that may
--                        trigger it, required booking fields, reason flag
--   ops_transition_booking(id, to, reason, fields)  the ONLY way a status
--                        changes. Checks the pair, the permission, required
--                        fields; sets status_changed_at and sla_due_at.
-- A trigger refuses any other status change. Docs: docs/ops-blueprint.md.
--
-- Website leads: each new shipper-type lead creates an enquiry (source
-- 'website'). The leads table stays the website's untouched inbox; failures
-- here never block a website submission.
-- One accepted offer per booking: unique partial index (concurrency-safe).
-- Rollback: supabase/rollbacks/20261203090400_ops_bookings.down.sql

-- ---------------------------------------------------------------------------
-- 1. State machine definition (global; code-defined like permissions).
-- ---------------------------------------------------------------------------
create table public.booking_states (
  key          text primary key check (key ~ '^[a-z_]+$'),
  label        text not null,
  seq          integer not null unique,
  desk         text not null check (desk in ('shipper', 'dispatch', 'trip', 'finance', 'any')),
  sla_minutes  integer check (sla_minutes is null or sla_minutes > 0),
  is_terminal  boolean not null default false
);
comment on table public.booking_states is
  'Booking states. sla_minutes: how long a booking may sit in the state before it is overdue (provisional values; see open decisions).';

insert into public.booking_states (key, label, seq, desk, sla_minutes, is_terminal) values
  ('confirmed',      'Confirmed',        10, 'dispatch', 30,   false),
  ('offered',        'Offered',          20, 'dispatch', 30,   false),
  ('accepted',       'Accepted',         30, 'dispatch', 60,   false),
  ('assigned',       'Truck assigned',   40, 'trip',     null, false),
  ('reached_pickup', 'At pickup',        50, 'trip',     180,  false),
  ('loaded',         'Loaded',           60, 'trip',     60,   false),
  ('in_transit',     'In transit',       70, 'trip',     null, false),
  ('reached_drop',   'At drop',          80, 'trip',     180,  false),
  ('unloaded',       'Unloaded',         90, 'trip',     2880, false),
  ('pod_collected',  'POD collected',   100, 'trip',     1440, false),
  ('pod_verified',   'POD verified',    110, 'finance',  1440, false),
  ('invoiced',       'Invoiced',        120, 'finance',  null, false),
  ('paid',           'Paid by shipper', 130, 'finance',  4320, false),
  ('settled',        'Settled',         140, 'finance',  1440, false),
  ('closed',         'Closed',          150, 'any',      null, true),
  ('cancelled',      'Cancelled',       160, 'any',      null, true),
  ('exception',      'Exception',       170, 'trip',     120,  false);

create table public.booking_transitions (
  from_state       text not null references public.booking_states (key),
  to_state         text not null references public.booking_states (key),
  permission_key   text not null references public.permissions (key),
  required_fields  text[] not null default '{}',
  requires_reason  boolean not null default false,
  primary key (from_state, to_state),
  check (from_state <> to_state)
);

insert into public.booking_transitions (from_state, to_state, permission_key, required_fields, requires_reason) values
  -- Dispatch
  ('confirmed',      'offered',        'dispatch.create', '{}',                          false),
  ('offered',        'accepted',       'dispatch.edit',   '{transporter_id}',            false),
  ('offered',        'confirmed',      'dispatch.edit',   '{}',                          true),
  ('accepted',       'assigned',       'dispatch.edit',   '{truck_id,driver_id}',        false),
  ('accepted',       'offered',        'dispatch.edit',   '{}',                          true),
  -- Trip
  ('assigned',       'reached_pickup', 'trips.edit',      '{}',                          false),
  ('reached_pickup', 'loaded',         'trips.edit',      '{}',                          false),
  ('loaded',         'in_transit',     'trips.edit',      '{}',                          false),
  ('in_transit',     'reached_drop',   'trips.edit',      '{}',                          false),
  ('reached_drop',   'unloaded',       'trips.edit',      '{}',                          false),
  ('unloaded',       'pod_collected',  'trips.edit',      '{}',                          false),
  ('pod_collected',  'pod_verified',   'trips.approve',   '{}',                          false),
  -- Finance
  ('pod_verified',   'invoiced',       'finance.create',  '{}',                          false),
  ('invoiced',       'paid',           'finance.edit',    '{}',                          false),
  ('paid',           'settled',        'finance.approve', '{}',                          false),
  ('settled',        'closed',         'bookings.edit',   '{}',                          false);

-- Cancellation: early states by the shipper desk, later ones need approval.
insert into public.booking_transitions (from_state, to_state, permission_key, requires_reason)
select s.key, 'cancelled',
  case when s.seq <= 30 then 'bookings.edit' else 'bookings.approve' end, true
from public.booking_states s
where s.key in ('confirmed', 'offered', 'accepted', 'assigned', 'reached_pickup', 'loaded', 'exception');

-- Exceptions: any operational state can raise one; leaving needs approval.
insert into public.booking_transitions (from_state, to_state, permission_key, requires_reason)
select s.key, 'exception', 'trips.edit', true
from public.booking_states s
where s.seq between 10 and 100;
insert into public.booking_transitions (from_state, to_state, permission_key, requires_reason)
select 'exception', s.key, 'trips.approve', true
from public.booking_states s
where s.seq between 10 and 100;

alter table public.booking_states enable row level security;
alter table public.booking_transitions enable row level security;
grant select on public.booking_states, public.booking_transitions to authenticated;
grant all on public.booking_states, public.booking_transitions to service_role;
create policy "staff read booking states" on public.booking_states for select to authenticated using (true);
create policy "staff read booking transitions" on public.booking_transitions for select to authenticated using (true);

-- ---------------------------------------------------------------------------
-- 2. Enquiries and quotes.
-- ---------------------------------------------------------------------------
create table public.enquiries (
  id                     uuid primary key default gen_random_uuid(),
  client_account_id      uuid not null references public.client_accounts (id),
  ref                    text not null,
  source                 text not null check (source in ('website', 'call', 'whatsapp', 'manual')),
  lead_id                uuid unique references public.leads (id) on delete set null,
  shipper_id             uuid,
  contact_name           text,
  phone_e164             text check (phone_e164 is null or phone_e164 ~ '^\+91[6-9][0-9]{9}$'),
  phone_masked           text generated always as (
                           case when phone_e164 is null then null else '+91 •••••• ' || right(phone_e164, 4) end
                         ) stored,
  pickup_text            text,
  drop_text              text,
  truck_type_slug        text references public.truck_types (slug) on update cascade,
  pickup_date            date,
  material               text,
  weight_tonnes          numeric(6, 2),
  status                 text not null default 'new'
                         check (status in ('new', 'contacted', 'quoted', 'converted', 'lost')),
  lost_reason            text,
  assigned_to            uuid references public.staff (id),
  first_contact_due_at   timestamptz,
  created_at             timestamptz not null default now(),
  created_by             uuid,
  updated_at             timestamptz not null default now(),
  updated_by             uuid,
  unique (client_account_id, ref),
  unique (id, client_account_id),
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id),
  check (status <> 'lost' or char_length(coalesce(lost_reason, '')) >= 5)
);
create index enquiries_queue_idx on public.enquiries (client_account_id, status, created_at desc);
create index enquiries_phone_trgm_idx on public.enquiries using gin (phone_e164 extensions.gin_trgm_ops);

create table public.quotes (
  id                        uuid primary key default gen_random_uuid(),
  client_account_id         uuid not null,
  ref                       text not null,
  enquiry_id                uuid,
  shipper_id                uuid,
  truck_type_slug           text references public.truck_types (slug) on update cascade,
  shipper_fare_paise        bigint not null check (shipper_fare_paise > 0),
  transporter_target_paise  bigint check (transporter_target_paise is null or transporter_target_paise > 0),
  margin_paise              bigint generated always as (shipper_fare_paise - coalesce(transporter_target_paise, 0)) stored,
  rate_card_version         text,
  breakdown                 jsonb not null default '{}'::jsonb,
  valid_until               timestamptz,
  status                    text not null default 'draft'
                            check (status in ('draft', 'sent', 'accepted', 'rejected', 'expired')),
  approved_by               uuid references public.staff (id),
  created_at                timestamptz not null default now(),
  created_by                uuid,
  updated_at                timestamptz not null default now(),
  updated_by                uuid,
  unique (client_account_id, ref),
  unique (id, client_account_id),
  foreign key (enquiry_id, client_account_id) references public.enquiries (id, client_account_id),
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id)
);

-- ---------------------------------------------------------------------------
-- 3. Bookings, stops, offers.
-- ---------------------------------------------------------------------------
create table public.bookings (
  id                      uuid primary key default gen_random_uuid(),
  client_account_id       uuid not null references public.client_accounts (id),
  ref                     text not null,
  enquiry_id              uuid,
  quote_id                uuid,
  parent_booking_id       uuid,
  shipper_id              uuid not null,
  shipper_contact_id      uuid references public.shipper_contacts (id),
  truck_type_slug         text not null references public.truck_types (slug) on update cascade,
  pickup_window_start     timestamptz not null,
  pickup_window_end       timestamptz,
  material                text,
  weight_tonnes           numeric(6, 2) check (weight_tonnes is null or weight_tonnes > 0),
  packages                integer check (packages is null or packages >= 0),
  loading_by              text check (loading_by is null or loading_by in ('shipper', 'transporter', 'truckbuck')),
  unloading_by            text check (unloading_by is null or unloading_by in ('shipper', 'transporter', 'truckbuck')),
  instructions            text,
  billing_entity          jsonb not null default '{}'::jsonb,
  payment_terms_days      integer not null default 0 check (payment_terms_days between 0 and 180),
  shipper_fare_paise      bigint not null check (shipper_fare_paise > 0),
  transporter_cost_paise  bigint check (transporter_cost_paise is null or transporter_cost_paise > 0),
  margin_paise            bigint generated always as (shipper_fare_paise - coalesce(transporter_cost_paise, 0)) stored,
  status                  text not null default 'confirmed' references public.booking_states (key),
  status_changed_at       timestamptz not null default now(),
  sla_due_at              timestamptz,
  exception_from_state    text references public.booking_states (key),
  transporter_id          uuid,
  truck_id                uuid,
  driver_id               uuid,
  status_reason           text,
  created_at              timestamptz not null default now(),
  created_by              uuid,
  updated_at              timestamptz not null default now(),
  updated_by              uuid,
  unique (client_account_id, ref),
  unique (id, client_account_id),
  check (pickup_window_end is null or pickup_window_end >= pickup_window_start),
  foreign key (enquiry_id, client_account_id) references public.enquiries (id, client_account_id),
  foreign key (quote_id, client_account_id) references public.quotes (id, client_account_id),
  foreign key (parent_booking_id, client_account_id) references public.bookings (id, client_account_id),
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id),
  foreign key (transporter_id, client_account_id) references public.transporters (id, client_account_id),
  foreign key (truck_id, client_account_id) references public.trucks (id, client_account_id),
  foreign key (driver_id, client_account_id) references public.drivers (id, client_account_id)
);
create index bookings_board_idx on public.bookings (client_account_id, status, pickup_window_start);
create index bookings_sla_idx on public.bookings (client_account_id, sla_due_at) where sla_due_at is not null;
create index bookings_shipper_idx on public.bookings (shipper_id, created_at desc);

create table public.booking_stops (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  booking_id          uuid not null,
  seq                 integer not null check (seq > 0),
  kind                text not null check (kind in ('pickup', 'drop')),
  address_id          uuid,
  address             text not null,
  city                text not null,
  lat                 double precision,
  lng                 double precision,
  contact_name        text,
  contact_phone_e164  text check (contact_phone_e164 is null or contact_phone_e164 ~ '^\+91[6-9][0-9]{9}$'),
  contact_phone_masked text generated always as (
                        case when contact_phone_e164 is null then null else '+91 •••••• ' || right(contact_phone_e164, 4) end
                      ) stored,
  window_start        timestamptz,
  window_end          timestamptz,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (booking_id, seq),
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id),
  foreign key (address_id, client_account_id) references public.shipper_addresses (id, client_account_id)
);

create table public.booking_offers (
  id                   uuid primary key default gen_random_uuid(),
  client_account_id    uuid not null,
  booking_id           uuid not null,
  transporter_id       uuid not null,
  offered_rate_paise   bigint not null check (offered_rate_paise > 0),
  counter_rate_paise   bigint check (counter_rate_paise is null or counter_rate_paise > 0),
  channel              text not null default 'call' check (channel in ('call', 'whatsapp', 'app')),
  status               text not null default 'pending'
                       check (status in ('pending', 'accepted', 'declined', 'countered', 'expired', 'withdrawn')),
  decline_reason       text,
  expires_at           timestamptz,
  responded_at         timestamptz,
  created_at           timestamptz not null default now(),
  created_by           uuid,
  updated_at           timestamptz not null default now(),
  updated_by           uuid,
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id),
  foreign key (transporter_id, client_account_id) references public.transporters (id, client_account_id)
);
-- First valid acceptance wins: at most one accepted offer per booking.
create unique index booking_offers_one_accepted_idx on public.booking_offers (booking_id) where status = 'accepted';
create index booking_offers_booking_idx on public.booking_offers (booking_id, status);

-- ---------------------------------------------------------------------------
-- 4. Setup.
-- ---------------------------------------------------------------------------
create trigger enquiries_ref before insert on public.enquiries for each row execute function app.assign_ref('EN');
create trigger quotes_ref before insert on public.quotes for each row execute function app.assign_ref('QT');
create trigger bookings_ref before insert on public.bookings for each row execute function app.assign_ref('BK');

select app.setup_ops_table('public.enquiries', 'enquiries', array['phone_e164']);
select app.setup_ops_table('public.quotes', 'quotes');
select app.setup_ops_table('public.bookings', 'bookings');
select app.setup_ops_table('public.booking_stops', 'bookings', array['contact_phone_e164']);
select app.setup_ops_table('public.booking_offers', 'dispatch');

-- Status is never written directly: only through ops_transition_booking.
revoke update (status, status_changed_at, sla_due_at, exception_from_state, status_reason)
  on public.bookings from authenticated;

-- Money on a booking changes only with a reason.
create trigger bookings_require_reason before update on public.bookings
  for each row execute function audit.require_reason('shipper_fare_paise', 'transporter_cost_paise');

create or replace function app.bookings_status_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'confirmed' and coalesce(current_setting('app.booking_transition', true), '') <> 'on' then
      raise exception 'New bookings start as confirmed' using errcode = '23514';
    end if;
    new.sla_due_at := coalesce(new.sla_due_at, now() + make_interval(mins =>
      (select sla_minutes from public.booking_states where key = new.status)));
  elsif new.status is distinct from old.status
    and coalesce(current_setting('app.booking_transition', true), '') <> 'on' then
    raise exception 'Booking status changes only through ops_transition_booking'
      using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger bookings_status_guard before insert or update on public.bookings
  for each row execute function app.bookings_status_guard();

-- ---------------------------------------------------------------------------
-- 5. The transition function.
-- ---------------------------------------------------------------------------
create or replace function public.ops_transition_booking(
  p_booking_id uuid,
  p_to text,
  p_reason text default null,
  p_fields jsonb default '{}'::jsonb
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_booking public.bookings;
  v_rule public.booking_transitions;
  v_field text;
  v_value text;
  v_target text := p_to;
begin
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if not found or not app.has_permission(v_booking.client_account_id, 'bookings.view') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;

  select * into v_rule from public.booking_transitions
  where from_state = v_booking.status and to_state = v_target;
  if not found then
    raise exception 'A booking cannot move from % to %', v_booking.status, v_target
      using errcode = '23514', hint = 'invalid_transition';
  end if;
  if not app.has_permission(v_booking.client_account_id, v_rule.permission_key) then
    raise exception 'Your role cannot move a booking from % to % (needs %)',
      v_booking.status, v_target, v_rule.permission_key using errcode = '42501';
  end if;
  if v_rule.requires_reason and coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required to move a booking from % to %', v_booking.status, v_target
      using errcode = 'P0001', hint = 'reason_required';
  end if;
  -- Leaving an exception returns to the state it came from.
  if v_booking.status = 'exception' and v_target <> 'cancelled'
    and v_target is distinct from v_booking.exception_from_state then
    raise exception 'An exception resumes to %', v_booking.exception_from_state
      using errcode = '23514', hint = 'invalid_transition';
  end if;

  -- Required fields: from p_fields, else already on the booking.
  foreach v_field in array v_rule.required_fields loop
    v_value := coalesce(p_fields ->> v_field, to_jsonb(v_booking) ->> v_field);
    if v_value is null then
      raise exception 'Moving to % needs %', v_target, v_field
        using errcode = '23502', hint = 'required_field';
    end if;
  end loop;
  if v_target = 'assigned'
    and not app.truck_is_dispatchable(coalesce((p_fields ->> 'truck_id')::uuid, v_booking.truck_id),
                                      v_booking.pickup_window_start::date) then
    raise exception 'This truck cannot be dispatched (transporter not active or documents expired)'
      using errcode = '23514', hint = 'truck_not_dispatchable';
  end if;

  perform set_config('app.booking_transition', 'on', true);
  perform set_config('app.reason', coalesce(btrim(p_reason), ''), true);
  update public.bookings set
    status = v_target,
    status_changed_at = now(),
    status_reason = nullif(btrim(p_reason), ''),
    sla_due_at = now() + make_interval(mins => (select sla_minutes from public.booking_states where key = v_target)),
    exception_from_state = case when v_target = 'exception' then v_booking.status else null end,
    transporter_id = coalesce((p_fields ->> 'transporter_id')::uuid, transporter_id),
    truck_id = coalesce((p_fields ->> 'truck_id')::uuid, truck_id),
    driver_id = coalesce((p_fields ->> 'driver_id')::uuid, driver_id)
  where id = p_booking_id;
  perform set_config('app.booking_transition', 'off', true);
  return v_target;
end;
$$;
revoke all on function public.ops_transition_booking(uuid, text, text, jsonb) from public, anon;
grant execute on function public.ops_transition_booking(uuid, text, text, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Website leads -> enquiries.
-- ---------------------------------------------------------------------------
create or replace function app.enquiry_from_lead()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.lead_module(new.type) <> 'leads' then
    return null; -- transporter and privacy leads are not shipper enquiries
  end if;
  begin
    insert into public.enquiries (
      client_account_id, source, lead_id, contact_name, phone_e164, pickup_text, drop_text,
      truck_type_slug, pickup_date, material, weight_tonnes, first_contact_due_at, created_at
    ) values (
      new.client_account_id, 'website', new.id, new.name, new.phone_e164,
      coalesce(new.pickup ->> 'label', new.pickup ->> 'description', new.city),
      coalesce(new.drop ->> 'label', new.drop ->> 'description'),
      new.truck_type_slug, new.pickup_date, new.material, new.weight_tonnes,
      new.created_at + interval '15 minutes', new.created_at
    );
  exception when others then
    -- Never lose a website lead because the console side failed.
    raise warning 'enquiry_from_lead failed for lead %: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;
create trigger leads_create_enquiry after insert on public.leads
  for each row execute function app.enquiry_from_lead();

-- Backfill: open shipper-type leads become enquiries.
select set_config('app.reason', 'Backfill enquiries from website leads', true);
insert into public.enquiries (
  client_account_id, source, lead_id, contact_name, phone_e164, pickup_text, drop_text,
  truck_type_slug, pickup_date, material, weight_tonnes, status, lost_reason, first_contact_due_at, created_at
)
select l.client_account_id, 'website', l.id, l.name, l.phone_e164,
  coalesce(l.pickup ->> 'label', l.pickup ->> 'description', l.city),
  coalesce(l.drop ->> 'label', l.drop ->> 'description'),
  l.truck_type_slug, l.pickup_date, l.material, l.weight_tonnes,
  case l.status when 'converted' then 'converted' when 'contacted' then 'contacted'
    when 'new' then 'new' else 'lost' end,
  case when l.status in ('lost', 'spam') then 'Closed as ' || l.status || ' on the website lead' end,
  l.created_at + interval '15 minutes', l.created_at
from public.leads l
where app.lead_module(l.type) = 'leads'
order by l.created_at;
