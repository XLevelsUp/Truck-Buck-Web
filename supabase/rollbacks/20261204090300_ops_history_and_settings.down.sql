-- Reverses 20261204090300_ops_history_and_settings.sql.
drop function if exists public.ops_save_holiday(uuid, date, text, text);
drop function if exists public.ops_save_setting(uuid, text, jsonb, text);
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
drop function if exists app.table_module(text);
