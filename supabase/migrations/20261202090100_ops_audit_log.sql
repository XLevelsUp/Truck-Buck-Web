-- Ops Console, phase 1 (2/5): append-only audit log, reason enforcement,
-- staff sign-in binding (ops_me) and staff administration (ops_save_staff).
--
-- Every INSERT/UPDATE/DELETE on an Ops Console table writes one audit.log row:
-- who (auth user, staff row, staff role, database role), when, which row,
-- the changed columns with before/after values, the reason and a request id.
--
-- Reasons: a write passes its reason with
--   select set_config('app.reason', '<why>', true);
-- inside the same transaction. The ops_* RPCs do this for the browser.
-- Columns that need a reason (status and money overrides, role changes) are
-- guarded by audit.require_reason() or a table-specific guard trigger.
--
-- PII: trigger arguments name columns whose values are redacted in the log.
-- Schema `audit` is not exposed by the Data API; staff read it through
-- ops_audit_feed() (migration 4), which checks their role.
-- Rollback: supabase/rollbacks/20261202090100_ops_audit_log.down.sql

create schema if not exists audit;
revoke all on schema audit from public;
grant usage on schema audit to service_role;
alter default privileges for role postgres in schema audit revoke execute on functions from public;

create table audit.log (
  id                 bigint generated always as identity primary key,
  at                 timestamptz not null default now(),
  client_account_id  uuid,
  actor_user_id      uuid,
  actor_staff_id     uuid,
  actor_staff_role   text,
  actor_db_role      text not null,
  table_name         text not null,
  row_id             text,
  action             text not null check (action in ('INSERT', 'UPDATE', 'DELETE', 'REVEAL', 'EXPORT')),
  changed            text[],
  before             jsonb,
  after              jsonb,
  reason             text,
  request_id         text
);
create index audit_log_row_idx on audit.log (table_name, row_id, id desc);
create index audit_log_account_idx on audit.log (client_account_id, id desc);
create index audit_log_actor_idx on audit.log (actor_user_id, id desc);
comment on table audit.log is
  'Append-only record of every write and every PII reveal in the Ops Console. PII values are redacted.';

revoke all on audit.log from public, anon, authenticated;
grant select on audit.log to service_role;

-- Append-only, even for the table owner (a trigger, not just a missing grant).
create or replace function audit.deny_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'audit.log is append-only' using errcode = '42501';
end;
$$;
create trigger audit_log_append_only before update or delete or truncate on audit.log
  for each statement execute function audit.deny_change();

-- ---------------------------------------------------------------------------
-- Context helpers.
-- ---------------------------------------------------------------------------
create or replace function audit.current_reason()
returns text
language sql
stable
set search_path = ''
as $$
  select nullif(btrim(current_setting('app.reason', true)), '')
$$;

create or replace function audit.request_id()
returns text
language sql
stable
set search_path = ''
as $$
  select left(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-request-id', 64)
$$;

-- Database role of the caller: 'authenticated', 'anon', 'service_role' or the
-- login role for direct connections. (Inside SECURITY DEFINER code
-- current_user is the owner, so read the `role` setting PostgREST uses.)
create or replace function audit.db_role()
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(nullif(current_setting('role', true), ''), 'none'), session_user::text)
$$;

-- Writes one audit row. Used by the capture trigger and by RPCs that read PII.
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

-- ---------------------------------------------------------------------------
-- Generic capture trigger. TG_ARGV: column names whose values are redacted.
-- ---------------------------------------------------------------------------
create or replace function audit.capture()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_changed text[];
  v_before jsonb;
  v_after jsonb;
  v_account uuid;
  v_redact text[] := coalesce(tg_argv::text[], '{}');
  k text;
begin
  if tg_op = 'UPDATE' then
    select array_agg(key order by key) into v_changed
    from jsonb_object_keys(v_new) as key
    where v_new -> key is distinct from v_old -> key
      and key not in ('updated_at', 'updated_by');
    if v_changed is null then
      return null; -- nothing but the stamp columns changed
    end if;
    select jsonb_object_agg(key, v_old -> key), jsonb_object_agg(key, v_new -> key)
      into v_before, v_after
    from unnest(v_changed) as key;
  else
    v_before := v_old;
    v_after := v_new;
  end if;

  foreach k in array v_redact loop
    if v_before ? k and v_before -> k <> 'null'::jsonb then
      v_before := jsonb_set(v_before, array[k], '"[redacted]"');
    end if;
    if v_after ? k and v_after -> k <> 'null'::jsonb then
      v_after := jsonb_set(v_after, array[k], '"[redacted]"');
    end if;
  end loop;

  v_account := case
    when tg_table_name = 'client_accounts' then (v_row ->> 'id')::uuid
    else (v_row ->> 'client_account_id')::uuid
  end;

  perform audit.record(
    v_account, tg_table_name, v_row ->> 'id', tg_op, v_changed, v_before, v_after,
    audit.current_reason()
  );
  return null;
end;
$$;

-- Refuses an UPDATE that changes any TG_ARGV column, or a DELETE, without a
-- reason of at least 5 characters.
create or replace function audit.require_reason()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  k text;
  v_old jsonb := to_jsonb(old);
  v_new jsonb := case when tg_op = 'UPDATE' then to_jsonb(new) end;
begin
  if coalesce(char_length(audit.current_reason()), 0) >= 5 then
    return coalesce(new, old);
  end if;
  if tg_op = 'DELETE' then
    raise exception 'A reason is required to delete from %', tg_table_name
      using errcode = 'P0001', hint = 'reason_required';
  end if;
  foreach k in array tg_argv loop
    if v_new -> k is distinct from v_old -> k then
      raise exception 'A reason is required to change %.%', tg_table_name, k
        using errcode = 'P0001', hint = 'reason_required';
    end if;
  end loop;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Attach to the phase-1 tables.
-- ---------------------------------------------------------------------------
create trigger client_accounts_audit after insert or update or delete on public.client_accounts
  for each row execute function audit.capture();
create trigger teams_audit after insert or update or delete on public.teams
  for each row execute function audit.capture();
create trigger staff_audit after insert or update or delete on public.staff
  for each row execute function audit.capture();
create trigger staff_require_reason before update or delete on public.staff
  for each row execute function audit.require_reason('role', 'active', 'client_account_id');

-- ---------------------------------------------------------------------------
-- ops_me(): who am I? Binds pre-provisioned staff rows to the auth user on the
-- first sign-in with a verified email, then returns the user's memberships.
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- ops_save_staff(): create or update a staff member.
--   * super_admin: any role.
--   * ops_manager: may not create, change or assign super_admin / ops_manager.
--   * Nobody changes their own role or deactivates themselves.
--   * Role changes and deactivation need a reason.
-- ---------------------------------------------------------------------------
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
revoke all on function public.ops_save_staff(uuid, uuid, text, text, public.staff_role, uuid, boolean, text)
  from public, anon;
grant execute on function public.ops_me() to authenticated, service_role;
grant execute on function public.ops_save_staff(uuid, uuid, text, text, public.staff_role, uuid, boolean, text)
  to authenticated, service_role;
