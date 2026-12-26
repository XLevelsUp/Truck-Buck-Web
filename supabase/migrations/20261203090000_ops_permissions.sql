-- Ops blueprint (1/9): roles and permissions as data.
--
-- Replaces the fixed `staff_role` enum with:
--   * permissions       the catalogue of module.action keys (global, defined in
--                       code; no tenant column by design)
--   * roles             per client account; the 9 desks are installed as
--                       system roles (is_system, not editable), and super
--                       admins can add custom roles
--   * role_permissions  which permissions a role grants
-- staff.role (enum) becomes staff.role_id.
--
-- Every check is now "does the caller's role grant <module>.<action> in this
-- account" (app.has_permission). Actions: view, create, edit, approve,
-- export, see_phone, manage. The matrix is documented in docs/ops-blueprint.md
-- and SECURITY.md section 1b.
--
-- Privilege escalation guard: a staff manager may only assign or edit roles
-- whose permissions are a strict subset of their own, unless they hold
-- roles.manage (super admin).
-- Rollback: supabase/rollbacks/20261203090000_ops_permissions.down.sql

-- ---------------------------------------------------------------------------
-- 1. Catalogue.
-- ---------------------------------------------------------------------------
create table public.permissions (
  key          text primary key check (key ~ '^[a-z_]+\.[a-z_]+$'),
  module       text not null,
  action       text not null
               check (action in ('view', 'create', 'edit', 'approve', 'export', 'see_phone', 'manage')),
  description  text not null,
  check (key = module || '.' || action)
);
comment on table public.permissions is
  'Permission catalogue (module.action). Global and code-defined: no client_account_id by design.';

insert into public.permissions (key, module, action, description)
select m.module || '.' || a.action, m.module, a.action,
  m.label || ': ' || case a.action
    when 'edit' then 'change'
    when 'see_phone' then 'see unmasked phone numbers'
    else a.action end
from (values
  ('leads', 'Website shipper leads', array['view', 'edit', 'see_phone']),
  ('transporter_leads', 'Website transporter and driver leads', array['view', 'edit', 'see_phone']),
  ('privacy_requests', 'Account-deletion and privacy requests', array['view', 'edit', 'see_phone']),
  ('enquiries', 'Enquiries', array['view', 'create', 'edit', 'export']),
  ('quotes', 'Quotes', array['view', 'create', 'edit', 'approve']),
  ('bookings', 'Bookings', array['view', 'create', 'edit', 'approve', 'export']),
  ('dispatch', 'Dispatch and offers', array['view', 'create', 'edit', 'approve']),
  ('trips', 'Trips, check-calls and POD', array['view', 'create', 'edit', 'approve']),
  ('shippers', 'Shippers, contacts and addresses', array['view', 'create', 'edit', 'export', 'see_phone']),
  ('transporters', 'Transporters, trucks and drivers', array['view', 'create', 'edit', 'approve', 'export', 'see_phone']),
  ('verification', 'KYC documents and verification', array['view', 'create', 'edit', 'approve']),
  ('pricing', 'Rate cards and contract rates', array['view', 'create', 'edit', 'approve']),
  ('tickets', 'Tickets and disputes', array['view', 'create', 'edit', 'approve', 'export']),
  ('interactions', 'Calls, messages and notes', array['view', 'create', 'export']),
  ('tasks', 'Tasks and queues', array['view', 'create', 'edit']),
  ('finance', 'Invoices, receivables, payables, payouts', array['view', 'create', 'edit', 'approve', 'export']),
  ('templates', 'Message templates', array['view', 'create', 'edit']),
  ('reports', 'Reports and dashboards', array['view', 'export']),
  ('staff', 'Staff', array['view', 'create', 'edit', 'export']),
  ('roles', 'Roles and permissions', array['view', 'manage']),
  ('audit', 'Audit log', array['view', 'export']),
  ('settings', 'Settings', array['view', 'edit'])
) as m (module, label, actions)
cross join lateral unnest(m.actions) as a (action);

