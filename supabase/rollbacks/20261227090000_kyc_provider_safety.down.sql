-- Undoes 20261227090000_kyc_provider_safety. Deploy the earlier kyc-check first.
select set_config('app.reason', 'Roll back KYC safety', true);
create or replace function public.ops_record_kyc_check(
  p_account uuid, p_kind text, p_subject_type text, p_subject_id uuid,
  p_provider text, p_status text, p_summary jsonb, p_provider_ref text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not (app.has_permission(p_account, 'verification.create') or app.has_permission(p_account, 'transporters.edit')) then
    raise exception 'You cannot run KYC checks' using errcode = '42501';
  end if;
  insert into public.kyc_checks (client_account_id, kind, subject_type, subject_id, provider, status, summary, provider_ref)
  values (p_account, p_kind, p_subject_type, p_subject_id, p_provider, p_status, coalesce(p_summary, '{}'::jsonb), p_provider_ref)
  returning id into v_id;
  if p_kind = 'bank_account' then
    update public.transporter_bank_accounts
    set verification = case p_status when 'verified' then 'verified' when 'mismatch' then 'name_mismatch' else 'failed' end,
        verified_name = p_summary ->> 'name_at_bank'
    where id = p_subject_id and client_account_id = p_account;
  end if;
  return v_id;
end;
$$;
revoke all on function public.ops_record_kyc_check(uuid, text, text, uuid, text, text, jsonb, text) from public, anon;
grant execute on function public.ops_record_kyc_check(uuid, text, text, uuid, text, text, jsonb, text) to authenticated, service_role;
drop function public.svc_record_kyc_check(uuid, uuid, text, text, uuid, text, text, jsonb, text);
drop function public.svc_kyc_slot(uuid);
drop table app.kyc_usage;
delete from public.settings where key = 'kyc_limits';
