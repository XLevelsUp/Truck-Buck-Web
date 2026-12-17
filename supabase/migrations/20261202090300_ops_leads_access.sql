-- Ops Console, phase 1 (4/5): purpose-limited access to leads, audited
-- status changes, audited contact reveals and the audit feed.
--
-- Who may read a lead depends on its type (DPDP purpose limitation):
--   account_deletion                       super_admin, ops_manager, qa_auditor
--   transporter, transporter_application,
--   driver_waitlist                        super_admin, ops_manager, team_lead,
--                                          verification_agent, qa_auditor
--   everything else (quotes, callbacks...) super_admin, ops_manager, team_lead,
--                                          shipper_agent, qa_auditor
-- Working a lead (status, assignee, contact reveal) is the same list without
-- qa_auditor, which is read-only everywhere. Dispatch, trip and finance agents
-- have no lead access.
--
-- Status changes that are overrides need a reason (enforced by trigger):
-- moving to lost or spam, or moving out of converted, lost or spam.
-- Rollback: supabase/rollbacks/20261202090300_ops_leads_access.down.sql

-- ---------------------------------------------------------------------------
-- 1. Purpose rules.
-- ---------------------------------------------------------------------------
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

create or replace function app.lead_status_needs_reason(p_from text, p_to text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_from is distinct from p_to
    and (p_to in ('lost', 'spam') or p_from in ('converted', 'lost', 'spam'))
$$;

grant execute on function app.lead_reader_roles(text), app.can_read_lead(uuid, text),
  app.can_work_lead(uuid, text), app.lead_status_needs_reason(text, text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Guard: reasons for status overrides; assignee must be active staff in the
--    same account who may work this lead type.
-- ---------------------------------------------------------------------------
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
create trigger leads_guard before update on public.leads
  for each row execute function app.leads_guard();

-- ---------------------------------------------------------------------------
-- 3. Grants and policies. phone_e164 and email are NOT granted; staff see the
--    masked columns. Staff may update status and assigned_to only.
-- ---------------------------------------------------------------------------
grant select (
  id, ref, client_account_id, created_at, created_by, updated_at, updated_by, type, name,
  phone_masked, email_masked, company, city, pickup, drop, truck_type_slug, pickup_date,
  weight_tonnes, material, distance_km, fare_min_paise, fare_max_paise, rate_card_version,
  served, details, utm, source_path, referrer, locale, consent_contact, consent_text_version,
  is_test, status, assigned_to
) on public.leads to authenticated;
grant update (status, assigned_to) on public.leads to authenticated;

create policy "staff read leads by purpose" on public.leads
  for select to authenticated
  using (app.can_read_lead(client_account_id, type));
create policy "staff work leads by purpose" on public.leads
  for update to authenticated
  using (app.can_work_lead(client_account_id, type))
  with check (app.can_work_lead(client_account_id, type));

-- ---------------------------------------------------------------------------
-- 4. RPCs.
-- ---------------------------------------------------------------------------

-- Status / assignee change. SECURITY INVOKER: RLS and column grants apply.
create or replace function public.ops_update_lead(
  p_id uuid,
  p_status text default null,
  p_assigned_to uuid default null,
  p_unassign boolean default false,
  p_reason text default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform set_config('app.reason', coalesce(p_reason, ''), true);
  update public.leads set
    status = coalesce(p_status, status),
    assigned_to = case when p_unassign then null else coalesce(p_assigned_to, assigned_to) end
  where id = p_id;
  if not found then
    raise exception 'Lead not found or you cannot change it' using errcode = '42501';
  end if;
end;
$$;

-- Returns the raw phone and email for a lead the caller may work, and audits
-- the reveal. Stand-in until click-to-call (phase 6) makes reveals rare.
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

-- Can the caller see this row (for its history)?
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

-- Audit feed. Whole-account feed: super_admin, ops_manager, qa_auditor.
-- One row's history: anyone who can read that row.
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

revoke all on function public.ops_update_lead(uuid, text, uuid, boolean, text) from public, anon;
revoke all on function public.ops_reveal_lead_contact(uuid, text) from public, anon;
revoke all on function public.ops_audit_feed(uuid, text, text, integer, bigint) from public, anon;
grant execute on function public.ops_update_lead(uuid, text, uuid, boolean, text) to authenticated, service_role;
grant execute on function public.ops_reveal_lead_contact(uuid, text) to authenticated, service_role;
grant execute on function public.ops_audit_feed(uuid, text, text, integer, bigint) to authenticated, service_role;
grant execute on function app.can_read_row(uuid, text, text) to authenticated, service_role;
