-- Reverses 20261204090000_ops_staff_access.sql.

drop function if exists public.ops_has_permission(uuid, text);
drop function if exists public.ops_force_logout(uuid, uuid, text);
drop function if exists public.ops_record_session(text);
drop function if exists public.ops_save_staff(uuid, uuid, text, text, uuid, uuid, boolean, text, text[], text[], jsonb);
drop function if exists public.ops_me();
drop table if exists public.staff_sessions;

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

revoke all on function public.ops_me() from public, anon;
revoke all on function public.ops_save_staff(uuid, uuid, text, text, uuid, uuid, boolean, text) from public, anon;
grant execute on function public.ops_me() to authenticated, service_role;
grant execute on function public.ops_save_staff(uuid, uuid, text, text, uuid, uuid, boolean, text) to authenticated, service_role;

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

select set_config('app.reason', 'Roll back ops_staff_access settings', true);
delete from public.settings where key in ('idle_timeout_minutes', 'allowed_email_domains', 'allowed_emails',
  'ip_allowlist', 'company_profile', 'gst_details');

drop function if exists app.install_account_defaults(uuid);
drop function if exists app.ip_allowed(uuid);
drop function if exists app.email_allowed(uuid, text);
drop function if exists app.setting(uuid, text);

alter table public.staff drop column if exists sessions_revoked_at, drop column if exists shift,
  drop column if exists skills, drop column if exists languages;
alter table audit.log drop column if exists user_agent, drop column if exists ip;

drop function if exists app.request_ip();
drop function if exists app.request_header(text);
