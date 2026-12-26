-- Phase 9 F4: money out.
--
--   1. TDS worked out per transporter and financial year, and the small-fleet
--      declaration that exempts them.
--   2. Payouts: prepared by one person, approved by another, one per
--      transporter. Refused without a settled bank account.
--   3. The bank file: the only way to see full account numbers. Approvers
--      only, written to the audit log each time, never stored.
--   4. The result: a UTR books the payout; a failure puts the payables back.
--   5. Deductions (damage, shortage), each with a reason.
--
-- The console never moves money: finance uploads the file on the bank's site.
--
-- Rollback: supabase/rollbacks/20261216090300_ops_payouts.down.sql

select set_config('app.reason', 'Phase 9 payouts (migration)', true);

-- ---------------------------------------------------------------------------
-- 1. Columns, settings, TDS.
-- ---------------------------------------------------------------------------
alter table public.payables add column deduction_reason text;
grant select (deduction_reason) on public.payables to authenticated;
create index payables_transporter_open_idx on public.payables (client_account_id, transporter_id) where status = 'open';

alter table public.payouts
  add column batch_ref text,
  add column bank_account_id uuid references public.transporter_bank_accounts (id),
  add column gross_paise bigint not null default 0 check (gross_paise >= 0),
  add column tds_base_paise bigint not null default 0 check (tds_base_paise >= 0),
  add column tds_rate_pct numeric not null default 0 check (tds_rate_pct between 0 and 100),
  add column tds_paise bigint not null default 0 check (tds_paise >= 0),
  add column tds_note text,
  add column paid_on date,
  add column file_at timestamptz,
  drop constraint payouts_status_check,
  add constraint payouts_status_check check (status in ('requested', 'approved', 'paid', 'rejected', 'failed')),
  add constraint payouts_adds_up check (gross_paise = 0 or amount_paise = gross_paise - tds_paise);
grant select (batch_ref, bank_account_id, gross_paise, tds_base_paise, tds_rate_pct, tds_paise, tds_note, paid_on, file_at)
  on public.payouts to authenticated;
create unique index payouts_utr_idx on public.payouts (client_account_id, upper(utr)) where status = 'paid';
create index payouts_transporter_idx on public.payouts (client_account_id, transporter_id, created_at desc);

create table public.transporter_tds_declarations (
  id                uuid primary key default gen_random_uuid(),
  client_account_id uuid not null references public.client_accounts (id),
  transporter_id    uuid not null,
  fin_year          text not null check (fin_year ~ '^[0-9]{2}-[0-9]{2}$'),
  active            boolean not null default true,
  note              text not null,
  recorded_by       uuid references public.staff (id),
  created_at        timestamptz not null default now(),
  created_by        uuid,
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  unique (transporter_id, fin_year),
  foreign key (transporter_id, client_account_id) references public.transporters (id, client_account_id)
);
select app.setup_ops_table('public.transporter_tds_declarations', 'finance');
revoke insert, update, delete on public.transporter_tds_declarations from authenticated;

insert into public.settings (client_account_id, key, value, description)
select a.id, k.key, k.value, k.description from public.client_accounts a
cross join (values
  ('payout_bank_cooloff_hours', '24'::jsonb, 'Hours after a bank account is approved before it can be paid into.'),
  ('payout_file_columns', '[["Beneficiary Name", "holder_name"], ["Account Number", "account_number"], ["IFSC", "ifsc"], ["Amount", "amount"], ["Payment Mode", "mode"], ["Remarks", "ref"]]'::jsonb,
   'Columns of the bank file, in order: [heading, field]. Fields: holder_name, account_number, ifsc, bank_name, amount, mode, ref, date. Match your bank''s bulk upload format.')
) k (key, value, description)
on conflict (client_account_id, key) do nothing;

/**
 * What to pay each transporter for these payables, with TDS.
 *   - Nothing while each load is within the single limit and the year is within the yearly limit.
 *   - A load over the single limit is liable by itself; once the year passes the yearly limit,
 *     everything in it is, including what was paid earlier without TDS.
 *   - Nothing with a PAN, a fleet within the limit and this year's declaration.
 */
