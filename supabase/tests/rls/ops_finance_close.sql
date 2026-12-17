-- Phase 9 F5 tests: margin saved at settlement, month-end checklist and lock by
-- a second person, nothing posted into a locked month, reopening, exports.
-- One transaction, rolled back.

begin;
select set_config('app.reason', 'month end test', true);

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('000001ca-0000-4000-a000-000000000001', 'close-sandbox', 'Close sandbox', true);
create temporary table mc_users (user_id uuid, staff_id uuid, role_key text) on commit drop;
insert into mc_users values
  ('000001cb-0000-4000-a000-000000000001', '000001cc-0000-4000-a000-000000000001', 'finance'),
  ('000001cb-0000-4000-a000-000000000002', '000001cc-0000-4000-a000-000000000002', 'super_admin'),
  ('000001cb-0000-4000-a000-000000000003', '000001cc-0000-4000-a000-000000000003', 'qa_auditor'),
  ('000001cb-0000-4000-a000-000000000004', '000001cc-0000-4000-a000-000000000004', 'finance');
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'mc-' || right(staff_id::text, 1) || '@fin.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from mc_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, '000001ca-0000-4000-a000-000000000001', u.user_id, 'mc-' || right(u.staff_id::text, 1) || '@fin.test', u.role_key,
  (select id from public.roles r where r.client_account_id = '000001ca-0000-4000-a000-000000000001' and r.key = u.role_key)
from mc_users u;
grant select on mc_users to authenticated;
insert into public.settings (client_account_id, key, value) values
  ('000001ca-0000-4000-a000-000000000001', 'tally_ledgers', '{"bank": "HDFC & Co", "shipper_receivable": "party", "transporter_payable": "party", "freight_income": "Freight Income", "freight_cost": "Lorry Hire", "gst_output": "GST Output"}')
on conflict (client_account_id, key) do update set value = excluded.value;
insert into public.transporters (id, client_account_id, name, pan) values
  ('000001cd-0000-4000-a000-000000000001', '000001ca-0000-4000-a000-000000000001', 'Kumar Roadways', 'ABCPK1234L');
insert into public.shippers (id, client_account_id, name) values
  ('000001ce-0000-4000-a000-000000000001', '000001ca-0000-4000-a000-000000000001', 'Mills & Sons <Chennai>');

