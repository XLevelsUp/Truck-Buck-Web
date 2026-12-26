-- Phase 9 F5: margin, month end and exports.
--
--   1. Margin per booking, saved in commissions when the booking settles.
--   2. Month end: a checklist, then a lock by a second person. Nothing can be
--      posted into a locked month. Only a super admin can reopen one.
--   3. Tally vouchers (XML), the GST sales register and the TDS register. Each
--      is written to the audit log by the function that makes it.
--   4. The numbers for the Overview tab.
--
-- Rollback: supabase/rollbacks/20261216090400_ops_finance_close.down.sql

select set_config('app.reason', 'Phase 9 month end (migration)', true);

insert into public.settings (client_account_id, key, value, description)
select a.id, 'tally_ledgers', '{"bank": "Bank Account", "shipper_receivable": "party", "tds_receivable": "TDS Receivable", "transporter_payable": "party", "tds_payable": "TDS Payable", "gst_output": "GST Output", "freight_income": "Freight Income", "other_income": "Other Income", "freight_cost": "Lorry Hire Charges", "round_off": "Round Off", "bad_debts": "Bad Debts"}'::jsonb,
  'Ledger names in Tally for each account. "party" uses the shipper''s or transporter''s own name.'
from public.client_accounts a
on conflict (client_account_id, key) do nothing;

