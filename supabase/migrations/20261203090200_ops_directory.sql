-- Ops blueprint (3/9): the directory. Shippers, transporters, trucks, drivers,
-- KYC documents and verifications, attachments.
--
-- Phone numbers: every contact stores phone_e164 (never granted to staff) and
-- a generated phone_masked. ops_reveal_phone() returns the raw number to roles
-- with <module>.see_phone and audits the reveal. Click-to-call (phase 7)
-- replaces most reveals.
-- A transporter can only be offered loads when status = 'active' and the truck
-- has valid documents: enforced by app.truck_is_dispatchable() (phase 5 uses it
-- in the offer function).
-- Rollback: supabase/rollbacks/20261203090200_ops_directory.down.sql

-- ---------------------------------------------------------------------------
-- Shippers
-- ---------------------------------------------------------------------------
create table public.shippers (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  ref                 text not null,
  name                text not null check (char_length(name) between 1 and 160),
  legal_name          text,
  gstin               text check (gstin is null or app.is_valid_gstin(gstin)),
  pan                 text check (pan is null or app.is_valid_pan(pan)),
  billing_address     jsonb not null default '{}'::jsonb,
  credit_terms_days   integer not null default 0 check (credit_terms_days between 0 and 180),
  credit_limit_paise  bigint not null default 0 check (credit_limit_paise >= 0),
  preferred_language  text not null default 'en' check (preferred_language in ('en', 'hi', 'ta')),
  status              text not null default 'active' check (status in ('active', 'credit_hold', 'inactive')),
  tags                text[] not null default '{}',
  notes               text,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, ref),
  unique (id, client_account_id)
);
create unique index shippers_gstin_idx on public.shippers (client_account_id, upper(gstin)) where gstin is not null;
create index shippers_name_trgm_idx on public.shippers using gin (lower(name) extensions.gin_trgm_ops);

create table public.shipper_contacts (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  shipper_id          uuid not null,
  name                text not null check (char_length(name) between 1 and 120),
  designation         text,
  phone_e164          text not null check (phone_e164 ~ '^\+91[6-9][0-9]{9}$'),
  phone_masked        text generated always as ('+91 •••••• ' || right(phone_e164, 4)) stored,
  email               text,
  whatsapp_opt_in     boolean not null default false,
  preferred_language  text not null default 'en' check (preferred_language in ('en', 'hi', 'ta')),
  is_primary          boolean not null default false,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, phone_e164),
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id)
);
create index shipper_contacts_phone_trgm_idx on public.shipper_contacts using gin (phone_e164 extensions.gin_trgm_ops);

create table public.shipper_addresses (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  shipper_id          uuid not null,
  label               text not null,
  address             text not null,
  city                text not null,
  state               text,
  pincode             text check (pincode is null or pincode ~ '^[1-9][0-9]{5}$'),
  place_id            text,
  lat                 double precision check (lat is null or lat between 6 and 38),
  lng                 double precision check (lng is null or lng between 67 and 98),
  landmark            text,
  loading_notes       text,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (id, client_account_id),
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id)
);

-- ---------------------------------------------------------------------------
-- Transporters, trucks, drivers
-- ---------------------------------------------------------------------------
create table public.transporters (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  ref                 text not null,
  name                text not null check (char_length(name) between 1 and 160),
  owner_name          text,
  gstin               text check (gstin is null or app.is_valid_gstin(gstin)),
  pan                 text check (pan is null or app.is_valid_pan(pan)),
  home_city           text,
  service_lanes       jsonb not null default '[]'::jsonb,
  fleet_size          integer not null default 0 check (fleet_size >= 0),
  preferred_truck_types text[] not null default '{}',
  commission_plan     jsonb not null default '{}'::jsonb,
  rating              numeric(3, 2) check (rating is null or rating between 1 and 5),
  status              text not null default 'lead'
                      check (status in ('lead', 'documents_pending', 'under_review', 'active', 'suspended', 'blacklisted')),
  status_reason       text,
  notes               text,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, ref),
  unique (id, client_account_id),
  check (status not in ('suspended', 'blacklisted') or status_reason is not null)
);
create unique index transporters_gstin_idx on public.transporters (client_account_id, upper(gstin)) where gstin is not null;
create index transporters_name_trgm_idx on public.transporters using gin (lower(name) extensions.gin_trgm_ops);

