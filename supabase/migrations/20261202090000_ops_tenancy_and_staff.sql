-- Ops Console, phase 1 (1/5): client accounts, teams, staff and roles.
--
-- Access model (extends Phase 8 in SECURITY.md):
--   * Staff sign in with Supabase Auth and use the `authenticated` role.
--   * Access is granted only to PROVISIONED staff: a row in public.staff
--     (account + role) bound to the auth user. A signed-in user with no active
--     staff row sees nothing.
--   * Role checks live in schema `app` (not exposed by the Data API). The
--     helpers are SECURITY DEFINER so RLS policies can call them without
--     recursing into staff's own policies.
--   * Writes to staff go through ops_save_staff() only.
-- Rollback: supabase/rollbacks/20261202090000_ops_tenancy_and_staff.down.sql

-- ---------------------------------------------------------------------------
-- 1. Roles and the helper schema.
-- ---------------------------------------------------------------------------
create type public.staff_role as enum (
  'super_admin',
  'ops_manager',
  'team_lead',
  'shipper_agent',
  'dispatch_agent',
  'trip_agent',
  'verification_agent',
  'finance',
  'qa_auditor'
);
comment on type public.staff_role is 'Ops Console roles. One role per staff member per client account.';

create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;
-- Functions in app are private by default; each one is granted explicitly.
alter default privileges for role postgres in schema app revoke execute on functions from public;

-- ---------------------------------------------------------------------------
-- 2. Standard columns: created_at/by, updated_at/by are stamped by trigger so
--    the client can never forge them.
-- ---------------------------------------------------------------------------
create or replace function app.stamp()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := coalesce(new.created_at, now());
    new.created_by := coalesce(new.created_by, auth.uid());
  else
    new.created_at := old.created_at;
    new.created_by := old.created_by;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;
revoke all on function app.stamp() from public;

-- ---------------------------------------------------------------------------
-- 3. Tables.
-- ---------------------------------------------------------------------------
create table public.client_accounts (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique check (slug ~ '^[a-z0-9-]{2,40}$'),
  name        text not null check (char_length(name) between 1 and 120),
  is_sandbox  boolean not null default false,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  created_by  uuid,
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);
comment on table public.client_accounts is
  'Tenants. v1 has one real account (truckbuck); sandbox accounts hold test data only.';

insert into public.client_accounts (slug, name) values ('truckbuck', 'TruckBuck');

create table public.teams (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  name               text not null check (char_length(name) between 1 and 80),
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  unique (client_account_id, name),
  unique (id, client_account_id)
);

create table public.staff (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  user_id            uuid references auth.users (id) on delete set null,
  email              text not null
                     check (email = lower(email) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  full_name          text not null check (char_length(full_name) between 1 and 120),
  role               public.staff_role not null,
  team_id            uuid,
  active             boolean not null default true,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  unique (client_account_id, email),
  unique (client_account_id, user_id),
  foreign key (team_id, client_account_id) references public.teams (id, client_account_id)
);
create index staff_user_idx on public.staff (user_id) where active;
comment on table public.staff is
  'Ops Console staff. Provisioned by email; bound to the auth user on first verified sign-in (ops_me).';

create trigger client_accounts_stamp before insert or update on public.client_accounts
  for each row execute function app.stamp();
create trigger teams_stamp before insert or update on public.teams
  for each row execute function app.stamp();
create trigger staff_stamp before insert or update on public.staff
  for each row execute function app.stamp();

alter table public.client_accounts enable row level security;
alter table public.teams enable row level security;
alter table public.staff enable row level security;

-- ---------------------------------------------------------------------------
-- 4. Role helpers (used by every RLS policy).
-- ---------------------------------------------------------------------------
create or replace function app.my_role(p_account uuid)
returns public.staff_role
language sql
stable
security definer
set search_path = ''
as $$
  select s.role
  from public.staff s
  join public.client_accounts a on a.id = s.client_account_id and a.active
  where s.user_id = (select auth.uid())
    and s.client_account_id = p_account
    and s.active
$$;

create or replace function app.has_role(p_account uuid, p_roles public.staff_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(app.my_role(p_account) = any (p_roles), false)
$$;

create or replace function app.is_staff(p_account uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.my_role(p_account) is not null
$$;

create or replace function app.my_staff_id(p_account uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.id from public.staff s
  where s.user_id = (select auth.uid()) and s.client_account_id = p_account and s.active
$$;

create or replace function app.default_client_account_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.client_accounts where slug = 'truckbuck'
$$;

grant execute on function app.my_role(uuid), app.has_role(uuid, public.staff_role[]),
  app.is_staff(uuid), app.my_staff_id(uuid), app.default_client_account_id()
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Read access. Staff see their own accounts, their teams and colleagues.
--    No direct writes: staff changes go through ops_save_staff().
-- ---------------------------------------------------------------------------
grant select on public.client_accounts, public.teams, public.staff to authenticated;
grant all on public.client_accounts, public.teams, public.staff to service_role;

create policy "staff read their accounts" on public.client_accounts
  for select to authenticated using (app.is_staff(id));
create policy "staff read teams in their account" on public.teams
  for select to authenticated using (app.is_staff(client_account_id));
create policy "staff read colleagues in their account" on public.staff
  for select to authenticated using (app.is_staff(client_account_id));
