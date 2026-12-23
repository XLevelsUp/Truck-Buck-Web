-- FR8 parity phase 7: safer KYC and bank checks.
--
-- 1. Results come only from the kyc-check Edge Function. ops_record_kyc_check
--    could be called by staff with any status, so a bank account could be marked
--    verified without a check. svc_record_kyc_check (service role) replaces it,
--    still under the name and permissions of the person who ran the check.
-- 2. A check that is about a record of another account is refused.
-- 3. Setting `kyc_limits`: checks a day per account, as real ones cost money.
--    Each attempt counts, also one the provider never answered.
select set_config('app.reason', 'FR8 parity phase 7 KYC (migration)', true);

insert into public.settings (client_account_id, key, value, description)
select a.id, 'kyc_limits', '{"daily": 200}', 'KYC and bank checks a day. Real providers charge for each one.'
from public.client_accounts a
on conflict (client_account_id, key) do nothing;

create table app.kyc_usage (
  client_account_id uuid not null references public.client_accounts (id) on delete cascade,
  day date not null,
  used integer not null default 0,
  primary key (client_account_id, day)
);
alter table app.kyc_usage enable row level security;
revoke all on app.kyc_usage from public, anon, authenticated;

/** Takes one check from today's allowance; false when it is used up. */
create or replace function public.svc_kyc_slot(p_account uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer := coalesce((app.setting_json(p_account, 'kyc_limits', '{}') ->> 'daily')::integer, 200);
  v_day date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if v_limit < 1 then
    return false;
  end if;
  insert into app.kyc_usage as u (client_account_id, day, used) values (p_account, v_day, 1)
  on conflict (client_account_id, day) do update set used = u.used + 1 where u.used < v_limit;
  return found;
end;
$$;
revoke all on function public.svc_kyc_slot(uuid) from public, anon, authenticated;
grant execute on function public.svc_kyc_slot(uuid) to service_role;

/** Records a provider's answer in the name of the staff member who asked. */
create or replace function public.svc_record_kyc_check(
  p_actor uuid, p_account uuid, p_kind text, p_subject_type text, p_subject_id uuid,
  p_provider text, p_status text, p_summary jsonb, p_provider_ref text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_table text := case p_subject_type when 'shipper' then 'shippers' when 'transporter' then 'transporters'
    when 'truck' then 'trucks' when 'driver' then 'drivers' when 'bank_account' then 'transporter_bank_accounts' end;
  v_ok boolean;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_actor, 'role', 'authenticated',
    'iat', extract(epoch from now())::bigint)::text, true);
  if not (app.has_permission(p_account, 'verification.create') or app.has_permission(p_account, 'transporters.edit')) then
    raise exception 'You cannot run KYC checks' using errcode = '42501';
  end if;
  if v_table is null then
    raise exception 'Unknown record type' using errcode = '22023';
  end if;
  execute format('select exists (select 1 from public.%I where id = $1 and client_account_id = $2)', v_table)
    into v_ok using p_subject_id, p_account;
  if not v_ok then
    raise exception 'Record not found' using errcode = '42501';
  end if;
  insert into public.kyc_checks (client_account_id, kind, subject_type, subject_id, provider, status, summary, provider_ref,
    created_by)
  values (p_account, p_kind, p_subject_type, p_subject_id, p_provider, p_status, coalesce(p_summary, '{}'::jsonb),
    p_provider_ref, p_actor)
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
revoke all on function public.svc_record_kyc_check(uuid, uuid, text, text, uuid, text, text, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.svc_record_kyc_check(uuid, uuid, text, text, uuid, text, text, jsonb, text) to service_role;

revoke all on function public.ops_record_kyc_check(uuid, text, text, uuid, text, text, jsonb, text)
  from public, anon, authenticated;
