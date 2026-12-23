-- For throwaway test databases only: the part of the mobile app's schema that
-- the portal migrations and tests use. On staging and production the mobile
-- project owns this table. Never apply this file there.
create table public.mobile_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  phone_e164 text not null unique check (phone_e164 ~ '^\+91[6-9][0-9]{9}$'),
  full_name text not null check (full_name = btrim(full_name) and char_length(full_name) between 2 and 120),
  roles text[] not null check (cardinality(roles) >= 1 and roles <@ array['shipper', 'transporter', 'driver']),
  preferred_language text check (preferred_language in ('en', 'hi', 'ta', 'te', 'kn', 'ml')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  company_name text check (company_name = btrim(company_name) and char_length(company_name) between 2 and 160),
  city text check (city = btrim(city) and char_length(city) between 2 and 80),
  owns_truck boolean,
  active_role text check (active_role = any (roles)),
  signup_source text not null default 'app' check (signup_source in ('app', 'invite', 'agent')),
  status text not null default 'active' check (status in ('active', 'deletion_requested', 'blocked')),
  status_changed_at timestamptz
);
alter table public.mobile_profiles enable row level security;
revoke all on public.mobile_profiles from anon, authenticated;
