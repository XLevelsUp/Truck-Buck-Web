-- Phase 2 foundation (1/4): staff access controls.
--
--   * Who may sign in: per-account settings `allowed_email_domains` and
--     `allowed_emails` (named exceptions). Enforced when staff are provisioned
--     (ops_save_staff) and when a sign-in is bound to a staff row (ops_me).
--     Empty lists = no restriction (new accounts start open).
--   * Forced logout: ops_force_logout() deletes the person's Supabase Auth
--     sessions (no new tokens) and stamps staff.sessions_revoked_at; every
--     permission check rejects tokens issued before that moment, so access
--     ends immediately, not when the access token expires.
--   * Office IP allowlist: setting `ip_allowlist` (CIDRs). When non-empty,
--     permission checks fail for requests from other addresses.
--   * Session and device log: staff_sessions (sign-in, sign-out, idle
--     timeout, forced logout) with IP and user agent.
--   * audit.log records the request IP and user agent.
--   * Staff profile: languages, shift, desk skills.
-- Rollback: supabase/rollbacks/20261204090000_ops_staff_access.down.sql

-- ---------------------------------------------------------------------------
-- 1. Request context.
-- ---------------------------------------------------------------------------
create or replace function app.request_header(p_name text)
returns text
language sql
stable
set search_path = ''
as $$
  select nullif(current_setting('request.headers', true), '')::jsonb ->> lower(p_name)
$$;

-- Client IP as seen by the API gateway (first X-Forwarded-For hop).
create or replace function app.request_ip()
returns inet
language plpgsql
stable
set search_path = ''
as $$
declare
  v_raw text := coalesce(app.request_header('cf-connecting-ip'),
                         split_part(app.request_header('x-forwarded-for'), ',', 1));
begin
  return nullif(btrim(v_raw), '')::inet;
exception when others then
  return null;
end;
$$;

grant execute on function app.request_header(text), app.request_ip() to authenticated, service_role;