create or replace function app.payout_plan(p_account uuid, p_payables uuid[])
returns table (transporter_id uuid, transporter text, payable_ids uuid[], gross_paise bigint, tds_base_paise bigint,
  tds_rate_pct numeric, tds_paise bigint, net_paise bigint, tds_note text, bank_account_id uuid, account_masked text, blocked text)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_rules jsonb := app.setting_json(p_account, 'tds_rules', '{}');
  v_single bigint := coalesce((v_rules ->> 'single_limit_paise')::bigint, 0);
  v_yearly bigint := coalesce((v_rules ->> 'yearly_limit_paise')::bigint, 0);
  v_year text := app.fin_year(app.today_ist());
  v_hours numeric := app.setting_num(p_account, 'payout_bank_cooloff_hours', 24);
  g record;
  t public.transporters;
  v_bank public.transporter_bank_accounts;
  v_paid bigint;
  v_based bigint;
  v_declared boolean;
begin
  for g in
    select p.transporter_id as tid, array_agg(p.id order by p.due_on, p.id) as ids, sum(p.amount_paise - p.deductions_paise)::bigint as gross,
      coalesce(sum(p.amount_paise - p.deductions_paise) filter (where b.transporter_cost_paise > v_single), 0)::bigint as over_single
    from public.payables p left join public.bookings b on b.id = p.booking_id
    where p.client_account_id = p_account and p.id = any (p_payables) and p.status = 'open' group by p.transporter_id
  loop
    select * into t from public.transporters x where x.id = g.tid;
    select * into v_bank from public.transporter_bank_accounts x where x.transporter_id = g.tid and x.status = 'active';
    select coalesce(sum(x.gross_paise), 0), coalesce(sum(x.tds_base_paise), 0) into v_paid, v_based from public.payouts x
    where x.transporter_id = g.tid and x.status in ('requested', 'approved', 'paid')
      and app.fin_year(coalesce(x.paid_on, (x.created_at at time zone 'Asia/Kolkata')::date)) = v_year;
    v_declared := coalesce(app.is_valid_pan(t.pan), false) and t.fleet_size <= coalesce((v_rules ->> 'small_fleet_max')::int, 0)
      and exists (select 1 from public.transporter_tds_declarations d where d.transporter_id = g.tid and d.fin_year = v_year and d.active);

    transporter_id := g.tid; transporter := t.name; payable_ids := g.ids; gross_paise := g.gross;
    bank_account_id := v_bank.id; account_masked := v_bank.account_masked;
    tds_rate_pct := 0; tds_base_paise := 0;
    if v_declared then
      tds_note := 'No TDS: small-fleet declaration for ' || v_year;
      tds_base_paise := greatest(g.gross, 0);
    elsif v_paid + g.gross > v_yearly then
      tds_base_paise := greatest(g.gross + greatest(v_paid - v_based, 0), 0);
      tds_note := 'Over the yearly limit' || case when v_paid > v_based then ', includes earlier payments' else '' end;
    elsif g.over_single > 0 then
      tds_base_paise := g.over_single;
      tds_note := 'Load over the single limit';
    else
      tds_note := 'No TDS: below the limits';
    end if;
    if not v_declared and tds_base_paise > 0 then
      tds_rate_pct := case when not coalesce(app.is_valid_pan(t.pan), false) then (v_rules ->> 'no_pan_pct')::numeric
        when substr(upper(t.pan), 4, 1) in ('P', 'H') then (v_rules ->> 'individual_pct')::numeric else (v_rules ->> 'other_pct')::numeric end;
      if not coalesce(app.is_valid_pan(t.pan), false) then tds_note := tds_note || '. No PAN: higher rate'; end if;
    end if;
    -- Whole rupees, and never more than what is being paid.
    tds_paise := least(round(tds_base_paise * tds_rate_pct / 10000) * 100, greatest(g.gross, 0));
    net_paise := gross_paise - tds_paise;
    blocked := case
      when v_bank.id is null then 'No approved bank account'
      when v_bank.decided_at > now() - make_interval(mins => (v_hours * 60)::int) then
        'Bank account changed; can be paid from ' || app.fmt_ist(v_bank.decided_at + make_interval(mins => (v_hours * 60)::int))
      when net_paise <= 0 then 'Nothing left to pay' end;
    return next;
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Reading.
-- ---------------------------------------------------------------------------
/** Open payables by transporter, oldest due first, with what stops a payout. */
create or replace function public.ops_payables(p_account uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission(p_account, 'finance.view') then
    raise exception 'Your role cannot see finance' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(q) order by q.due_on, q.transporter) from (
    select x.transporter_id, x.transporter, x.gross_paise, x.tds_rate_pct, x.tds_paise, x.net_paise, x.tds_note, x.account_masked, x.blocked,
      app.is_valid_pan(t.pan) is true as has_pan, t.fleet_size,
      exists (select 1 from public.transporter_tds_declarations d where d.transporter_id = t.id and d.active
        and d.fin_year = app.fin_year(app.today_ist())) as declared,
      (select min(p.due_on) from public.payables p where p.id = any (x.payable_ids)) as due_on,
      (select jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'booking_id', p.booking_id, 'booking_ref', b.ref,
          'amount_paise', p.amount_paise, 'deductions_paise', p.deductions_paise, 'deduction_reason', p.deduction_reason, 'due_on', p.due_on)
          order by p.due_on, b.ref, p.kind)
        from public.payables p left join public.bookings b on b.id = p.booking_id where p.id = any (x.payable_ids)) as payables
    from app.payout_plan(p_account, array(select p.id from public.payables p where p.client_account_id = p_account and p.status = 'open')) x
    join public.transporters t on t.id = x.transporter_id) q), '[]'::jsonb);
