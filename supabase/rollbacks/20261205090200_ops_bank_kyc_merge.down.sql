-- Rollback of 20261205090200_ops_bank_kyc_merge.sql
drop function if exists public.ops_merge_records(text, uuid, uuid, text);
drop function if exists public.ops_find_duplicates(uuid, text, integer);
drop function if exists public.ops_record_kyc_check(uuid, text, text, uuid, text, text, jsonb, text);
drop function if exists public.ops_decide_bank_change(uuid, boolean, text);
drop function if exists public.ops_request_bank_change(uuid, text, text, text, text, text);
drop table if exists public.kyc_checks;
drop table if exists public.transporter_bank_accounts;
-- app.table_module: re-run its definition from 20261204090300_ops_history_and_settings.sql.