alter table audit.log add column ip inet, add column user_agent text;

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
    table_name, row_id, action, changed, before, after, reason, request_id, ip, user_agent
  ) values (
    p_account, v_uid, v_staff.id, v_staff.role, audit.db_role(),
    p_table, p_row_id, p_action, p_changed, p_before, p_after, p_reason, audit.request_id(),
    app.request_ip(), left(app.request_header('user-agent'), 300)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Settings helpers and account defaults.
-- ---------------------------------------------------------------------------
create or replace function app.setting(p_account uuid, p_key text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select value from public.settings where client_account_id = p_account and key = p_key
$$;

create or replace function app.email_allowed(p_account uuid, p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with cfg as (
    select coalesce(app.setting(p_account, 'allowed_email_domains'), '[]'::jsonb) as domains,
           coalesce(app.setting(p_account, 'allowed_emails'), '[]'::jsonb) as emails
  )
  select (jsonb_array_length(cfg.domains) = 0 and jsonb_array_length(cfg.emails) = 0)
      or exists (select 1 from jsonb_array_elements_text(cfg.emails) e where lower(e) = lower(btrim(p_email)))
      or exists (select 1 from jsonb_array_elements_text(cfg.domains) d
                 where lower(split_part(btrim(p_email), '@', 2)) = lower(d))
  from cfg
$$;

create or replace function app.ip_allowed(p_account uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_list jsonb := coalesce(app.setting(p_account, 'ip_allowlist'), '[]'::jsonb);
  v_ip inet;
begin
  if jsonb_array_length(v_list) = 0 then
    return true;
  end if;
  v_ip := app.request_ip();
  if v_ip is null then
    -- Direct database connections (migrations, jobs) have no request IP.
    return audit.db_role() <> 'authenticated';
  end if;
  return exists (select 1 from jsonb_array_elements_text(v_list) c where v_ip <<= c::inet);
end;
$$;

grant execute on function app.setting(uuid, text), app.email_allowed(uuid, text), app.ip_allowed(uuid)
  to authenticated, service_role;

create or replace function app.install_account_defaults(p_account uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.settings (client_account_id, key, value, description)
  select p_account, d.key, d.value, d.description
  from (values
    ('offer_timeout_minutes', '30'::jsonb, 'Minutes before an unanswered offer cascades to the next batch.'),
    ('escalate_unassigned_hours', '4'::jsonb, 'Escalate to the team lead when pickup is this close and no truck is assigned.'),
    ('enquiry_first_contact_minutes', '15'::jsonb, 'First contact SLA for new enquiries.'),
    ('check_call_interval_hours', '4'::jsonb, 'Check-call interval while in transit.'),
    ('advance_pct', '70'::jsonb, 'Transporter advance on loading, % of agreed cost.'),
    ('business_hours', '{"start":"08:00","end":"22:00","days":[1,2,3,4,5,6]}'::jsonb, 'IST hours when SLA timers run.'),
    ('idle_timeout_minutes', '30'::jsonb, 'Sign staff out after this many minutes without input.'),
    ('allowed_email_domains', '[]'::jsonb, 'Email domains staff may sign in with. Empty = any.'),
    ('allowed_emails', '[]'::jsonb, 'Individual addresses allowed in addition to the domains.'),
    ('ip_allowlist', '[]'::jsonb, 'Office IP ranges (CIDR). Empty = any address.'),
    ('company_profile', '{}'::jsonb, 'Legal name, address, contact details for documents.'),
    ('gst_details', '{}'::jsonb, 'GSTIN, state, SAC defaults (confirm with the CA).')
  ) as d (key, value, description)
  on conflict (client_account_id, key) do nothing;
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
  perform app.install_account_defaults(new.id);
  return null;
end;
$$;

select set_config('app.reason', 'Phase 2 defaults (ops_staff_access migration)', true);
select app.install_account_defaults(id) from public.client_accounts;

-- The real account: Workspace domain, plus every existing staff address
-- outside it as a named exception (so nobody already provisioned is locked out).
update public.settings set value = '["truckbuck.in"]'::jsonb
where key = 'allowed_email_domains'
  and client_account_id = (select id from public.client_accounts where slug = 'truckbuck');
update public.settings set value = coalesce((
    select jsonb_agg(distinct s.email)
    from public.staff s
    where s.client_account_id = settings.client_account_id and s.email not like '%@truckbuck.in'
  ), '[]'::jsonb)
where key = 'allowed_emails'
  and client_account_id = (select id from public.client_accounts where slug = 'truckbuck');
update public.settings set value = '["truckbuck.test"]'::jsonb
where key = 'allowed_email_domains'
  and client_account_id = (select id from public.client_accounts where slug = 'truckbuck-sandbox');

-- ---------------------------------------------------------------------------
-- 3. Staff profile and forced logout.
-- ---------------------------------------------------------------------------
alter table public.staff
  add column languages text[] not null default '{}',
  add column skills text[] not null default '{}',
  add column shift jsonb not null default '{}'::jsonb,
  add column sessions_revoked_at timestamptz;

-- Every permission check goes through here: active staff, active account,
-- token issued after any forced logout, request from an allowed IP.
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
    and (s.sessions_revoked_at is null
         or coalesce((auth.jwt() ->> 'iat')::bigint, 0) > extract(epoch from s.sessions_revoked_at))
    and app.ip_allowed(p_account)
$$;

create table public.staff_sessions (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  staff_id           uuid not null references public.staff (id),
  event              text not null check (event in ('sign_in', 'sign_out', 'idle_timeout', 'forced_logout')),
  ip                 inet,
  user_agent         text,
  actor_staff_id     uuid references public.staff (id),
  reason             text,
  at                 timestamptz not null default now()
);
create index staff_sessions_staff_idx on public.staff_sessions (staff_id, at desc);
alter table public.staff_sessions enable row level security;
revoke all on public.staff_sessions from anon, authenticated;
grant select on public.staff_sessions to authenticated;
grant all on public.staff_sessions to service_role;
create policy "staff read own sessions, managers read all" on public.staff_sessions
  for select to authenticated
  using (staff_id = app.my_staff_id(client_account_id) or app.has_permission(client_account_id, 'staff.edit'));

-- Called by the console on sign-in, sign-out and idle timeout.
create or replace function public.ops_record_session(p_event text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_event not in ('sign_in', 'sign_out', 'idle_timeout') then
    raise exception 'Unknown session event %', p_event using errcode = '22023';
  end if;
  insert into public.staff_sessions (client_account_id, staff_id, event, ip, user_agent)
  select s.client_account_id, s.id, p_event, app.request_ip(), left(app.request_header('user-agent'), 300)
  from public.staff s
  where s.user_id = auth.uid() and s.active;
end;
$$;

create or replace function public.ops_force_logout(p_account uuid, p_staff_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff public.staff;
begin
  if not app.has_permission(p_account, 'staff.edit') then
    raise exception 'You cannot sign staff out' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required to sign someone out'
      using errcode = 'P0001', hint = 'reason_required';
  end if;
  select * into v_staff from public.staff where id = p_staff_id and client_account_id = p_account;
  if not found then
    raise exception 'Staff member not found' using errcode = 'P0002';
  end if;
  if v_staff.user_id = auth.uid() then
    raise exception 'Use Sign out to end your own session' using errcode = '42501';
  end if;
  if not app.can_assign_role(p_account, v_staff.role_id) then
    raise exception 'You cannot sign out staff with this role' using errcode = '42501';
  end if;

  perform set_config('app.reason', btrim(p_reason), true);
  update public.staff set sessions_revoked_at = now() where id = p_staff_id;
  if v_staff.user_id is not null then
    delete from auth.sessions where user_id = v_staff.user_id;
  end if;
  insert into public.staff_sessions (client_account_id, staff_id, event, ip, user_agent, actor_staff_id, reason)
  values (p_account, p_staff_id, 'forced_logout', app.request_ip(), left(app.request_header('user-agent'), 300),
    app.my_staff_id(p_account), btrim(p_reason));
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. ops_me and ops_save_staff with the sign-in rules and profile fields.
-- ---------------------------------------------------------------------------
drop function public.ops_me();
create or replace function public.ops_me()
returns table (
  staff_id uuid, client_account_id uuid, account_slug text, account_name text,
  is_sandbox boolean, role_id uuid, role_key text, role_name text, permissions text[],
  full_name text, email text, team_id uuid, idle_timeout_minutes integer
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
    select 1 from public.staff s
    where s.email = v_email and s.user_id is null and s.active
      and app.email_allowed(s.client_account_id, v_email)
  ) then
    perform set_config('app.reason', 'First sign-in: linked by verified email', true);
    update public.staff s set user_id = v_uid
    where s.email = v_email and s.user_id is null and s.active
      and app.email_allowed(s.client_account_id, v_email);
  end if;

  return query
    select s.id, a.id, a.slug, a.name, a.is_sandbox, r.id, r.key, r.name,
      coalesce((select array_agg(rp.permission_key order by rp.permission_key)
                from public.role_permissions rp where rp.role_id = r.id), '{}'),
      s.full_name, s.email, s.team_id,
      coalesce((app.setting(a.id, 'idle_timeout_minutes') #>> '{}')::integer, 30)
    from public.staff s
    join public.client_accounts a on a.id = s.client_account_id and a.active
    join public.roles r on r.id = s.role_id
    where s.user_id = v_uid and s.active
      and app.email_allowed(a.id, s.email)
      and app.my_role_id(a.id) is not null
    order by a.is_sandbox, a.name;
end;
$$;

drop function public.ops_save_staff(uuid, uuid, text, text, uuid, uuid, boolean, text);
create or replace function public.ops_save_staff(
  p_account uuid,
  p_id uuid,
  p_email text,
  p_full_name text,
  p_role_id uuid,
  p_team_id uuid,
  p_active boolean,
  p_reason text default null,
  p_languages text[] default null,
  p_skills text[] default null,
  p_shift jsonb default null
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
  if p_id is null and not app.email_allowed(p_account, p_email) then
    raise exception 'This email domain is not allowed to sign in. Add it in Settings first.'
      using errcode = '22023', hint = 'email_not_allowed';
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
    insert into public.staff (client_account_id, email, full_name, role_id, team_id, active, languages, skills, shift)
    values (p_account, lower(btrim(p_email)), btrim(p_full_name), p_role_id, p_team_id, p_active,
      coalesce(p_languages, '{}'), coalesce(p_skills, '{}'), coalesce(p_shift, '{}'::jsonb))
    returning id into v_id;
  else
    update public.staff set
      email = case when user_id is null then lower(btrim(p_email)) else email end,
      full_name = btrim(p_full_name),
      role_id = p_role_id,
      team_id = p_team_id,
      active = p_active,
      languages = coalesce(p_languages, languages),
      skills = coalesce(p_skills, skills),
      shift = coalesce(p_shift, shift)
    where id = p_id
    returning id into v_id;
  end if;
  return v_id;
end;
$$;

-- Lets Edge Functions (caller's token) and the UI ask "may I?".
create or replace function public.ops_has_permission(p_account uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.has_permission(p_account, p_permission)
$$;

revoke all on function public.ops_me() from public, anon;
revoke all on function public.ops_save_staff(uuid, uuid, text, text, uuid, uuid, boolean, text, text[], text[], jsonb) from public, anon;
revoke all on function public.ops_record_session(text) from public, anon;
revoke all on function public.ops_force_logout(uuid, uuid, text) from public, anon;
revoke all on function public.ops_has_permission(uuid, text) from public, anon;
grant execute on function public.ops_me() to authenticated, service_role;
grant execute on function public.ops_save_staff(uuid, uuid, text, text, uuid, uuid, boolean, text, text[], text[], jsonb) to authenticated, service_role;
grant execute on function public.ops_record_session(text) to authenticated, service_role;
grant execute on function public.ops_force_logout(uuid, uuid, text) to authenticated, service_role;
grant execute on function public.ops_has_permission(uuid, text) to authenticated, service_role;