end;
$$;

/** What these payables would pay, before anything is saved. */
create or replace function public.ops_payout_preview(p_account uuid, p_payables uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission(p_account, 'finance.view') then
    raise exception 'Your role cannot see finance' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(x) - 'bank_account_id' order by x.transporter) from app.payout_plan(p_account, p_payables) x), '[]'::jsonb);
end;
$$;

create or replace function public.ops_payouts(p_account uuid, p_scope text default 'open')
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission(p_account, 'finance.view') then
    raise exception 'Your role cannot see finance' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at desc) from (
    select p.id, p.ref, p.batch_ref, p.transporter_id, t.name as transporter, k.account_masked, p.gross_paise, p.tds_rate_pct, p.tds_paise,
      p.tds_note, p.amount_paise, p.status, p.utr, p.paid_on, p.rejection_reason as reason, p.file_at, p.created_at,
      p.prepared_by, sp.full_name as prepared_by_name, sa.full_name as approved_by_name,
      (select string_agg(distinct b.ref, ', ') from public.payables y join public.bookings b on b.id = y.booking_id where y.id = any (p.payable_ids)) as bookings
    from public.payouts p join public.transporters t on t.id = p.transporter_id
    left join public.transporter_bank_accounts k on k.id = p.bank_account_id
    left join public.staff sp on sp.id = p.prepared_by left join public.staff sa on sa.id = p.approved_by
    where p.client_account_id = p_account and (p_scope = 'all' or p.status in ('requested', 'approved'))
    order by p.created_at desc limit 200) q), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Prepare, approve, file, result.