create table public.transporter_contacts (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  transporter_id      uuid not null,
  name                text not null check (char_length(name) between 1 and 120),
  designation         text,
  phone_e164          text not null check (phone_e164 ~ '^\+91[6-9][0-9]{9}$'),
  phone_masked        text generated always as ('+91 •••••• ' || right(phone_e164, 4)) stored,
  whatsapp_opt_in     boolean not null default false,
  preferred_language  text not null default 'en' check (preferred_language in ('en', 'hi', 'ta')),
  is_primary          boolean not null default false,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, phone_e164),
  foreign key (transporter_id, client_account_id) references public.transporters (id, client_account_id)
);
create index transporter_contacts_phone_trgm_idx on public.transporter_contacts using gin (phone_e164 extensions.gin_trgm_ops);

create table public.trucks (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  transporter_id      uuid not null,
  vehicle_number      text not null check (app.is_valid_vehicle_number(vehicle_number)
                                           and vehicle_number = app.normalize_vehicle_number(vehicle_number)),
  truck_type_slug     text not null references public.truck_types (slug) on update cascade,
  capacity_tonnes     numeric(5, 1) check (capacity_tonnes is null or capacity_tonnes > 0),
  body_type           text,
  permit_type         text check (permit_type is null or permit_type in ('state', 'national', 'all_india_tourist', 'other')),
  rc_expiry           date,
  insurance_expiry    date,
  permit_expiry       date,
  fitness_expiry      date,
  puc_expiry          date,
  has_gps             boolean not null default false,
  status              text not null default 'available'
                      check (status in ('available', 'on_trip', 'maintenance', 'inactive')),
  last_known_city     text,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, vehicle_number),
  unique (id, client_account_id),
  foreign key (transporter_id, client_account_id) references public.transporters (id, client_account_id)
);

create table public.drivers (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  transporter_id      uuid not null,
  name                text not null check (char_length(name) between 1 and 120),
  phone_e164          text not null check (phone_e164 ~ '^\+91[6-9][0-9]{9}$'),
  phone_masked        text generated always as ('+91 •••••• ' || right(phone_e164, 4)) stored,
  licence_number      text,
  licence_expiry      date,
  languages           text[] not null default '{}',
  has_smartphone      boolean not null default false,
  app_installed       boolean not null default false,
  status              text not null default 'active' check (status in ('active', 'inactive', 'blocked')),
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, phone_e164),
  unique (id, client_account_id),
  foreign key (transporter_id, client_account_id) references public.transporters (id, client_account_id)
);
create index drivers_phone_trgm_idx on public.drivers using gin (phone_e164 extensions.gin_trgm_ops);

create table public.truck_drivers (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  truck_id            uuid not null,
  driver_id           uuid not null,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (truck_id, driver_id),
  foreign key (truck_id, client_account_id) references public.trucks (id, client_account_id),
  foreign key (driver_id, client_account_id) references public.drivers (id, client_account_id)
);

-- ---------------------------------------------------------------------------
-- KYC documents, verifications, attachments
-- ---------------------------------------------------------------------------
create table public.documents (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  owner_type          text not null check (owner_type in ('shipper', 'transporter', 'truck', 'driver')),
  owner_id            uuid not null,
  doc_type            text not null check (doc_type in ('rc', 'insurance', 'permit', 'fitness', 'puc',
                        'licence', 'pan', 'gst', 'aadhaar', 'bank_proof', 'agreement', 'other')),
  number              text,
  storage_path        text,
  expires_on          date,
  status              text not null default 'pending'
                      check (status in ('pending', 'approved', 'rejected', 'reupload_requested', 'expired')),
  uploaded_via        text not null default 'agent' check (uploaded_via in ('agent', 'whatsapp', 'app', 'api')),
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (id, client_account_id)
);
create index documents_owner_idx on public.documents (owner_type, owner_id);
create index documents_expiry_idx on public.documents (client_account_id, expires_on) where status = 'approved';

