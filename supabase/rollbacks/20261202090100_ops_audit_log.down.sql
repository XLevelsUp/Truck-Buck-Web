-- Reverses 20261202090100_ops_audit_log.sql. DROPS THE AUDIT HISTORY: export audit.log first.
drop function if exists public.ops_save_staff(uuid, uuid, text, text, public.staff_role, uuid, boolean, text);
drop function if exists public.ops_me();
drop trigger if exists staff_require_reason on public.staff;
drop trigger if exists staff_audit on public.staff;
drop trigger if exists teams_audit on public.teams;
drop trigger if exists client_accounts_audit on public.client_accounts;
drop schema if exists audit cascade;