-- ---------------------------------------------------------------------------
-- 2. Roles.
-- ---------------------------------------------------------------------------
create table public.roles (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  key                text not null check (key ~ '^[a-z][a-z0-9_]{1,40}$'),
  name               text not null check (char_length(name) between 1 and 60),
  description        text,
  is_system          boolean not null default false,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  unique (client_account_id, key),
  unique (id, client_account_id)
);

create table public.role_permissions (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null,
  role_id            uuid not null,
  permission_key     text not null references public.permissions (key),
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  unique (role_id, permission_key),
  foreign key (role_id, client_account_id) references public.roles (id, client_account_id) on delete cascade
);
create index role_permissions_role_idx on public.role_permissions (role_id, permission_key);

create trigger roles_stamp before insert or update on public.roles
  for each row execute function app.stamp();
create trigger role_permissions_stamp before insert or update on public.role_permissions
  for each row execute function app.stamp();
create trigger roles_audit after insert or update or delete on public.roles
  for each row execute function audit.capture();
create trigger role_permissions_audit after insert or update or delete on public.role_permissions
  for each row execute function audit.capture();

alter table public.permissions enable row level security;
alter table public.roles enable row level security;
alter table public.role_permissions enable row level security;

-- System roles: (key, name, include patterns, exclude patterns). LIKE patterns
-- over permission keys. Edit here and in packages/types/src/ops.ts together.
create or replace function app.system_role_matrix()
returns table (key text, name text, description text, include_patterns text[], exclude_patterns text[])
language sql
immutable
set search_path = ''
as $$
  values
    ('super_admin', 'Super admin', 'Client owner. Everything, including roles and settings.',
      array['%'], array[]::text[]),
    ('ops_manager', 'Ops manager', 'Runs operations. Everything except roles, settings and payout approval.',
      array['%'], array['roles.manage', 'settings.edit', 'finance.approve']),
    ('team_lead', 'Team lead', 'Leads a desk: approvals, reassignment, escalations.',
      array['leads.%', 'transporter_leads.%', 'enquiries.%', 'quotes.%', 'bookings.%', 'dispatch.%',
        'trips.%', 'shippers.view', 'shippers.create', 'shippers.edit', 'shippers.see_phone',
        'transporters.view', 'transporters.see_phone', 'verification.view', 'pricing.view',
        'tickets.%', 'interactions.view', 'interactions.create', 'tasks.%', 'templates.view',
        'reports.view', 'staff.view', 'roles.view'],
      array['%.export']),
    ('shipper_agent', 'Shipper desk', 'Enquiries, quotes, bookings and shipper support.',
      array['leads.view', 'leads.edit', 'leads.see_phone', 'enquiries.view', 'enquiries.create',
        'enquiries.edit', 'quotes.view', 'quotes.create', 'quotes.edit', 'bookings.view',
        'bookings.create', 'bookings.edit', 'shippers.view', 'shippers.create', 'shippers.edit',
        'shippers.see_phone', 'pricing.view', 'dispatch.view', 'trips.view', 'tickets.view',
        'tickets.create', 'tickets.edit', 'interactions.view', 'interactions.create', 'tasks.view',
        'tasks.edit', 'templates.view', 'staff.view', 'roles.view'],
      array[]::text[]),
    ('dispatch_agent', 'Dispatch', 'Finds and confirms transporters, trucks and drivers.',
      array['bookings.view', 'dispatch.view', 'dispatch.create', 'dispatch.edit', 'transporters.view',
        'transporters.see_phone', 'shippers.view', 'pricing.view', 'trips.view', 'tickets.view',
        'tickets.create', 'interactions.view', 'interactions.create', 'tasks.view', 'tasks.edit',
        'templates.view', 'staff.view', 'roles.view'],
      array[]::text[]),
    ('trip_agent', 'Trip tracking', 'Driver follow-up, exceptions and POD.',
      array['bookings.view', 'trips.view', 'trips.create', 'trips.edit', 'dispatch.view',
        'transporters.view', 'transporters.see_phone', 'shippers.view', 'tickets.view',
        'tickets.create', 'tickets.edit', 'interactions.view', 'interactions.create', 'tasks.view',
        'tasks.edit', 'templates.view', 'staff.view', 'roles.view'],
      array[]::text[]),
    ('verification_agent', 'Verification', 'KYC of transporters, trucks and drivers.',
      array['transporter_leads.view', 'transporter_leads.edit', 'transporter_leads.see_phone',
        'transporters.view', 'transporters.create', 'transporters.edit', 'transporters.see_phone',
        'verification.view', 'verification.create', 'verification.edit', 'verification.approve',
        'tickets.view', 'tickets.create', 'interactions.view', 'interactions.create', 'tasks.view',
        'tasks.edit', 'templates.view', 'staff.view', 'roles.view'],
      array[]::text[]),
    ('finance', 'Finance', 'Invoices, receivables, payables and commission.',
      array['bookings.view', 'trips.view', 'shippers.view', 'transporters.view', 'pricing.view',
        'finance.%', 'tickets.view', 'tickets.create', 'tickets.edit', 'interactions.view',
        'interactions.create', 'tasks.view', 'tasks.edit', 'reports.%', 'templates.view',
        'staff.view', 'roles.view'],
      array[]::text[]),
    ('qa_auditor', 'QA / auditor', 'Read-only everywhere, plus the audit log. No phone numbers.',
      array['%.view'], array[]::text[])