create table public.verifications (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  document_id         uuid not null,
  decision            text not null check (decision in ('approved', 'rejected', 'reupload_requested')),
  reason              text,
  checklist           jsonb not null default '{}'::jsonb,
  decided_by          uuid references public.staff (id),
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  check (decision = 'approved' or char_length(coalesce(reason, '')) >= 5),
  foreign key (document_id, client_account_id) references public.documents (id, client_account_id)
);

create table public.attachments (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  owner_type          text not null,
  owner_id            uuid not null,
  kind                text not null check (kind in ('pod', 'photo', 'document', 'invoice_pdf', 'recording', 'other')),
  storage_path        text not null,
  mime_type           text,
  size_bytes          bigint check (size_bytes is null or size_bytes >= 0),
  source              text not null default 'agent' check (source in ('agent', 'whatsapp', 'app', 'email', 'api')),
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (id, client_account_id)
);
create index attachments_owner_idx on public.attachments (owner_type, owner_id);

-- ---------------------------------------------------------------------------
-- Setup: refs (BEFORE INSERT runs before the NOT NULL check), access, audit.
-- ---------------------------------------------------------------------------
create trigger shippers_ref before insert on public.shippers for each row execute function app.assign_ref('SH');
create trigger transporters_ref before insert on public.transporters for each row execute function app.assign_ref('TR');

select app.setup_ops_table('public.shippers', 'shippers');
select app.setup_ops_table('public.shipper_contacts', 'shippers', array['phone_e164']);
select app.setup_ops_table('public.shipper_addresses', 'shippers');
select app.setup_ops_table('public.transporters', 'transporters');
select app.setup_ops_table('public.transporter_contacts', 'transporters', array['phone_e164']);
select app.setup_ops_table('public.trucks', 'transporters');
select app.setup_ops_table('public.drivers', 'transporters', array['phone_e164']);
select app.setup_ops_table('public.truck_drivers', 'transporters');
select app.setup_ops_table('public.documents', 'verification');
select app.setup_ops_table('public.verifications', 'verification');
select app.setup_ops_table('public.attachments', 'bookings');

-- Suspending or blacklisting a transporter needs status_reason (table check).

-- A truck may be dispatched only if its transporter is active and its
-- insurance, permit, fitness and RC are valid on the pickup date.
create or replace function app.truck_is_dispatchable(p_truck_id uuid, p_on date default current_date)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.trucks t
    join public.transporters tr on tr.id = t.transporter_id
    where t.id = p_truck_id
      and tr.status = 'active'
      and t.status in ('available', 'on_trip')
      and coalesce(t.insurance_expiry, '-infinity') >= p_on
      and coalesce(t.permit_expiry, '-infinity') >= p_on
      and coalesce(t.fitness_expiry, '-infinity') >= p_on
      and coalesce(t.rc_expiry, '-infinity') >= p_on
  )
$$;
grant execute on function app.truck_is_dispatchable(uuid, date) to authenticated, service_role;

-- Audited reveal of a contact or driver number.
create or replace function public.ops_reveal_phone(p_table text, p_id uuid, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_module text := case p_table
    when 'shipper_contacts' then 'shippers'
    when 'transporter_contacts' then 'transporters'
    when 'drivers' then 'transporters'
  end;
  v_account uuid;
  v_phone text;
begin
  if v_module is null then
    raise exception 'Unknown table %', p_table using errcode = '22023';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required to reveal a phone number'
      using errcode = 'P0001', hint = 'reason_required';
  end if;
  execute format('select client_account_id, phone_e164 from public.%I where id = $1', p_table)
    into v_account, v_phone using p_id;
  if v_account is null or not app.has_permission(v_account, v_module || '.see_phone') then
    raise exception 'Not found or you cannot reveal this number' using errcode = '42501';
  end if;
  perform audit.record(v_account, p_table, p_id::text, 'REVEAL', array['phone_e164'], null, null, btrim(p_reason));
  return v_phone;
end;
$$;
revoke all on function public.ops_reveal_phone(text, uuid, text) from public, anon;
grant execute on function public.ops_reveal_phone(text, uuid, text) to authenticated, service_role;
