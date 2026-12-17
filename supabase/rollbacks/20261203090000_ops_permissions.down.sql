-- Reverses 20261203090000_ops_permissions.sql: back to the fixed staff_role enum.
-- Refuses if any staff member holds a custom role (no enum value for it).
do $$ begin
  if exists (select 1 from public.staff s join public.roles r on r.id = s.role_id where not r.is_system) then
    raise exception 'Staff hold custom roles: reassign them to system roles first';
  end if;
end $$;

drop function if exists public.ops_save_role(uuid, uuid, text, text, text, text[], text);
drop function if exists public.ops_save_staff(uuid, uuid, text, text, uuid, uuid, boolean, text);
drop function if exists public.ops_me();

create type public.staff_role as enum (
  'super_admin', 'ops_manager', 'team_lead', 'shipper_agent', 'dispatch_agent',
  'trip_agent', 'verification_agent', 'finance', 'qa_auditor'
);
alter table public.staff add column role public.staff_role;
update public.staff s set role = r.key::public.staff_role from public.roles r where r.id = s.role_id;
alter table public.staff alter column role set not null;
drop trigger if exists staff_require_reason on public.staff;
alter table public.staff drop constraint staff_role_fk;
drop index if exists public.staff_role_idx;
alter table public.staff drop column role_id;
create trigger staff_require_reason before update or delete on public.staff
  for each row execute function audit.require_reason('role', 'active', 'client_account_id');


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

grant execute on function app.my_role(uuid), app.has_role(uuid, public.staff_role[]), app.is_staff(uuid)
  to authenticated, service_role;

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
  select s.id, s.role::text as role into v_staff
  from public.staff s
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

