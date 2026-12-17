-- Phase 2 foundation (4/4): record history for every ops table, and settings
-- writes with a reason.
--
--   * app.can_read_row: anyone who can read a record (its module's .view
--     permission, same account) can read that record's audit history. Used by
--     ops_audit_feed for the History tab on every record page.
--   * ops_save_setting / ops_save_holiday: settings changes always carry a
--     reason (the table trigger requires one); SECURITY INVOKER, so RLS and
--     settings.edit apply.
-- Rollback: supabase/rollbacks/20261204090300_ops_history_and_settings.down.sql

create or replace function app.table_module(p_table text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_table in ('shippers', 'shipper_contacts', 'shipper_addresses') then 'shippers'
    when p_table in ('transporters', 'transporter_contacts', 'trucks', 'drivers', 'truck_drivers') then 'transporters'
    when p_table in ('documents', 'verifications') then 'verification'
    when p_table = 'contract_rates' then 'pricing'
    when p_table = 'enquiries' then 'enquiries'
    when p_table = 'quotes' then 'quotes'
    when p_table in ('bookings', 'booking_stops', 'attachments', 'ratings') then 'bookings'
    when p_table = 'booking_offers' then 'dispatch'
    when p_table in ('trips', 'trip_events', 'check_calls', 'pods') then 'trips'
    when p_table = 'interactions' then 'interactions'
    when p_table in ('tickets', 'ticket_events') then 'tickets'
    when p_table = 'tasks' then 'tasks'
    when p_table = 'message_templates' then 'templates'
    when p_table in ('invoices', 'invoice_lines', 'receivables', 'payables', 'payouts', 'commissions') then 'finance'
    when p_table in ('settings', 'holidays') then 'settings'
    when p_table in ('staff', 'teams', 'roles', 'role_permissions') then 'audit'
  end
$$;

create or replace function app.can_read_row(p_account uuid, p_table text, p_row_id text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_module text := app.table_module(p_table);
  v_exists boolean;
begin
  if p_table = 'leads' then
    return exists (
      select 1 from public.leads l
      where l.id::text = p_row_id and l.client_account_id = p_account
        and app.can_read_lead(l.client_account_id, l.type)
    );
  end if;
  if v_module is null or not app.has_permission(p_account, v_module || '.view') then
    return false;
  end if;
  execute format('select exists (select 1 from public.%I where id::text = $1 and client_account_id = $2)', p_table)
    into v_exists using p_row_id, p_account;
  return v_exists;
end;
$$;
grant execute on function app.table_module(text) to authenticated, service_role;

create or replace function public.ops_save_setting(p_account uuid, p_key text, p_value jsonb, p_reason text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform set_config('app.reason', coalesce(btrim(p_reason), ''), true);
  update public.settings set value = p_value where client_account_id = p_account and key = p_key;
  if not found then
    raise exception 'Setting % not found or you cannot change it', p_key using errcode = '42501';
  end if;
end;
$$;

create or replace function public.ops_save_holiday(p_account uuid, p_on date, p_name text, p_region text default null)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare v_id uuid;
begin
  insert into public.holidays (client_account_id, holiday_on, name, region)
  values (p_account, p_on, btrim(p_name), nullif(btrim(p_region), ''))
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.ops_save_setting(uuid, text, jsonb, text) from public, anon;
revoke all on function public.ops_save_holiday(uuid, date, text, text) from public, anon;
grant execute on function public.ops_save_setting(uuid, text, jsonb, text) to authenticated, service_role;
grant execute on function public.ops_save_holiday(uuid, date, text, text) to authenticated, service_role;
