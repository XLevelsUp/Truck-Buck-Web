-- Phase 3 directory and KYC (3/3): bank details, KYC checks, duplicates.
--
--   * transporter_bank_accounts: the account number is never granted to
--     staff (account_masked is). A change is a request (transporters.edit)
--     that finance approves (finance.approve, not the requester). Approving
--     replaces the previous active account. No direct writes.
--   * kyc_checks: results from the KYC adapter (Edge Function `kyc-check`:
--     mock today; Setu, DigiLocker, Vahan or a penny-drop provider later).
--     Written through ops_record_kyc_check so the caller is audited.
--   * Duplicates: ops_find_duplicates lists likely pairs (same PAN or GSTIN
--     prefix, or very similar names); ops_merge_records moves every linked
--     row to the record kept and marks the other merged (never deleted, so
--     its history stays readable).
-- Rollback: supabase/rollbacks/20261205090200_ops_bank_kyc_merge.down.sql

select set_config('app.reason', 'Phase 3 defaults (ops_bank_kyc_merge migration)', true);

-- ---------------------------------------------------------------------------
-- Bank accounts
-- ---------------------------------------------------------------------------
create table public.transporter_bank_accounts (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  transporter_id      uuid not null,
  holder_name         text not null check (char_length(holder_name) between 2 and 120),
  account_number      text not null check (account_number ~ '^[0-9]{9,18}$'),
  account_masked      text generated always as ('•••• ' || right(account_number, 4)) stored,
  ifsc                text not null check (ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  bank_name           text,
  status              text not null default 'pending_approval'
                      check (status in ('pending_approval', 'active', 'rejected', 'replaced')),
  verification        text not null default 'not_checked'
                      check (verification in ('not_checked', 'verified', 'name_mismatch', 'failed')),
  verified_name       text,
  requested_by        uuid references public.staff (id),
  request_reason      text,
  decided_by          uuid references public.staff (id),
  decided_at          timestamptz,
  decision_reason     text,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (id, client_account_id),
  foreign key (transporter_id, client_account_id) references public.transporters (id, client_account_id)
);
create unique index transporter_bank_accounts_active_idx on public.transporter_bank_accounts (transporter_id)
  where status = 'active';
create index transporter_bank_accounts_pending_idx on public.transporter_bank_accounts (client_account_id)
  where status = 'pending_approval';

select app.setup_ops_table('public.transporter_bank_accounts', 'transporters', array['account_number']);
-- Every write goes through the functions below.
revoke insert, update on public.transporter_bank_accounts from authenticated;

create or replace function public.ops_request_bank_change(
  p_transporter_id uuid, p_holder_name text, p_account_number text, p_ifsc text,
  p_bank_name text, p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid;
  v_id uuid;
begin
  select client_account_id into v_account from public.transporters where id = p_transporter_id;
  if v_account is null or not app.has_permission(v_account, 'transporters.edit') then
    raise exception 'Not found or you cannot change bank details' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required to change bank details' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  -- One open request per transporter: a new one replaces the old.
  update public.transporter_bank_accounts set status = 'rejected', decision_reason = 'Superseded by a newer request',
    decided_at = now()
  where transporter_id = p_transporter_id and status = 'pending_approval';
  insert into public.transporter_bank_accounts (client_account_id, transporter_id, holder_name, account_number,
    ifsc, bank_name, requested_by, request_reason)
  values (v_account, p_transporter_id, btrim(p_holder_name), regexp_replace(p_account_number, '\s', '', 'g'),
    upper(btrim(p_ifsc)), nullif(btrim(p_bank_name), ''), app.my_staff_id(v_account), btrim(p_reason))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.ops_request_bank_change(uuid, text, text, text, text, text) from public, anon;
grant execute on function public.ops_request_bank_change(uuid, text, text, text, text, text) to authenticated, service_role;

create or replace function public.ops_decide_bank_change(p_id uuid, p_approve boolean, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.transporter_bank_accounts;
  v_me uuid;
begin
  select * into v_row from public.transporter_bank_accounts where id = p_id for update;
  if v_row.id is null or not app.has_permission(v_row.client_account_id, 'finance.approve') then
    raise exception 'Not found or you cannot approve bank details' using errcode = '42501';
  end if;
  if v_row.status <> 'pending_approval' then
    raise exception 'This request was already decided' using errcode = 'P0001';
  end if;
  v_me := app.my_staff_id(v_row.client_account_id);
  if v_row.requested_by = v_me then
    raise exception 'Someone else must approve a bank change you requested' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  if p_approve and v_row.verification in ('failed', 'name_mismatch') then
    raise exception 'The bank check failed; ask for corrected details' using errcode = 'P0001', hint = 'check_failed';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  if p_approve then
    update public.transporter_bank_accounts set status = 'replaced'
    where transporter_id = v_row.transporter_id and status = 'active';
  end if;
  update public.transporter_bank_accounts
  set status = case when p_approve then 'active' else 'rejected' end,
      decided_by = v_me, decided_at = now(), decision_reason = btrim(p_reason)
  where id = p_id;
end;
$$;
revoke all on function public.ops_decide_bank_change(uuid, boolean, text) from public, anon;
grant execute on function public.ops_decide_bank_change(uuid, boolean, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- KYC checks (adapter results)
-- ---------------------------------------------------------------------------
create table public.kyc_checks (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  kind                text not null check (kind in ('gstin', 'pan', 'vehicle_rc', 'driving_licence', 'bank_account')),
  subject_type        text not null check (subject_type in ('shipper', 'transporter', 'truck', 'driver', 'bank_account')),
  subject_id          uuid not null,
  provider            text not null,
  status              text not null check (status in ('verified', 'mismatch', 'not_found', 'failed')),
  summary             jsonb not null default '{}'::jsonb,
  provider_ref        text,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid
);
create index kyc_checks_subject_idx on public.kyc_checks (subject_type, subject_id, created_at desc);
select app.setup_ops_table('public.kyc_checks', 'verification');
revoke insert, update on public.kyc_checks from authenticated;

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

-- ---------------------------------------------------------------------------
-- Duplicates
-- ---------------------------------------------------------------------------
create or replace function public.ops_find_duplicates(p_account uuid, p_kind text, p_limit integer default 50)
returns table (keep_id uuid, keep_ref text, keep_name text, other_id uuid, other_ref text, other_name text,
               reason text, score numeric)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_kind not in ('shipper', 'transporter')
     or not app.has_permission(p_account, p_kind || 's.edit') then
    raise exception 'You cannot review duplicates here' using errcode = '42501';
  end if;
  return query execute format($q$
    select a.id, a.ref, a.name, b.id, b.ref, b.name,
      case
        when a.pan is not null and a.pan = b.pan then 'Same PAN'
        when a.gstin is not null and b.gstin is not null and substr(a.gstin, 3, 10) = substr(b.gstin, 3, 10) then 'Same PAN in GSTIN'
        else 'Similar name'
      end,
      round(extensions.similarity(lower(a.name), lower(b.name))::numeric, 2)
    from public.%1$I a
    join public.%1$I b on b.client_account_id = a.client_account_id and b.id > a.id
    where a.client_account_id = $1
      and a.merged_into is null and b.merged_into is null
      and (
        (a.pan is not null and a.pan = b.pan)
        or (a.gstin is not null and b.gstin is not null and substr(a.gstin, 3, 10) = substr(b.gstin, 3, 10))
        or extensions.similarity(lower(a.name), lower(b.name)) >= 0.6
      )
    order by 8 desc
    limit $2
  $q$, p_kind || 's') using p_account, least(greatest(coalesce(p_limit, 50), 1), 200);
end;
$$;
revoke all on function public.ops_find_duplicates(uuid, text, integer) from public, anon;
grant execute on function public.ops_find_duplicates(uuid, text, integer) to authenticated, service_role;

create or replace function public.ops_merge_records(p_kind text, p_keep_id uuid, p_merge_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table text := p_kind || 's';
  v_account uuid;
  v_other_account uuid;
  v_moved jsonb := '{}'::jsonb;
  v_fk record;
  v_poly record;
  v_count integer;
begin
  if p_kind not in ('shipper', 'transporter') then
    raise exception 'Only shippers and transporters can be merged' using errcode = '22023';
  end if;
  if p_keep_id = p_merge_id then
    raise exception 'Pick two different records' using errcode = '22023';
  end if;
  execute format('select client_account_id from public.%I where id = $1 and merged_into is null', v_table)
    into v_account using p_keep_id;
  execute format('select client_account_id from public.%I where id = $1 and merged_into is null', v_table)
    into v_other_account using p_merge_id;
  if v_account is null or v_other_account is distinct from v_account
     or not app.has_permission(v_account, v_table || '.edit')
     or (p_kind = 'transporter' and not app.has_permission(v_account, 'transporters.approve')) then
    raise exception 'Not found or you cannot merge these records' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required to merge' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', 'Merge: ' || btrim(p_reason), true);
  perform set_config('app.booking_transition', 'on', true);

  -- Only one active bank account survives: the kept record's, if it has one.
  if p_kind = 'transporter' and exists (select 1 from public.transporter_bank_accounts
                                         where transporter_id = p_keep_id and status = 'active') then
    update public.transporter_bank_accounts set status = 'replaced'
    where transporter_id = p_merge_id and status = 'active';
  end if;

  -- Every foreign key that points at the table (except merged_into itself).
  for v_fk in
    select c.conrelid::regclass as tbl, a.attname as col
    from pg_constraint c
    join lateral unnest(c.conkey, c.confkey) as k (src, dst) on true
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.src
    join pg_attribute r on r.attrelid = c.confrelid and r.attnum = k.dst
    where c.contype = 'f' and c.confrelid = ('public.' || v_table)::regclass and r.attname = 'id'
      and not (c.conrelid = ('public.' || v_table)::regclass and a.attname = 'merged_into')
  loop
    execute format('update %s set %I = $1 where %I = $2', v_fk.tbl, v_fk.col, v_fk.col)
      using p_keep_id, p_merge_id;
    get diagnostics v_count = row_count;
    if v_count > 0 then
      v_moved := v_moved || jsonb_build_object(v_fk.tbl::text || '.' || v_fk.col, v_count);
    end if;
  end loop;

  -- Polymorphic links.
  for v_poly in
    select * from (values
      ('documents', 'owner_type', 'owner_id'),
      ('attachments', 'owner_type', 'owner_id'),
      ('interactions', 'party_type', 'party_id'),
      ('tickets', 'party_type', 'party_id'),
      ('ratings', 'ratee_type', 'ratee_id'),
      ('kyc_checks', 'subject_type', 'subject_id')
    ) as p (tbl, type_col, id_col)
    where exists (select 1 from information_schema.columns ic
                  where ic.table_schema = 'public' and ic.table_name = p.tbl and ic.column_name = p.type_col)
  loop
    execute format('update public.%I set %I = $1 where %I = $3 and %I = $2', v_poly.tbl, v_poly.id_col,
      v_poly.type_col, v_poly.id_col) using p_keep_id, p_merge_id, p_kind;
    get diagnostics v_count = row_count;
    if v_count > 0 then
      v_moved := v_moved || jsonb_build_object(v_poly.tbl || '.' || v_poly.id_col, v_count);
    end if;
  end loop;
  perform set_config('app.booking_transition', 'off', true);

  -- Keep the merged record readable, out of lists and search.
  if p_kind = 'shipper' then
    update public.shippers set merged_into = p_keep_id, status = 'inactive', gstin = null, pan = null,
      tags = array_append(tags, 'merged')
    where id = p_merge_id;
  else
    perform set_config('app.transporter_status', 'on', true);
    update public.transporters set merged_into = p_keep_id, status = 'suspended',
      status_reason = 'Merged into another transporter', gstin = null, pan = null
    where id = p_merge_id;
    perform set_config('app.transporter_status', 'off', true);
  end if;
  delete from public.search_index where source_table = v_table and source_id = p_merge_id;

  return v_moved;
end;
$$;
revoke all on function public.ops_merge_records(text, uuid, uuid, text) from public, anon;
grant execute on function public.ops_merge_records(text, uuid, uuid, text) to authenticated, service_role;

-- Table modules for record history.
create or replace function app.table_module(p_table text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when p_table in ('shippers', 'shipper_contacts', 'shipper_addresses') then 'shippers'
    when p_table in ('transporters', 'transporter_contacts', 'trucks', 'drivers', 'truck_drivers',
                     'transporter_bank_accounts') then 'transporters'
    when p_table in ('documents', 'verifications', 'kyc_checks') then 'verification'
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