create function pg_temp.mc_as(p_staff text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from mc_users where staff_id = ('000001cc-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.mc_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;

do $$
declare
  a constant uuid := '000001ca-0000-4000-a000-000000000001';
  s constant uuid := '000001ce-0000-4000-a000-000000000001';
  t constant uuid := '000001cd-0000-4000-a000-000000000001';
  today constant date := app.today_ist();
  last constant date := (date_trunc('month', today) - interval '1 month')::date;
  b uuid; i uuid; p uuid; v jsonb; x text;
begin
  -- A booking that earned 20,000 and cost 15,000 last month, invoiced, paid and settled.
  perform set_config('app.booking_transition', 'on', true);
  insert into public.bookings (client_account_id, shipper_id, transporter_id, truck_type_slug, pickup_window_start, shipper_fare_paise, transporter_cost_paise, status)
  values (a, s, t, 'lcv-14ft', now(), 2000000, 1500000, 'pod_verified') returning id into b;
  perform set_config('app.booking_transition', 'off', true);
  update public.payables set status = 'paid' where booking_id = b;
  perform app.post_journal(a, last + 4, 'invoice', 'Invoice TB/1', 'mc:1', b, jsonb_build_array(
    jsonb_build_object('account', 'shipper_receivable', 'shipper', s, 'debit', 2100000),
    jsonb_build_object('account', 'freight_income', 'credit', 2000000), jsonb_build_object('account', 'gst_output', 'credit', 100000)));
  if not exists (select 1 from public.journal_entries e where e.booking_id = b and e.kind = 'cost') then
    perform app.post_journal(a, last + 3, 'cost', 'Transport cost', 'mc:2', b, jsonb_build_array(
      jsonb_build_object('account', 'freight_cost', 'transporter', t, 'debit', 1500000),
      jsonb_build_object('account', 'transporter_payable', 'transporter', t, 'credit', 1500000)));
  end if;
  if not exists (select 1 from public.payables y where y.booking_id = b) then
    insert into public.payables (client_account_id, transporter_id, booking_id, kind, amount_paise, status) values (a, t, b, 'balance', 1500000, 'paid');
  end if;
  insert into public.invoices (client_account_id, booking_id, shipper_id, invoice_number, invoice_date, subtotal_paise, cgst_paise, sgst_paise, status)
  values (a, b, s, 'TB/1', last + 4, 2000000, 50000, 50000, 'draft') returning id into i;
  insert into public.invoice_lines (client_account_id, invoice_id, description, sac_code, rate_paise, amount_paise, tax_rate_pct)
  values (a, i, 'Freight', '996511', 2000000, 2000000, 5);
  update public.invoices set status = 'issued' where id = i;
  insert into public.receivables (client_account_id, shipper_id, invoice_id, amount_paise, received_paise, due_on, status)
  values (a, s, i, 2100000, 2100000, today, 'paid');

  -- 1. Settling saves the margin.
  assert app.sync_finance_state(b) = 'settled', 'settled';
  assert (select c.amount_paise = 500000 and (c.plan ->> 'income_paise')::bigint = 2000000 from public.commissions c where c.booking_id = b), 'the margin is saved';

  -- 2. The checklist and who may lock.
  perform pg_temp.mc_as('1');
  v := public.ops_margins(a, last, today);
  assert (v -> 0 ->> 'margin_paise')::bigint = 500000 and v -> 0 ->> 'transporter' = 'Kumar Roadways', 'the margin list, got ' || v::text;
  v := public.ops_month_end(a, last);
  assert jsonb_array_length(v -> 'checks') = 5 and (v ->> 'over')::boolean and v ->> 'period' is null, 'the checklist, got ' || v::text;
  assert (v -> 'totals' ->> 'income_paise')::bigint = 2000000 and (v -> 'totals' ->> 'gst_paise')::bigint = 100000, 'the totals';
  assert pg_temp.mc_err(format('select public.ops_request_month_lock(%L, %L, %L)', a, today, 'All checked')) like '%once it is over%', 'not this month';
  execute 'reset role';
  insert into public.write_offs (client_account_id, invoice_id, amount_paise, reason, requested_by, created_at)
  values (a, i, 100, 'A waiting write-off', '000001cc-0000-4000-a000-000000000001', last + 10) returning id into p;
  update public.write_offs set created_at = last + 10 where id = p;
  perform pg_temp.mc_as('1');
  assert pg_temp.mc_err(format('select public.ops_request_month_lock(%L, %L, %L)', a, last, 'All checked')) like '%waiting for approval: 1%', 'a waiting write-off stops it';
  execute 'reset role';
  update public.write_offs set status = 'rejected' where id = p;
  perform pg_temp.mc_as('3');
  assert pg_temp.mc_err(format('select public.ops_request_month_lock(%L, %L, %L)', a, last, 'All checked')) like '%cannot close%', 'not an auditor';
  perform pg_temp.mc_as('1');
  perform public.ops_request_month_lock(a, last, 'All checked');
  p := (public.ops_month_end(a, last) -> 'period' ->> 'id')::uuid;
  assert pg_temp.mc_err(format('select public.ops_decide_month_lock(%L, true, %L)', p, 'Looks right')) like '%Someone else%', 'not your own request';
  perform pg_temp.mc_as('4');
  perform public.ops_decide_month_lock(p, true, 'Looks right');

  -- 3. Nothing goes into a locked month; only a super admin opens it again.
  assert pg_temp.mc_err(format('select public.ops_record_payment(%L)', jsonb_build_object('client_account_id', a, 'shipper_id', s, 'received_on', last + 5,
    'mode', 'neft', 'reference', 'LATE00001', 'amount_paise', 1000))) like '%is locked%', 'no payment into a locked month';
  assert pg_temp.mc_err(format('select public.ops_reopen_month(%L, %L)', p, 'Missed a payment')) like '%super admin%', 'finance cannot reopen';
  perform pg_temp.mc_as('2');
  perform public.ops_reopen_month(p, 'Missed a payment');
  assert public.ops_month_end(a, last) -> 'period' ->> 'status' = 'open', 'open again';

  -- 4. Exports: escaped, balanced, logged, and not for auditors.
  perform pg_temp.mc_as('1');
  v := public.ops_tally_export(a, last, (last + interval '1 month' - interval '1 day')::date);
  x := v ->> 'xml';
  assert x like '%<LEDGERNAME>Mills &amp; Sons &lt;Chennai&gt;</LEDGERNAME><ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE><AMOUNT>-21000.00</AMOUNT>%'
    and x like '%VCHTYPE="Sales"%' and x like '%<LEDGERNAME>Freight Income</LEDGERNAME><ISDEEMEDPOSITIVE>No</ISDEEMEDPOSITIVE><AMOUNT>20000.00</AMOUNT>%', 'the vouchers, got ' || x;
  assert xml_is_well_formed_document(regexp_replace(x, '^<\?xml[^>]*\?>', '')), 'well formed';
  assert (select sum(m::text::numeric) from unnest(xpath('//AMOUNT/text()', regexp_replace(x, '^<\?xml[^>]*\?>', '')::xml)) m) = 0, 'debits equal credits';
  v := public.ops_gst_register(a, last, today);
  assert jsonb_array_length(v) = 1 and v -> 0 ->> 'sac' = '996511' and (v -> 0 ->> 'cgst_paise')::bigint = 50000, 'the GST register, got ' || v::text;
  assert public.ops_tds_register(a, last, today) = '[]'::jsonb, 'no payouts yet';
  assert (public.ops_finance_overview(a) ->> 'payouts_to_approve')::int = 0, 'the overview';
  perform pg_temp.mc_as('3');
  assert pg_temp.mc_err(format('select public.ops_tds_register(%L, %L, %L)', a, last, today)) like '%cannot export%', 'auditors do not export';
  execute 'reset role';
  assert (select count(*) from audit.log l where l.client_account_id = a and l.action = 'EXPORT') = 3, 'three exports logged';
  set constraints all immediate;
end $$;

rollback;
select 'ops_finance_close passed' as result;