-- ---------------------------------------------------------------------------
create or replace function public.ops_prepare_payouts(p_account uuid, p_payables uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch text;
  v_open integer;
  r record;
  v_count integer := 0;
begin
  if not app.has_permission(p_account, 'finance.create') then
    raise exception 'Your role cannot prepare payouts' using errcode = '42501';
  end if;
  perform 1 from public.payables p where p.id = any (p_payables) and p.client_account_id = p_account order by p.id for update;
  select count(*) into v_open from public.payables p where p.id = any (p_payables) and p.client_account_id = p_account and p.status = 'open';
  if v_open = 0 or v_open <> cardinality(p_payables) then
    raise exception 'Some of these are already in a payout. Refresh and pick again' using errcode = '23514', hint = 'invalid_state';
  end if;
  select string_agg(x.transporter || ': ' || x.blocked, '; ') as why into r from app.payout_plan(p_account, p_payables) x where x.blocked is not null;
  if r.why is not null then
    raise exception '%', r.why using errcode = '23514', hint = 'blocked';
  end if;
  perform set_config('app.reason', 'Payout prepared', true);
  v_batch := app.next_ref(p_account, 'PB');
  for r in select * from app.payout_plan(p_account, p_payables) loop
    insert into public.payouts (client_account_id, transporter_id, payable_ids, amount_paise, prepared_by, batch_ref, bank_account_id,
      gross_paise, tds_base_paise, tds_rate_pct, tds_paise, tds_note)
    values (p_account, r.transporter_id, r.payable_ids, r.net_paise, app.my_staff_id(p_account), v_batch, r.bank_account_id,
      r.gross_paise, r.tds_base_paise, r.tds_rate_pct, r.tds_paise, r.tds_note);
    update public.payables set status = 'in_payout' where id = any (r.payable_ids);
    v_count := v_count + 1;
  end loop;
  return jsonb_build_object('batch', v_batch, 'count', v_count);
end;
$$;

create or replace function public.ops_decide_payout(p_id uuid, p_approve boolean, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.payouts;
  v_me uuid;
begin
  select * into v_p from public.payouts where id = p_id for update;
  if not found or not app.has_permission(v_p.client_account_id, 'finance.approve') then
    raise exception 'Payout not found or you cannot approve it' using errcode = '42501';
  end if;
  v_me := app.my_staff_id(v_p.client_account_id);
  if v_p.status <> 'requested' then
    raise exception '% is already %', v_p.ref, v_p.status using errcode = '23514', hint = 'invalid_state';
  end if;
  if v_p.prepared_by = v_me then
    raise exception 'Someone else must approve what you prepared' using errcode = '23514', hint = 'maker_checker';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  if p_approve then
    perform app.assert_finance_ready(v_p.client_account_id);
    if not exists (select 1 from public.transporter_bank_accounts k where k.id = v_p.bank_account_id and k.status = 'active') then
      raise exception 'The bank account changed after % was prepared. Reject it and prepare it again', v_p.ref using errcode = '23514', hint = 'blocked';
    end if;
    update public.payouts set status = 'approved', approved_by = v_me, approved_at = now() where id = p_id;
  else
    update public.payouts set status = 'rejected', rejection_reason = btrim(p_reason) where id = p_id;
    update public.payables set status = 'open' where id = any (v_p.payable_ids);
  end if;
end;
$$;

/**
 * The bulk upload for the bank, as CSV text. The only place full account numbers leave the
 * database: approvers only, approved payouts only, logged every time, not stored.
 */
create or replace function public.ops_payout_file(p_account uuid, p_payouts uuid[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_columns jsonb := app.setting_json(p_account, 'payout_file_columns', '[]');
  v_csv text;
  v_refs jsonb;
  v_count integer;
begin
  if not app.has_permission(p_account, 'finance.approve') then
    raise exception 'Only a finance approver can make the bank file' using errcode = '42501';
  end if;
  if jsonb_array_length(v_columns) = 0 or exists (select 1 from jsonb_array_elements(v_columns) c
      where coalesce(c ->> 1, '') not in ('holder_name', 'account_number', 'ifsc', 'bank_name', 'amount', 'mode', 'ref', 'date')) then
    raise exception 'Check the bank file columns in Settings' using errcode = '23514';
  end if;
  select count(*), jsonb_agg(p.ref) into v_count, v_refs from public.payouts p
  where p.client_account_id = p_account and p.id = any (p_payouts) and p.status = 'approved';
  if v_count = 0 or v_count <> cardinality(p_payouts) then
    raise exception 'Only approved payouts go into the bank file' using errcode = '23514', hint = 'invalid_state';
  end if;
  if exists (select 1 from public.payouts p join public.transporter_bank_accounts k on k.id = p.bank_account_id
             where p.id = any (p_payouts) and k.status <> 'active') then
    raise exception 'A bank account changed after approval. Mark that payout as failed and prepare it again' using errcode = '23514', hint = 'blocked';
  end if;
  with f as (
    select p.ref, jsonb_build_object('holder_name', k.holder_name, 'account_number', k.account_number, 'ifsc', k.ifsc, 'bank_name', k.bank_name,
      'amount', to_char(p.amount_paise / 100.0, 'FM9999999999990.00'), 'mode', 'NEFT', 'ref', p.ref,
      'date', to_char(app.today_ist(), 'DD/MM/YYYY')) as v
    from public.payouts p join public.transporter_bank_accounts k on k.id = p.bank_account_id where p.id = any (p_payouts)
  )
  select (select string_agg('"' || replace(c ->> 0, '"', '""') || '"', ',' order by o) from jsonb_array_elements(v_columns) with ordinality x (c, o))
    || E'\r\n' || string_agg((select string_agg('"' || replace(
      -- Names starting like a formula must not run in Excel.
      regexp_replace(coalesce(f.v ->> (c ->> 1), ''), '^([=+@-])', '''\1'), '"', '""') || '"', ',' order by o)
      from jsonb_array_elements(v_columns) with ordinality x (c, o)), E'\r\n' order by f.ref) || E'\r\n'
  into v_csv from f;
  perform set_config('app.reason', 'Bank file downloaded', true);
  update public.payouts set file_at = now() where id = any (p_payouts);
  perform audit.record(p_account, 'payouts', null, 'EXPORT', null, null, jsonb_build_object('payouts', v_refs), 'Bank file with full account numbers');
  return jsonb_build_object('csv', v_csv, 'count', v_count);
end;
$$;

/** The bank paid it (with its UTR), or it failed or came back. */
create or replace function public.ops_record_payout_result(p_id uuid, p_paid boolean, p_utr text, p_paid_on date, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.payouts;
  v_utr text := nullif(upper(regexp_replace(coalesce(p_utr, ''), '\s', '', 'g')), '');
  v_same text;
  v_lines jsonb;
  v_booking uuid;
  r record;
begin
  select * into v_p from public.payouts where id = p_id for update;
  if not found or not app.has_permission(v_p.client_account_id, 'finance.edit') then
    raise exception 'Payout not found or your role cannot change it' using errcode = '42501';
  end if;
  -- What each booking's transporter was owed is settled in full; the tax part is owed to the government instead.
  select jsonb_agg(jsonb_build_object('account', 'transporter_payable', 'transporter', v_p.transporter_id, 'booking', y.booking_id,
      'debit', greatest(y.amount_paise - y.deductions_paise, 0), 'credit', greatest(y.deductions_paise - y.amount_paise, 0)))
  into v_lines from public.payables y where y.id = any (v_p.payable_ids);
  if p_paid then
    if v_p.status <> 'approved' then
      raise exception '% is %, not approved', v_p.ref, v_p.status using errcode = '23514', hint = 'invalid_state';
    end if;
    if char_length(coalesce(v_utr, '')) < 6 then
      raise exception 'Enter the UTR from the bank' using errcode = '23514';
    end if;
    select x.ref into v_same from public.payouts x where x.client_account_id = v_p.client_account_id and x.status = 'paid' and upper(x.utr) = v_utr;
    if found then
      raise exception 'This UTR is already on %', v_same using errcode = '23514', hint = 'duplicate_reference';
    end if;
    if p_paid_on is null or p_paid_on > app.today_ist() or p_paid_on < (v_p.approved_at at time zone 'Asia/Kolkata')::date then
      raise exception 'The payment date must be between the approval and today' using errcode = '23514';
    end if;
    perform set_config('app.reason', 'Payout paid, UTR ' || v_utr, true);
    update public.payouts set status = 'paid', utr = v_utr, paid_on = p_paid_on, paid_at = now() where id = p_id;
    update public.payables set status = 'paid' where id = any (v_p.payable_ids);
    perform app.post_journal(v_p.client_account_id, p_paid_on, 'payout', v_p.ref || ' UTR ' || v_utr, 'payout:' || p_id, null,
      v_lines || jsonb_build_array(jsonb_build_object('account', 'bank', 'credit', v_p.amount_paise),
        jsonb_build_object('account', 'tds_payable', 'transporter', v_p.transporter_id, 'credit', v_p.tds_paise)));
    select y.booking_id into v_booking from public.payables y where y.id = any (v_p.payable_ids) and y.booking_id is not null limit 1;
    perform app.queue_transporter_message(v_p.client_account_id, v_p.transporter_id, v_booking, 'payout_advice', 'Payout ' || v_p.ref,
      app.my_staff_id(v_p.client_account_id));
  else
    if v_p.status not in ('approved', 'paid') then
      raise exception '% is %', v_p.ref, v_p.status using errcode = '23514', hint = 'invalid_state';
    end if;
    if coalesce(char_length(btrim(p_reason)), 0) < 5 then
      raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
    end if;
    perform set_config('app.reason', btrim(p_reason), true);
    update public.payouts set status = 'failed', rejection_reason = btrim(p_reason) where id = p_id;
    update public.payables set status = 'open' where id = any (v_p.payable_ids);
    if v_p.status = 'paid' then
      perform app.post_journal(v_p.client_account_id, app.today_ist(), 'payout_failed', v_p.ref || ' came back', 'payout_failed:' || p_id, null,
        (select jsonb_agg(l || jsonb_build_object('debit', l -> 'credit', 'credit', l -> 'debit')) from jsonb_array_elements(v_lines) l)
        || jsonb_build_array(jsonb_build_object('account', 'bank', 'debit', v_p.amount_paise),
          jsonb_build_object('account', 'tds_payable', 'transporter', v_p.transporter_id, 'debit', v_p.tds_paise)));
    end if;
  end if;
  for r in select distinct y.booking_id from public.payables y where y.id = any (v_p.payable_ids) and y.booking_id is not null loop
    perform app.sync_finance_state(r.booking_id);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Deductions and declarations.
-- ---------------------------------------------------------------------------
/** Sets what is kept back from one payable; 0 removes it. It lowers the booking's cost. */
create or replace function public.ops_set_deduction(p_payable uuid, p_amount_paise bigint, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_y public.payables;
  v_change bigint;
begin
  select * into v_y from public.payables where id = p_payable for update;
  if not found or not app.has_permission(v_y.client_account_id, 'finance.edit') then
    raise exception 'Payable not found or your role cannot change it' using errcode = '42501';
  end if;
  if v_y.status <> 'open' then
    raise exception 'Only an open payable can have a deduction' using errcode = '23514', hint = 'invalid_state';
  end if;
  if p_amount_paise < 0 or p_amount_paise >= v_y.amount_paise then
    raise exception 'The deduction must be less than the amount (%)', app.fmt_rupees(v_y.amount_paise) using errcode = '23514';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  v_change := p_amount_paise - v_y.deductions_paise;
  if v_change = 0 then return; end if;
  perform set_config('app.reason', btrim(p_reason), true);
  update public.payables set deductions_paise = p_amount_paise,
    deduction_reason = case when p_amount_paise > 0 then btrim(p_reason) end where id = p_payable;
  perform app.post_journal(v_y.client_account_id, app.today_ist(), 'deduction', 'Deduction: ' || btrim(p_reason),
    'deduction:' || p_payable || ':' || (select count(*) from public.journal_entries e
      where e.client_account_id = v_y.client_account_id and e.dedupe_key like 'deduction:' || p_payable || ':%'),
    v_y.booking_id, jsonb_build_array(
      jsonb_build_object('account', 'transporter_payable', 'transporter', v_y.transporter_id, 'debit', greatest(v_change, 0), 'credit', greatest(-v_change, 0)),
      jsonb_build_object('account', 'freight_cost', 'transporter', v_y.transporter_id, 'debit', greatest(-v_change, 0), 'credit', greatest(v_change, 0))));
end;
$$;

/** This year's signed declaration that the transporter owns at most the small-fleet number of trucks. */
create or replace function public.ops_set_tds_declaration(p_transporter uuid, p_on boolean, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.transporters;
  v_max integer;
begin
  select * into t from public.transporters where id = p_transporter;
  if not found or not app.has_permission(t.client_account_id, 'finance.create') then
    raise exception 'Transporter not found or your role cannot record this' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_note)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  v_max := coalesce((app.setting_json(t.client_account_id, 'tds_rules', '{}') ->> 'small_fleet_max')::int, 0);
  if p_on and not coalesce(app.is_valid_pan(t.pan), false) then
    raise exception 'The declaration only counts with a PAN. Add the PAN first' using errcode = '23514';
  end if;
  if p_on and t.fleet_size > v_max then
    raise exception 'This transporter has % trucks; the declaration is for up to %', t.fleet_size, v_max using errcode = '23514';
  end if;
  perform set_config('app.reason', btrim(p_note), true);
  insert into public.transporter_tds_declarations (client_account_id, transporter_id, fin_year, active, note, recorded_by)
  values (t.client_account_id, p_transporter, app.fin_year(app.today_ist()), p_on, btrim(p_note), app.my_staff_id(t.client_account_id))
  on conflict (transporter_id, fin_year) do update set active = excluded.active, note = excluded.note, recorded_by = excluded.recorded_by;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. The advice message.
-- ---------------------------------------------------------------------------
insert into public.message_templates (client_account_id, key, channel, language, body, variables, status)
select a.id, 'payout_advice', 'whatsapp', l.lang, l.body, array['name', 'amount', 'bookings', 'utr', 'tds'], 'draft'
from public.client_accounts a
cross join (values
  ('en', 'Hello {{name}}, we paid Rs {{amount}} to your bank account for {{bookings}}. UTR: {{utr}}. TDS deducted: Rs {{tds}}.'),
  ('hi', 'नमस्ते {{name}}, हमने {{bookings}} के लिए Rs {{amount}} आपके बैंक खाते में भेज दिए हैं। UTR: {{utr}}। काटा गया TDS: Rs {{tds}}।'),
  ('ta', 'வணக்கம் {{name}}, {{bookings}} க்காக Rs {{amount}} உங்கள் வங்கிக் கணக்கில் செலுத்தப்பட்டது. UTR: {{utr}}. பிடிக்கப்பட்ட TDS: Rs {{tds}}.')
) as l (lang, body)
on conflict (client_account_id, key, channel, language) do nothing;
insert into public.notification_rules (client_account_id, template_key, party_type, channels, urgent)
select a.id, 'payout_advice', 'transporter', 'whatsapp', false from public.client_accounts a;

select app.patch_function('app.message_variables(public.interactions)', '    when ''payment_reminder'' then', $x$    when 'payout_advice' then
      return (select jsonb_build_object('name', t.name, 'amount', app.fmt_rupees(x.amount_paise), 'utr', x.utr,
          'tds', app.fmt_rupees(x.tds_paise), 'bookings', coalesce((select string_agg(distinct b.ref, ', ') from public.payables y
            join public.bookings b on b.id = y.booking_id where y.id = any (x.payable_ids)), x.ref))
        from public.payouts x join public.transporters t on t.id = x.transporter_id
        where x.client_account_id = p_row.client_account_id and x.ref = substring(v_text from 'Payout (\S+)'));
    when 'payment_reminder' then$x$);

revoke all on function app.payout_plan(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.ops_payables(uuid), public.ops_payout_preview(uuid, uuid[]), public.ops_payouts(uuid, text),
  public.ops_prepare_payouts(uuid, uuid[]), public.ops_decide_payout(uuid, boolean, text), public.ops_payout_file(uuid, uuid[]),
  public.ops_record_payout_result(uuid, boolean, text, date, text), public.ops_set_deduction(uuid, bigint, text),
  public.ops_set_tds_declaration(uuid, boolean, text) from public, anon;
grant execute on function public.ops_payables(uuid), public.ops_payout_preview(uuid, uuid[]), public.ops_payouts(uuid, text),
  public.ops_prepare_payouts(uuid, uuid[]), public.ops_decide_payout(uuid, boolean, text), public.ops_payout_file(uuid, uuid[]),
  public.ops_record_payout_result(uuid, boolean, text, date, text), public.ops_set_deduction(uuid, bigint, text),
  public.ops_set_tds_declaration(uuid, boolean, text) to authenticated;