-- ---------------------------------------------------------------------------
-- 1. Margin.
-- ---------------------------------------------------------------------------
/** Income less transport cost and bad debts, from the journal. */
create or replace function app.booking_margin(p_booking uuid)
returns table (income_paise bigint, cost_paise bigint, margin_paise bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select x.income, x.cost, x.income - x.cost from (
    select coalesce(sum(l.credit_paise - l.debit_paise) filter (where l.account in ('freight_income', 'other_income')), 0)::bigint as income,
      coalesce(sum(l.debit_paise - l.credit_paise) filter (where l.account in ('freight_cost', 'bad_debts')), 0)::bigint as cost
    from public.journal_lines l where l.booking_id = p_booking) x
$$;

select app.patch_function('app.sync_finance_state(uuid)', $x$    perform set_config('app.finance_move', 'off', true);$x$,
  $x$    if v_to = 'settled' then
      insert into public.commissions (client_account_id, booking_id, transporter_id, plan, amount_paise)
      select v_b.client_account_id, p_booking, v_b.transporter_id,
        jsonb_build_object('income_paise', m.income_paise, 'cost_paise', m.cost_paise), m.margin_paise
      from app.booking_margin(p_booking) m
      on conflict (booking_id) do update set plan = excluded.plan, amount_paise = excluded.amount_paise, transporter_id = excluded.transporter_id;
    end if;
    perform set_config('app.finance_move', 'off', true);$x$);

insert into public.commissions (client_account_id, booking_id, transporter_id, plan, amount_paise)
select b.client_account_id, b.id, b.transporter_id, jsonb_build_object('income_paise', m.income_paise, 'cost_paise', m.cost_paise), m.margin_paise
from public.bookings b cross join lateral app.booking_margin(b.id) m where b.status = 'settled'
on conflict (booking_id) do nothing;

/** Bookings whose first posting (the verified POD, normally) falls between the dates. */
create or replace function public.ops_margins(p_account uuid, p_from date, p_to date)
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
  return coalesce((select jsonb_agg(to_jsonb(q) order by q.posted_on, q.ref) from (
    select b.id as booking_id, b.ref, b.status, x.posted_on, s.name as shipper, t.name as transporter,
      coalesce(r.from_city, '?') || ' to ' || coalesce(r.to_city, '?') as lane, m.income_paise, m.cost_paise, m.margin_paise
    from (select l.booking_id, min(e.entry_date) as posted_on
      from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
      where l.client_account_id = p_account and l.booking_id is not null
        and l.account in ('freight_income', 'other_income', 'freight_cost') group by 1) x
    join public.bookings b on b.id = x.booking_id
    join public.shippers s on s.id = b.shipper_id
    left join public.transporters t on t.id = b.transporter_id
    left join lateral app.booking_route(b.id) r on true
    cross join lateral app.booking_margin(b.id) m
    where x.posted_on between p_from and p_to
    order by x.posted_on, b.ref limit 5000) q), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Month end.
-- ---------------------------------------------------------------------------
/** The checklist. Only "blocking" items stop the lock; the rest are for a person to judge. */
create or replace function app.month_checks(p_account uuid, p_month date)
returns table (key text, label text, count bigint, amount_paise bigint, blocking boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with d as (select (p_month + interval '1 month')::date as until)
  select 'uninvoiced', 'Delivered, POD verified, not invoiced', count(*), coalesce(sum(b.shipper_fare_paise), 0)::bigint, false
  from public.bookings b where b.client_account_id = p_account and b.status = 'pod_verified'
    and exists (select 1 from public.journal_entries e, d where e.booking_id = b.id and e.kind = 'cost' and e.entry_date < d.until)
  union all
  select 'on_account', 'Payments not fully set against invoices', count(*), coalesce(sum(p.unallocated_paise), 0)::bigint, false
  from public.payments p, d where p.client_account_id = p_account and p.status = 'received' and p.unallocated_paise > 0 and p.received_on < d.until
  union all
  select 'no_utr', 'Approved payouts without a UTR', count(*), coalesce(sum(p.amount_paise), 0)::bigint, false
  from public.payouts p, d where p.client_account_id = p_account and p.status = 'approved'
    and (p.approved_at at time zone 'Asia/Kolkata')::date < d.until
  union all
  select 'waiting', 'Credit notes and write-offs waiting for approval', count(*), coalesce(sum(w.amount), 0)::bigint, true
  from (select i.total_paise as amount, i.created_at from public.invoices i where i.client_account_id = p_account and i.kind = 'credit_note' and i.status = 'draft'
    union all select w.amount_paise, w.created_at from public.write_offs w where w.client_account_id = p_account and w.status = 'requested') w, d
  where (w.created_at at time zone 'Asia/Kolkata')::date < d.until
  union all
  select 'unbalanced', 'Journal debits less credits', case when coalesce(sum(l.debit_paise - l.credit_paise), 0) = 0 then 0 else 1 end,
    coalesce(sum(l.debit_paise - l.credit_paise), 0)::bigint, true
  from public.journal_lines l join public.journal_entries e on e.id = l.entry_id, d
  where e.client_account_id = p_account and e.entry_date >= p_month and e.entry_date < d.until
$$;

create or replace function public.ops_month_end(p_account uuid, p_month date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_until date := (date_trunc('month', p_month) + interval '1 month')::date;
begin
  if not app.has_permission(p_account, 'finance.view') then
    raise exception 'Your role cannot see finance' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'month', v_month,
    'over', v_until <= app.today_ist(),
    'period', (select jsonb_build_object('id', p.id, 'status', p.status, 'note', p.note, 'requested_by', p.requested_by,
        'requested_by_name', r.full_name, 'locked_by_name', k.full_name, 'locked_at', p.locked_at)
      from public.finance_periods p left join public.staff r on r.id = p.requested_by left join public.staff k on k.id = p.locked_by
      where p.client_account_id = p_account and p.month = v_month),
    'checks', (select jsonb_agg(to_jsonb(c)) from app.month_checks(p_account, v_month) c),
    'totals', (select jsonb_build_object(
        'income_paise', coalesce(sum(l.credit_paise - l.debit_paise) filter (where l.account in ('freight_income', 'other_income')), 0),
        'cost_paise', coalesce(sum(l.debit_paise - l.credit_paise) filter (where l.account in ('freight_cost', 'bad_debts')), 0),
        'gst_paise', coalesce(sum(l.credit_paise - l.debit_paise) filter (where l.account = 'gst_output'), 0),
        'tds_paise', coalesce(sum(l.credit_paise - l.debit_paise) filter (where l.account = 'tds_payable'), 0),
        'received_paise', coalesce(sum(l.debit_paise - l.credit_paise) filter (where l.account = 'bank' and e.kind in ('receipt', 'receipt_reversed')), 0),
        'paid_paise', coalesce(sum(l.credit_paise - l.debit_paise) filter (where l.account = 'bank' and e.kind in ('payout', 'payout_failed')), 0))
      from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
      where e.client_account_id = p_account and e.entry_date >= v_month and e.entry_date < v_until));
end;
$$;

create or replace function public.ops_request_month_lock(p_account uuid, p_month date, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_stop text;
begin
  if not app.has_permission(p_account, 'finance.edit') then
    raise exception 'Your role cannot close a month' using errcode = '42501';
  end if;
  if (v_month + interval '1 month')::date > app.today_ist() then
    raise exception 'A month can be locked once it is over' using errcode = '23514', hint = 'invalid_state';
  end if;
  select string_agg(c.label || ': ' || c.count, '; ') into v_stop from app.month_checks(p_account, v_month) c where c.blocking and c.count > 0;
  if v_stop is not null then
    raise exception '%', v_stop using errcode = '23514', hint = 'blocked';
  end if;
  if coalesce(char_length(btrim(p_note)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', btrim(p_note), true);
  insert into public.finance_periods (client_account_id, month, status, requested_by, note)
  values (p_account, v_month, 'lock_requested', app.my_staff_id(p_account), btrim(p_note))
  on conflict (client_account_id, month) do update set status = 'lock_requested', requested_by = excluded.requested_by, note = excluded.note
    where finance_periods.status = 'open';
  if not found then
    raise exception '% is already locked or waiting for approval', to_char(v_month, 'FMMonth YYYY') using errcode = '23514', hint = 'invalid_state';
  end if;
end;
$$;

create or replace function public.ops_decide_month_lock(p_id uuid, p_approve boolean, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.finance_periods;
  v_me uuid;
  v_stop text;
begin
  select * into v_p from public.finance_periods where id = p_id for update;
  if not found or not app.has_permission(v_p.client_account_id, 'finance.approve') then
    raise exception 'Month not found or you cannot approve it' using errcode = '42501';
  end if;
  v_me := app.my_staff_id(v_p.client_account_id);
  if v_p.status <> 'lock_requested' then
    raise exception 'This month is %', replace(v_p.status, '_', ' ') using errcode = '23514', hint = 'invalid_state';
  end if;
  if p_approve and v_p.requested_by = v_me then
    raise exception 'Someone else must approve what you asked for' using errcode = '23514', hint = 'maker_checker';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  select string_agg(c.label || ': ' || c.count, '; ') into v_stop from app.month_checks(v_p.client_account_id, v_p.month) c where c.blocking and c.count > 0;
  if p_approve and v_stop is not null then
    raise exception '%', v_stop using errcode = '23514', hint = 'blocked';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  update public.finance_periods set status = case when p_approve then 'locked' else 'open' end,
    locked_by = case when p_approve then v_me end, locked_at = case when p_approve then now() end, note = btrim(p_reason)
  where id = p_id;
end;
$$;

create or replace function public.ops_reopen_month(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.finance_periods;
begin
  select * into v_p from public.finance_periods where id = p_id for update;
  if not found or not app.has_permission(v_p.client_account_id, 'finance.approve') or not exists (
      select 1 from public.staff s join public.roles r on r.id = s.role_id
      where s.id = app.my_staff_id(v_p.client_account_id) and r.key = 'super_admin') then
    raise exception 'Only a super admin can reopen a month' using errcode = '42501';
  end if;
  if v_p.status <> 'locked' then
    raise exception 'This month is not locked' using errcode = '23514', hint = 'invalid_state';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  update public.finance_periods set status = 'open', locked_by = null, locked_at = null, requested_by = null, note = btrim(p_reason) where id = p_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Exports.
-- ---------------------------------------------------------------------------
create or replace function app.log_finance_export(p_account uuid, p_what text, p_from date, p_to date, p_rows bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.has_permission(p_account, 'finance.export') then
    raise exception 'Your role cannot export finance' using errcode = '42501';
  end if;
  perform audit.record(p_account, p_what, null, 'EXPORT', null, null,
    jsonb_build_object('module', 'finance', 'from', p_from, 'to', p_to, 'rows', p_rows), null);
end;
$$;

/** Issued invoices and credit notes by date, as GSTR-1 needs them. */
create or replace function public.ops_gst_register(p_account uuid, p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(q) order by q.invoice_date, q.number), '[]'::jsonb) into v from (
    select i.kind, i.invoice_number as number, i.invoice_date, o.invoice_number as original_number, o.invoice_date as original_date,
      coalesce(i.buyer ->> 'name', s.name) as buyer, i.buyer ->> 'gstin' as gstin, i.place_code, i.place_of_supply, i.tax_mode,
      (select string_agg(distinct l.sac_code, ' ') from public.invoice_lines l where l.invoice_id = i.id) as sac,
      (select max(l.tax_rate_pct) from public.invoice_lines l where l.invoice_id = i.id) as rate_pct,
      i.subtotal_paise, i.cgst_paise, i.sgst_paise, i.igst_paise, i.round_off_paise, i.total_paise
    from public.invoices i join public.shippers s on s.id = i.shipper_id left join public.invoices o on o.id = i.original_id
    where i.client_account_id = p_account and i.status in ('issued', 'credit_noted') and i.invoice_number is not null
      and i.invoice_date between p_from and p_to) q;
  perform app.log_finance_export(p_account, 'gst_register', p_from, p_to, jsonb_array_length(v));
  return v;
end;
$$;

/** TDS deducted on paid payouts. The return needs each full PAN, so this counts as an export. */
create or replace function public.ops_tds_register(p_account uuid, p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(q) order by q.paid_on, q.ref), '[]'::jsonb) into v from (
    select p.ref, p.paid_on, p.utr, t.name as transporter, t.pan, p.gross_paise, p.tds_base_paise, p.tds_rate_pct, p.tds_paise, p.tds_note
    from public.payouts p join public.transporters t on t.id = p.transporter_id
    where p.client_account_id = p_account and p.status = 'paid' and p.paid_on between p_from and p_to) q;
  perform app.log_finance_export(p_account, 'tds_register', p_from, p_to, jsonb_array_length(v));
  return v;
end;
$$;

/**
 * Journal entries as Tally vouchers. A debit is a negative amount with ISDEEMEDPOSITIVE Yes.
 * REMOTEID is the entry's own id, so importing a month twice updates it instead of doubling it.
 */
create or replace function public.ops_tally_export(p_account uuid, p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_names jsonb := app.setting_json(p_account, 'tally_ledgers', '{}');
  v_xml text;
  v_count bigint;
  v_ledgers jsonb;
begin
  with l as (
    select e.id, e.ref, e.entry_date, e.kind, e.memo,
      case when coalesce(nullif(v_names ->> x.account, ''), x.account) = 'party'
        then coalesce(s.name, t.name, x.account) else coalesce(nullif(v_names ->> x.account, ''), x.account) end as ledger,
      sum(x.debit_paise - x.credit_paise) as debit
    from public.journal_entries e join public.journal_lines x on x.entry_id = e.id
    left join public.shippers s on s.id = x.shipper_id left join public.transporters t on t.id = x.transporter_id
    where e.client_account_id = p_account and e.entry_date between p_from and p_to
    group by 1, 2, 3, 4, 5, 6 having sum(x.debit_paise - x.credit_paise) <> 0
  ), v as (
    select l.entry_date, l.ref, xmlelement(name "TALLYMESSAGE", xmlelement(name "VOUCHER",
      xmlattributes(l.id as "REMOTEID", y.type as "VCHTYPE", 'Create' as "ACTION"),
      xmlelement(name "DATE", to_char(l.entry_date, 'YYYYMMDD')), xmlelement(name "VOUCHERTYPENAME", y.type),
      xmlelement(name "VOUCHERNUMBER", l.ref), xmlelement(name "NARRATION", l.memo),
      xmlagg(xmlelement(name "ALLLEDGERENTRIES.LIST", xmlelement(name "LEDGERNAME", l.ledger),
        xmlelement(name "ISDEEMEDPOSITIVE", case when l.debit > 0 then 'Yes' else 'No' end),
        xmlelement(name "AMOUNT", to_char(-l.debit / 100.0, 'FM999999999990.00'))) order by l.debit desc, l.ledger))) as x
    from l cross join lateral (select case l.kind when 'invoice' then 'Sales' when 'credit_note' then 'Credit Note'
      when 'receipt' then 'Receipt' when 'payout' then 'Payment' else 'Journal' end as type) y
    group by l.id, l.ref, l.entry_date, l.memo, y.type
  )
  select '<?xml version="1.0" encoding="UTF-8"?>' || xmlserialize(content xmlelement(name "ENVELOPE",
      xmlelement(name "HEADER", xmlelement(name "TALLYREQUEST", 'Import Data')),
      xmlelement(name "BODY", xmlelement(name "IMPORTDATA", xmlelement(name "REQUESTDESC", xmlelement(name "REPORTNAME", 'Vouchers')),
        xmlelement(name "REQUESTDATA", xmlagg(v.x order by v.entry_date, v.ref))))) as text), count(*),
    (select coalesce(jsonb_agg(distinct l.ledger), '[]'::jsonb) from l)
  into v_xml, v_count, v_ledgers from v;
  perform app.log_finance_export(p_account, 'tally_vouchers', p_from, p_to, v_count);
  return jsonb_build_object('xml', v_xml, 'count', v_count, 'ledgers', v_ledgers);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Overview.
-- ---------------------------------------------------------------------------
create or replace function public.ops_finance_overview(p_account uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_month date := date_trunc('month', app.today_ist())::date;
begin
  if not app.has_permission(p_account, 'finance.view') then
    raise exception 'Your role cannot see finance' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'to_invoice', jsonb_array_length(public.ops_invoice_queue(p_account)),
    'to_invoice_late', (select count(*) from jsonb_array_elements(public.ops_invoice_queue(p_account)) q where (q ->> 'due_at')::timestamptz < now()),
    'owed_paise', (select coalesce(sum((a ->> 'total_paise')::bigint), 0) from jsonb_array_elements(public.ops_receivables(p_account) -> 'ageing') a),
    'overdue_paise', (select coalesce(sum(r.amount_paise - r.credited_paise - r.received_paise - r.tds_paise), 0) from public.receivables r
      join public.invoices i on i.id = r.invoice_id where r.client_account_id = p_account and i.status = 'issued'
        and r.status in ('open', 'part_paid') and r.due_on < app.today_ist()),
    'payable_paise', (select coalesce(sum(p.amount_paise - p.deductions_paise), 0) from public.payables p where p.client_account_id = p_account and p.status = 'open'),
    'payouts_to_approve', (select count(*) from public.payouts p where p.client_account_id = p_account and p.status = 'requested'),
    'payouts_to_pay', (select count(*) from public.payouts p where p.client_account_id = p_account and p.status = 'approved'),
    'credit_notes_waiting', (select count(*) from public.invoices i where i.client_account_id = p_account and i.kind = 'credit_note' and i.status = 'draft'),
    'write_offs_waiting', (select count(*) from public.write_offs w where w.client_account_id = p_account and w.status = 'requested'),
    'month', public.ops_month_end(p_account, v_month) -> 'totals',
    'last_month', (select jsonb_build_object('month', (v_month - interval '1 month')::date, 'status', coalesce((select p.status from public.finance_periods p
      where p.client_account_id = p_account and p.month = (v_month - interval '1 month')::date), 'open'))));
end;
$$;

revoke all on function app.booking_margin(uuid), app.month_checks(uuid, date), app.log_finance_export(uuid, text, date, date, bigint) from public, anon, authenticated;
revoke all on function public.ops_margins(uuid, date, date), public.ops_month_end(uuid, date), public.ops_request_month_lock(uuid, date, text),
  public.ops_decide_month_lock(uuid, boolean, text), public.ops_reopen_month(uuid, text), public.ops_gst_register(uuid, date, date),
  public.ops_tds_register(uuid, date, date), public.ops_tally_export(uuid, date, date), public.ops_finance_overview(uuid) from public, anon;
grant execute on function public.ops_margins(uuid, date, date), public.ops_month_end(uuid, date), public.ops_request_month_lock(uuid, date, text),
  public.ops_decide_month_lock(uuid, boolean, text), public.ops_reopen_month(uuid, text), public.ops_gst_register(uuid, date, date),
  public.ops_tds_register(uuid, date, date), public.ops_tally_export(uuid, date, date), public.ops_finance_overview(uuid) to authenticated;