$$;

-- Installs (or re-syncs) the system roles of one account.
create or replace function app.install_system_roles(p_account uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_role uuid;
begin
  for r in select * from app.system_role_matrix() loop
    insert into public.roles (client_account_id, key, name, description, is_system)
    values (p_account, r.key, r.name, r.description, true)
    on conflict (client_account_id, key) do update
      set name = excluded.name, description = excluded.description, is_system = true
    returning id into v_role;

    delete from public.role_permissions rp
    where rp.role_id = v_role
      and not (rp.permission_key like any (r.include_patterns)
               and not rp.permission_key like any (r.exclude_patterns || array['']));

    insert into public.role_permissions (client_account_id, role_id, permission_key)
    select p_account, v_role, p.key
    from public.permissions p
    where p.key like any (r.include_patterns)
      and not p.key like any (r.exclude_patterns || array[''])
    on conflict (role_id, permission_key) do nothing;
  end loop;
end;
$$;

create or replace function app.on_client_account_created()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.install_system_roles(new.id);
  return null;
end;
$$;
create trigger client_accounts_install_roles after insert on public.client_accounts
  for each row execute function app.on_client_account_created();

select set_config('app.reason', 'Install system roles (ops_permissions migration)', true);
select app.install_system_roles(id) from public.client_accounts;

-- ---------------------------------------------------------------------------
-- 3. staff.role (enum) -> staff.role_id.
-- ---------------------------------------------------------------------------
alter table public.staff add column role_id uuid;
update public.staff s set role_id = r.id
from public.roles r
where r.client_account_id = s.client_account_id and r.key = s.role::text;
alter table public.staff
  alter column role_id set not null,
  add constraint staff_role_fk foreign key (role_id, client_account_id)
    references public.roles (id, client_account_id);
create index staff_role_idx on public.staff (role_id);

drop trigger staff_require_reason on public.staff;

-- Functions whose signatures use the enum go first.
drop function public.ops_save_staff(uuid, uuid, text, text, public.staff_role, uuid, boolean, text);
drop function public.ops_me();
drop function app.has_role(uuid, public.staff_role[]);
drop function app.lead_reader_roles(text);
drop function app.my_role(uuid);

alter table public.staff drop column role;
drop type public.staff_role;

create trigger staff_require_reason before update or delete on public.staff
  for each row execute function audit.require_reason('role_id', 'active', 'client_account_id');

-- ---------------------------------------------------------------------------
-- 4. Permission helpers (used by every policy).
-- ---------------------------------------------------------------------------
create or replace function app.my_role_id(p_account uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.role_id
  from public.staff s
  join public.client_accounts a on a.id = s.client_account_id and a.active
  where s.user_id = (select auth.uid()) and s.client_account_id = p_account and s.active
$$;

create or replace function app.is_staff(p_account uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.my_role_id(p_account) is not null
$$;

create or replace function app.has_permission(p_account uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.role_permissions rp
    where rp.role_id = app.my_role_id(p_account) and rp.permission_key = p_permission
  )
$$;

create or replace function app.my_permissions(p_account uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(rp.permission_key order by rp.permission_key), '{}')
  from public.role_permissions rp
  where rp.role_id = app.my_role_id(p_account)
$$;

create or replace function app.role_has_permission(p_role_id uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.role_permissions rp
    where rp.role_id = p_role_id and rp.permission_key = p_permission
  )
$$;

-- May the caller assign / manage holders of this role? Super admins
-- (roles.manage) may; anyone else only for roles strictly weaker than theirs.
create or replace function app.can_assign_role(p_account uuid, p_role_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.has_permission(p_account, 'roles.manage')
    or (
      not exists (
        select 1 from public.role_permissions t
        where t.role_id = p_role_id
          and t.permission_key <> all (app.my_permissions(p_account))
      )
      and exists (
        select 1 from unnest(app.my_permissions(p_account)) as mine (key)
        where not app.role_has_permission(p_role_id, mine.key)
      )
    )
$$;

-- Lead purpose limitation: which permission module a lead type belongs to.
create or replace function app.lead_module(p_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_type = 'account_deletion' then 'privacy_requests'
    when p_type in ('transporter', 'transporter_application', 'driver_waitlist') then 'transporter_leads'
    else 'leads'
  end
$$;

create or replace function app.can_read_lead(p_account uuid, p_type text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.has_permission(p_account, app.lead_module(p_type) || '.view')
$$;

create or replace function app.can_work_lead(p_account uuid, p_type text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.has_permission(p_account, app.lead_module(p_type) || '.edit')
$$;

create or replace function app.can_reveal_lead(p_account uuid, p_type text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.has_permission(p_account, app.lead_module(p_type) || '.see_phone')
$$;

grant execute on function app.my_role_id(uuid), app.is_staff(uuid), app.has_permission(uuid, text),
  app.my_permissions(uuid), app.role_has_permission(uuid, text), app.can_assign_role(uuid, uuid),
  app.lead_module(text), app.can_read_lead(uuid, text), app.can_work_lead(uuid, text),
  app.can_reveal_lead(uuid, text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Re-point everything that used the enum.
-- ---------------------------------------------------------------------------
create or replace function audit.record(
  p_account uuid, p_table text, p_row_id text, p_action text,
  p_changed text[], p_before jsonb, p_after jsonb, p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_staff record;
begin
  select s.id, r.key as role into v_staff
  from public.staff s
  join public.roles r on r.id = s.role_id
  where s.user_id = v_uid and s.client_account_id = p_account;

  insert into audit.log (
    client_account_id, actor_user_id, actor_staff_id, actor_staff_role, actor_db_role,
    table_name, row_id, action, changed, before, after, reason, request_id
  ) values (
    p_account, v_uid, v_staff.id, v_staff.role, audit.db_role(),
    p_table, p_row_id, p_action, p_changed, p_before, p_after, p_reason, audit.request_id()
  );
end;
$$;

create or replace function app.leads_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if app.lead_status_needs_reason(old.status, new.status)
    and coalesce(char_length(audit.current_reason()), 0) < 5 then
    raise exception 'A reason is required to move a lead from % to %', old.status, new.status
      using errcode = 'P0001', hint = 'reason_required';
  end if;

  if new.client_account_id is distinct from old.client_account_id
    and coalesce(char_length(audit.current_reason()), 0) < 5 then
    raise exception 'A reason is required to move a lead to another account'
      using errcode = 'P0001', hint = 'reason_required';
  end if;

  if new.assigned_to is distinct from old.assigned_to and new.assigned_to is not null
    and not exists (
      select 1 from public.staff s
      join public.role_permissions rp
        on rp.role_id = s.role_id and rp.permission_key = app.lead_module(new.type) || '.edit'
      where s.id = new.assigned_to
        and s.client_account_id = new.client_account_id
        and s.active
    ) then
    raise exception 'Assignee must be active staff who can work this lead'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function public.ops_reveal_lead_contact(p_id uuid, p_reason text)
returns table (phone_e164 text, email text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lead public.leads;
begin
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required to reveal contact details'
      using errcode = 'P0001', hint = 'reason_required';
  end if;
  select * into v_lead from public.leads l where l.id = p_id;
  if not found or not app.can_reveal_lead(v_lead.client_account_id, v_lead.type) then
    raise exception 'Lead not found or you cannot reveal its contact details'
      using errcode = '42501';
  end if;
  perform audit.record(
    v_lead.client_account_id, 'leads', v_lead.id::text, 'REVEAL',
    array['phone_e164', 'email'], null, null, btrim(p_reason)
  );
  return query select v_lead.phone_e164, v_lead.email;
end;
$$;

create or replace function app.can_read_row(p_account uuid, p_table text, p_row_id text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_table = 'leads' then
    return exists (
      select 1 from public.leads l
      where l.id::text = p_row_id and l.client_account_id = p_account
        and app.can_read_lead(l.client_account_id, l.type)
    );
  elsif p_table in ('staff', 'teams', 'roles', 'role_permissions') then
    return app.has_permission(p_account, 'audit.view');
  end if;
  return false;
end;
$$;

create or replace function public.ops_audit_feed(
  p_account uuid,
  p_table text default null,
  p_row_id text default null,
  p_limit integer default 50,
  p_before_id bigint default null
)
returns table (
  id bigint, at timestamptz, actor_name text, actor_staff_role text, actor_db_role text,
  table_name text, row_id text, action text, changed text[], before jsonb, after jsonb,
  reason text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_row_id is null then
    if not app.has_permission(p_account, 'audit.view') then
      raise exception 'You cannot read the audit log' using errcode = '42501';
    end if;
  elsif p_table is null or not app.can_read_row(p_account, p_table, p_row_id) then
    raise exception 'You cannot read this history' using errcode = '42501';
  end if;

  return query
    select l.id, l.at,
      coalesce(s.full_name, case l.actor_db_role
        when 'anon' then 'Website'
        when 'service_role' then 'System'
        else 'System (' || l.actor_db_role || ')' end),
      l.actor_staff_role, l.actor_db_role, l.table_name, l.row_id, l.action, l.changed,
      l.before, l.after, l.reason
    from audit.log l
    left join public.staff s on s.id = l.actor_staff_id
    where l.client_account_id = p_account
      and (p_table is null or l.table_name = p_table)
      and (p_row_id is null or l.row_id = p_row_id)
      and (p_before_id is null or l.id < p_before_id)
    order by l.id desc
    limit least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;

create or replace function public.ops_global_search(
  p_account uuid,
  p_q text,
  p_limit integer default 10
)
returns table (
  kind text, id uuid, ref text, title text, subtitle text, status text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q text := btrim(coalesce(p_q, ''));
  v_digits text := regexp_replace(v_q, '\D', '', 'g');
  v_compact text := regexp_replace(v_q, '[\s()+-]', '', 'g');
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 25);
  v_like text;
  v_ref bigint;
  -- Lead modules the caller may read, resolved once per call.
  v_modules text[];
begin
  if not app.is_staff(p_account) then
    raise exception 'Not staff in this account' using errcode = '42501';
  end if;
  select coalesce(array_agg(m), '{}') into v_modules
  from unnest(array['leads', 'transporter_leads', 'privacy_requests']) as m
  where app.has_permission(p_account, m || '.view');

  if char_length(v_q) < 2 and v_q !~ '^\d$' then
    return;
  end if;

  if v_q ~* '^ld[\s-]?\d{1,12}$' then
    v_ref := v_digits::bigint;
    return query
      select 'lead'::text, l.id, 'LD-' || l.ref, l.name,
        concat_ws(' · ', l.phone_masked, l.type, l.city), l.status, l.created_at
      from public.leads l
      where l.ref = v_ref and l.client_account_id = p_account
        and app.lead_module(l.type) = any (v_modules);
    return;
  end if;

  if v_compact ~ '^\d+$' then
    if char_length(v_digits) > 10 then
      v_digits := right(v_digits, 10);
    end if;
    v_ref := case when char_length(v_digits) <= 7 then v_digits::bigint end;
    return query
      select 'lead'::text, l.id, 'LD-' || l.ref, l.name,
        concat_ws(' · ', l.phone_masked, l.type, l.city), l.status, l.created_at
      from public.leads l
      where l.client_account_id = p_account
        and (l.ref = v_ref or (char_length(v_digits) >= 4 and l.phone_e164 like '%' || v_digits || '%'))
        and app.lead_module(l.type) = any (v_modules)
      order by (l.ref = v_ref) desc nulls last, l.created_at desc
      limit v_limit;
    return;
  end if;

  v_like := '%' || replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
    select 'lead'::text, l.id, 'LD-' || l.ref, l.name,
      concat_ws(' · ', l.phone_masked, nullif(l.company, ''), l.type, l.city), l.status,
      l.created_at
    from public.leads l
    where l.client_account_id = p_account
      and (lower(l.name) like v_like or lower(l.company) like v_like)
      and app.lead_module(l.type) = any (v_modules)
    order by l.created_at desc
    limit v_limit;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. ops_me, ops_save_staff, ops_save_role.
-- ---------------------------------------------------------------------------
create or replace function public.ops_me()
returns table (
  staff_id uuid, client_account_id uuid, account_slug text, account_name text,
  is_sandbox boolean, role_id uuid, role_key text, role_name text, permissions text[],
  full_name text, email text, team_id uuid
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '42501';
  end if;

  select lower(u.email) into v_email
  from auth.users u
  where u.id = v_uid and u.email_confirmed_at is not null;

  if v_email is not null and exists (
    select 1 from public.staff s where s.email = v_email and s.user_id is null and s.active
  ) then
    perform set_config('app.reason', 'First sign-in: linked by verified email', true);
    update public.staff s set user_id = v_uid
    where s.email = v_email and s.user_id is null and s.active;
  end if;

  return query
    select s.id, a.id, a.slug, a.name, a.is_sandbox, r.id, r.key, r.name,
      coalesce((select array_agg(rp.permission_key order by rp.permission_key)
                from public.role_permissions rp where rp.role_id = r.id), '{}'),
      s.full_name, s.email, s.team_id
    from public.staff s
    join public.client_accounts a on a.id = s.client_account_id and a.active
    join public.roles r on r.id = s.role_id
    where s.user_id = v_uid and s.active
    order by a.is_sandbox, a.name;
end;
$$;

create or replace function public.ops_save_staff(
  p_account uuid,
  p_id uuid,
  p_email text,
  p_full_name text,
  p_role_id uuid,
  p_team_id uuid,
  p_active boolean,
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.staff;
  v_id uuid;
begin
  if not app.has_permission(p_account, case when p_id is null then 'staff.create' else 'staff.edit' end) then
    raise exception 'You cannot manage staff' using errcode = '42501';
  end if;
  if not exists (select 1 from public.roles where id = p_role_id and client_account_id = p_account) then
    raise exception 'Role not found in this account' using errcode = 'P0002';
  end if;

  if p_id is not null then
    select * into v_existing from public.staff where id = p_id and client_account_id = p_account;
    if not found then
      raise exception 'Staff member not found' using errcode = 'P0002';
    end if;
    if v_existing.user_id = auth.uid()
      and (v_existing.role_id <> p_role_id or v_existing.active <> p_active) then
      raise exception 'You cannot change your own role or deactivate yourself'
        using errcode = '42501';
    end if;
    if not app.can_assign_role(p_account, v_existing.role_id) then
      raise exception 'You cannot manage staff with this role' using errcode = '42501';
    end if;
  end if;

  if not app.can_assign_role(p_account, p_role_id) then
    raise exception 'You cannot assign a role as strong as your own' using errcode = '42501';
  end if;

  perform set_config('app.reason', coalesce(p_reason, ''), true);

  if p_id is null then
    insert into public.staff (client_account_id, email, full_name, role_id, team_id, active)
    values (p_account, lower(btrim(p_email)), btrim(p_full_name), p_role_id, p_team_id, p_active)
    returning id into v_id;
  else
    update public.staff set
      email = case when user_id is null then lower(btrim(p_email)) else email end,
      full_name = btrim(p_full_name),
      role_id = p_role_id,
      team_id = p_team_id,
      active = p_active
    where id = p_id
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- Custom roles (super admin only). System roles are fixed: clone them instead.
create or replace function public.ops_save_role(
  p_account uuid,
  p_id uuid,
  p_key text,
  p_name text,
  p_description text,
  p_permissions text[],
  p_reason text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role public.roles;
  v_id uuid;
  v_unknown text;
begin
  if not app.has_permission(p_account, 'roles.manage') then
    raise exception 'Only super admins manage roles' using errcode = '42501';
  end if;
  select k into v_unknown from unnest(p_permissions) as k
  where k not in (select key from public.permissions) limit 1;
  if v_unknown is not null then
    raise exception 'Unknown permission %', v_unknown using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.roles (client_account_id, key, name, description, is_system)
    values (p_account, lower(btrim(p_key)), btrim(p_name), p_description, false)
    returning id into v_id;
  else
    select * into v_role from public.roles where id = p_id and client_account_id = p_account;
    if not found then
      raise exception 'Role not found' using errcode = 'P0002';
    end if;
    if v_role.is_system then
      raise exception 'System roles cannot be changed. Create a custom role instead.'
        using errcode = '42501';
    end if;
    if coalesce(char_length(btrim(p_reason)), 0) < 5 then
      raise exception 'A reason is required to change a role'
        using errcode = 'P0001', hint = 'reason_required';
    end if;
    perform set_config('app.reason', btrim(p_reason), true);
    update public.roles set name = btrim(p_name), description = p_description where id = p_id;
    delete from public.role_permissions
    where role_id = p_id and permission_key <> all (p_permissions);
    v_id := p_id;
  end if;

  insert into public.role_permissions (client_account_id, role_id, permission_key)
  select p_account, v_id, k from unnest(p_permissions) as k
  on conflict (role_id, permission_key) do nothing;
  return v_id;
end;
$$;

revoke all on function public.ops_me() from public, anon;
revoke all on function public.ops_save_staff(uuid, uuid, text, text, uuid, uuid, boolean, text) from public, anon;
revoke all on function public.ops_save_role(uuid, uuid, text, text, text, text[], text) from public, anon;
grant execute on function public.ops_me() to authenticated, service_role;
grant execute on function public.ops_save_staff(uuid, uuid, text, text, uuid, uuid, boolean, text)
  to authenticated, service_role;
grant execute on function public.ops_save_role(uuid, uuid, text, text, text, text[], text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Access to the new tables.
-- ---------------------------------------------------------------------------
grant select on public.permissions, public.roles, public.role_permissions to authenticated;
grant all on public.permissions, public.roles, public.role_permissions to service_role;

create policy "staff read the permission catalogue" on public.permissions
  for select to authenticated using (true);
create policy "staff read roles in their account" on public.roles
  for select to authenticated using (app.is_staff(client_account_id));
create policy "staff read role permissions in their account" on public.role_permissions
  for select to authenticated using (app.is_staff(client_account_id));