create or replace function public.ops_me()
returns table (
  staff_id uuid, client_account_id uuid, account_slug text, account_name text,
  is_sandbox boolean, role public.staff_role, full_name text, email text, team_id uuid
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
    select s.id, a.id, a.slug, a.name, a.is_sandbox, s.role, s.full_name, s.email, s.team_id
    from public.staff s
    join public.client_accounts a on a.id = s.client_account_id and a.active
    where s.user_id = v_uid and s.active
    order by a.is_sandbox, a.name;
end;
$$;

create or replace function public.ops_save_staff(
  p_account uuid,
  p_id uuid,
  p_email text,
  p_full_name text,
  p_role public.staff_role,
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
  v_my_role public.staff_role := app.my_role(p_account);
  v_existing public.staff;
  v_id uuid;
  v_protected public.staff_role[] := array['super_admin', 'ops_manager']::public.staff_role[];
begin
  if v_my_role is null or v_my_role not in ('super_admin', 'ops_manager') then
    raise exception 'Only super admins and ops managers manage staff' using errcode = '42501';
  end if;

  if p_id is not null then
    select * into v_existing from public.staff where id = p_id and client_account_id = p_account;
    if not found then
      raise exception 'Staff member not found' using errcode = 'P0002';
    end if;
    if v_existing.user_id = auth.uid()
      and (v_existing.role <> p_role or v_existing.active <> p_active) then
      raise exception 'You cannot change your own role or deactivate yourself'
        using errcode = '42501';
    end if;
  end if;

  if v_my_role = 'ops_manager'
    and (p_role = any (v_protected) or coalesce(v_existing.role = any (v_protected), false)) then
    raise exception 'Ops managers cannot manage super admins or ops managers'
      using errcode = '42501';
  end if;

  perform set_config('app.reason', coalesce(p_reason, ''), true);

  if p_id is null then
    insert into public.staff (client_account_id, email, full_name, role, team_id, active)
    values (p_account, lower(btrim(p_email)), btrim(p_full_name), p_role, p_team_id, p_active)
    returning id into v_id;
  else
    update public.staff set
      email = case when user_id is null then lower(btrim(p_email)) else email end,
      full_name = btrim(p_full_name),
      role = p_role,
      team_id = p_team_id,
      active = p_active
    where id = p_id
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

revoke all on function public.ops_me() from public, anon;
revoke all on function public.ops_save_staff(uuid, uuid, text, text, public.staff_role, uuid, boolean, text) from public, anon;
grant execute on function public.ops_me() to authenticated, service_role;
grant execute on function public.ops_save_staff(uuid, uuid, text, text, public.staff_role, uuid, boolean, text)
  to authenticated, service_role;

create or replace function app.lead_reader_roles(p_type text)
returns public.staff_role[]
language sql
immutable
set search_path = ''
as $$
  select case
    when p_type = 'account_deletion' then
      array['super_admin', 'ops_manager', 'qa_auditor']
    when p_type in ('transporter', 'transporter_application', 'driver_waitlist') then
      array['super_admin', 'ops_manager', 'team_lead', 'verification_agent', 'qa_auditor']
    else
      array['super_admin', 'ops_manager', 'team_lead', 'shipper_agent', 'qa_auditor']
  end::public.staff_role[]
$$;

create or replace function app.can_read_lead(p_account uuid, p_type text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.has_role(p_account, app.lead_reader_roles(p_type))
$$;

create or replace function app.can_work_lead(p_account uuid, p_type text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.has_role(
    p_account,
    array_remove(app.lead_reader_roles(p_type), 'qa_auditor'::public.staff_role)
  )
$$;

grant execute on function app.lead_reader_roles(text) to authenticated, service_role;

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
      where s.id = new.assigned_to
        and s.client_account_id = new.client_account_id
        and s.active
        and s.role = any (array_remove(app.lead_reader_roles(new.type), 'qa_auditor'))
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
  if not found or not app.can_work_lead(v_lead.client_account_id, v_lead.type) then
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
  elsif p_table in ('staff', 'teams') then
    return app.has_role(p_account, array['super_admin', 'ops_manager', 'qa_auditor']::public.staff_role[]);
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
    if not app.has_role(p_account, array['super_admin', 'ops_manager', 'qa_auditor']::public.staff_role[]) then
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
  -- Resolved once: the per-row purpose check is then a cheap immutable lookup.
  v_role public.staff_role := app.my_role(p_account);
begin
  if v_role is null then
    raise exception 'Not staff in this account' using errcode = '42501';
  end if;
  if char_length(v_q) < 2 and v_q !~ '^\d$' then
    return;
  end if;

  -- Lead ref: LD-1042, LD 1042, ld1042.
  if v_q ~* '^ld[\s-]?\d{1,12}$' then
    v_ref := v_digits::bigint;
    return query
      select 'lead'::text, l.id, 'LD-' || l.ref, l.name,
        concat_ws(' · ', l.phone_masked, l.type, l.city), l.status, l.created_at
      from public.leads l
      where l.ref = v_ref and l.client_account_id = p_account
        and v_role = any (app.lead_reader_roles(l.type));
    return;
  end if;

  -- Digits only (spaces, +, -, brackets allowed): ref and/or phone.
  if v_compact ~ '^\d+$' then
    -- Strip a leading 91 / 0 from full numbers so +91 98765 43210 and
    -- 098765 43210 both match +919876543210.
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
        and v_role = any (app.lead_reader_roles(l.type))
      order by (l.ref = v_ref) desc nulls last, l.created_at desc
      limit v_limit;
    return;
  end if;

  -- Free text: name or company contains the query.
  v_like := '%' || replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
    select 'lead'::text, l.id, 'LD-' || l.ref, l.name,
      concat_ws(' · ', l.phone_masked, nullif(l.company, ''), l.type, l.city), l.status,
      l.created_at
    from public.leads l
    where l.client_account_id = p_account
      and (lower(l.name) like v_like or lower(l.company) like v_like)
      and v_role = any (app.lead_reader_roles(l.type))
    -- Newest first only: a common word ("kumar") stops early on the
    -- (account, created_at) index instead of sorting every match.
    order by l.created_at desc
    limit v_limit;
end;
$$;

drop function if exists app.can_reveal_lead(uuid, text);
drop function if exists app.lead_module(text);
drop function if exists app.can_assign_role(uuid, uuid);
drop function if exists app.role_has_permission(uuid, text);
drop function if exists app.my_permissions(uuid);
drop function if exists app.has_permission(uuid, text);
drop function if exists app.my_role_id(uuid);
drop trigger if exists client_accounts_install_roles on public.client_accounts;
drop function if exists app.on_client_account_created();
drop function if exists app.install_system_roles(uuid);
drop function if exists app.system_role_matrix();
drop table if exists public.role_permissions;
drop table if exists public.roles;
drop table if exists public.permissions;

