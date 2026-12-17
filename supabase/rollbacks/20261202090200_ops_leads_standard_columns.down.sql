-- Reverses 20261202090200_ops_leads_standard_columns.sql.
drop trigger if exists leads_audit on public.leads;
drop trigger if exists leads_stamp on public.leads;
drop index if exists public.leads_assigned_idx;
drop index if exists public.leads_account_created_idx;
drop index if exists public.leads_ref_idx;
alter table public.leads
  drop column if exists email_masked,
  drop column if exists phone_masked,
  drop column if exists assigned_to,
  drop column if exists updated_by,
  drop column if exists updated_at,
  drop column if exists created_by,
  drop column if exists ref,
  drop column if exists client_account_id;
