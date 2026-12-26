-- Reverses 20261202090400_ops_global_search.sql (pg_trgm stays: other code may use it).
drop function if exists public.ops_global_search(uuid, text, integer);
drop index if exists public.leads_company_trgm_idx;
drop index if exists public.leads_name_trgm_idx;
drop index if exists public.leads_phone_trgm_idx;
