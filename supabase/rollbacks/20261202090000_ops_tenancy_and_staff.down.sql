-- Reverses 20261202090000_ops_tenancy_and_staff.sql.
drop table if exists public.staff;
drop table if exists public.teams;
drop table if exists public.client_accounts;
drop schema if exists app cascade;
drop type if exists public.staff_role;
