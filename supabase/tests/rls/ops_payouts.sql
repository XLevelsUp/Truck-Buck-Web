-- Phase 9 F4 tests: TDS limits, PAN type, declaration, bank checks, approval
-- by a second person, the bank file, UTRs, failures and deductions.
-- One transaction, rolled back.

begin;
select set_config('app.reason', 'payouts test', true);

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('000001ba-0000-4000-a000-000000000001', 'pay-sandbox', 'Payout sandbox', true);
create temporary table po_users (user_id uuid, staff_id uuid, role_key text) on commit drop;
insert into po_users values
  ('000001bb-0000-4000-a000-000000000001', '000001bc-0000-4000-a000-000000000001', 'finance'),
  ('000001bb-0000-4000-a000-000000000002', '000001bc-0000-4000-a000-000000000002', 'super_admin'),
  ('000001bb-0000-4000-a000-000000000003', '000001bc-0000-4000-a000-000000000003', 'ops_manager');
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'po-' || right(staff_id::text, 1) || '@fin.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from po_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, '000001ba-0000-4000-a000-000000000001', u.user_id, 'po-' || right(u.staff_id::text, 1) || '@fin.test', u.role_key,
  (select id from public.roles r where r.client_account_id = '000001ba-0000-4000-a000-000000000001' and r.key = u.role_key)
from po_users u;
grant select on po_users to authenticated;
insert into public.settings (client_account_id, key, value) values
  ('000001ba-0000-4000-a000-000000000001', 'tds_rules', '{"individual_pct": 1, "other_pct": 2, "no_pan_pct": 20, "single_limit_paise": 3000000, "yearly_limit_paise": 10000000, "small_fleet_max": 10}'),
  ('000001ba-0000-4000-a000-000000000001', 'payout_file_columns', '[["Name", "holder_name"], ["Account", "account_number"], ["IFSC", "ifsc"], ["Amount", "amount"], ["Ref", "ref"]]')
on conflict (client_account_id, key) do update set value = excluded.value;
insert into public.transporters (id, client_account_id, name, pan, fleet_size) values
  ('000001bd-0000-4000-a000-000000000001', '000001ba-0000-4000-a000-000000000001', 'Owner Driver', 'ABCPK1234L', 3),
  ('000001bd-0000-4000-a000-000000000002', '000001ba-0000-4000-a000-000000000001', 'No Pan Lines', null, 3),
  ('000001bd-0000-4000-a000-000000000003', '000001ba-0000-4000-a000-000000000001', 'No Bank Lines', 'ABCCK1234L', 30);
insert into public.shippers (id, client_account_id, name) values
  ('000001be-0000-4000-a000-000000000001', '000001ba-0000-4000-a000-000000000001', 'Any Shipper');
insert into public.transporter_bank_accounts (client_account_id, transporter_id, holder_name, account_number, ifsc, status, decided_at) values
  ('000001ba-0000-4000-a000-000000000001', '000001bd-0000-4000-a000-000000000001', '=Owner, Driver', '001234567890', 'HDFC0001234', 'active', now() - interval '3 days'),
  ('000001ba-0000-4000-a000-000000000001', '000001bd-0000-4000-a000-000000000002', 'No Pan Lines', '998877665544', 'SBIN0001234', 'active', now() - interval '2 hours');

create function pg_temp.po_as(p_staff text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from po_users where staff_id = ('000001bc-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.po_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
/** A payable on its own booking with the given agreed cost. */
create function pg_temp.po_payable(p_transporter text, p_cost bigint, p_amount bigint) returns uuid language plpgsql as $$
declare
  a constant uuid := '000001ba-0000-4000-a000-000000000001';
  b uuid; y uuid;
begin
  perform set_config('app.booking_transition', 'on', true);
  insert into public.bookings (client_account_id, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise, transporter_cost_paise, status)
  values (a, '000001be-0000-4000-a000-000000000001', 'lcv-14ft', now(), p_cost + 500000, p_cost, 'pod_verified') returning id into b;
  perform set_config('app.booking_transition', 'off', true);
  insert into public.payables (client_account_id, transporter_id, booking_id, kind, amount_paise, due_on)
  values (a, ('000001bd-0000-4000-a000-00000000000' || p_transporter)::uuid, b, 'balance', p_amount, app.today_ist()) returning id into y;
  return y;
end $$;

do $$
declare
  a constant uuid := '000001ba-0000-4000-a000-000000000001';
  t1 constant uuid := '000001bd-0000-4000-a000-000000000001';
  today constant date := app.today_ist();
  y1 uuid := pg_temp.po_payable('1', 2000000, 1400000);
  y2 uuid := pg_temp.po_payable('1', 4000000, 2800000);
  y3 uuid := pg_temp.po_payable('1', 2500000, 6000000);
  y4 uuid := pg_temp.po_payable('2', 4000000, 2800000);
  y5 uuid := pg_temp.po_payable('3', 2000000, 1000000);
  v jsonb; p1 uuid; p2 uuid; csv text;
begin
  -- 1. TDS: nothing on a small load, 1 percent on one over 30,000.
  perform pg_temp.po_as('1');
  v := public.ops_payout_preview(a, array[y1]) -> 0;
  assert (v ->> 'tds_paise')::bigint = 0 and v ->> 'tds_note' like '%below the limits%', 'small load, got ' || v::text;
  v := public.ops_payout_preview(a, array[y1, y2]) -> 0;
  assert (v ->> 'tds_base_paise')::bigint = 2800000 and (v ->> 'tds_paise')::bigint = 28000 and (v ->> 'net_paise')::bigint = 4172000, 'only the big load, got ' || v::text;
  -- Over 1,00,000 in the year: everything is liable.
  v := public.ops_payout_preview(a, array[y1, y2, y3]) -> 0;
  assert (v ->> 'tds_base_paise')::bigint = 10200000 and (v ->> 'tds_paise')::bigint = 102000, 'over the yearly limit, got ' || v::text;
  v := public.ops_payout_preview(a, array[y4]) -> 0;
  assert (v ->> 'tds_paise')::bigint = 560000 and v ->> 'tds_note' like '%No PAN%', 'no PAN, 20 percent, got ' || v::text;
  assert jsonb_array_length(public.ops_payables(a)) = 3, 'one row per transporter';

  -- 2. Bank checks.
  assert pg_temp.po_err(format('select public.ops_prepare_payouts(%L, %L)', a, array[y5])) like '%No approved bank account%', 'no bank account';
  assert pg_temp.po_err(format('select public.ops_prepare_payouts(%L, %L)', a, array[y4])) like '%Bank account changed%', 'changed two hours ago';

  -- 3. Prepare, and approve by someone else.
  v := public.ops_prepare_payouts(a, array[y1, y2]);
  assert (v ->> 'count')::int = 1, 'one payout per transporter';
  assert pg_temp.po_err(format('select public.ops_prepare_payouts(%L, %L)', a, array[y1])) like '%already in a payout%', 'not twice';
  p1 := (public.ops_payouts(a) -> 0 ->> 'id')::uuid;
  assert pg_temp.po_err(format('select public.ops_decide_payout(%L, true, %L)', p1, 'Looks fine')) like '%Someone else%', 'not your own';
  assert pg_temp.po_err(format('select public.ops_payout_file(%L, %L)', a, array[p1])) like '%Only approved%', 'not in the file before approval';
  perform pg_temp.po_as('3');
  assert pg_temp.po_err(format('select public.ops_decide_payout(%L, true, %L)', p1, 'Looks fine')) like '%cannot approve%', 'not ops managers';
  assert pg_temp.po_err(format('select public.ops_payout_file(%L, %L)', a, array[p1])) like '%Only a finance approver%', 'nor the bank file';
  assert pg_temp.po_err('select account_number from public.transporter_bank_accounts') like '%permission denied%', 'full numbers stay hidden';
  perform pg_temp.po_as('2');
  perform public.ops_decide_payout(p1, true, 'Checked the loads');

  -- 4. The bank file: full number, escaped name, logged; refused once the account changes.
  csv := public.ops_payout_file(a, array[p1]) ->> 'csv';
  assert csv like '"Name","Account","IFSC","Amount","Ref"' || E'\r\n' || '"''=Owner, Driver","001234567890","HDFC0001234","41720.00","%', 'the file, got ' || csv;
  execute 'reset role';
  assert exists (select 1 from audit.log l where l.client_account_id = a and l.action = 'EXPORT' and l.reason like '%full account numbers%' and l.after::text not like '%001234567890%'), 'logged, without the number';
  update public.transporter_bank_accounts set status = 'replaced' where transporter_id = t1;
  perform pg_temp.po_as('2');
  assert pg_temp.po_err(format('select public.ops_payout_file(%L, %L)', a, array[p1])) like '%changed after approval%', 'the account changed';
  execute 'reset role';
  update public.transporter_bank_accounts set status = 'active' where transporter_id = t1;

  -- 5. The UTR books it.
  perform pg_temp.po_as('1');
  assert pg_temp.po_err(format('select public.ops_record_payout_result(%L, true, %L, %L, null)', p1, '12', today)) like '%Enter the UTR%', 'a UTR is needed';
  assert pg_temp.po_err(format('select public.ops_record_payout_result(%L, true, %L, %L, null)', p1, 'HDFCR520001', today + 1)) like '%between the approval and today%', 'no future date';
  perform public.ops_record_payout_result(p1, true, 'hdfcr 520001', today, null);
  execute 'reset role';
  assert (select utr from public.payouts where id = p1) = 'HDFCR520001' and (select count(*) from public.payables where status = 'paid' and id in (y1, y2)) = 2, 'paid';
  assert (select sum(l.debit_paise) filter (where l.account = 'transporter_payable') = 4200000 and sum(l.credit_paise) filter (where l.account = 'bank') = 4172000
      and sum(l.credit_paise) filter (where l.account = 'tds_payable') = 28000 from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
    where e.client_account_id = a and e.kind = 'payout'), 'the journal';
  assert (select app.message_variables(m) ->> 'utr' from public.interactions m where m.client_account_id = a and m.summary like 'Payout %') = 'HDFCR520001', 'the advice';
  set constraints all immediate;
  set constraints all deferred;

  -- 6. The next one passes the yearly limit and catches up on the 14,000 paid without TDS.
  perform pg_temp.po_as('1');
  v := public.ops_payout_preview(a, array[y3]) -> 0;
  assert (v ->> 'tds_base_paise')::bigint = 7400000 and (v ->> 'tds_paise')::bigint = 74000, 'catches up, got ' || v::text;
  -- With this year's declaration nothing is deducted; without a PAN, or with a big fleet, there is none.
  assert pg_temp.po_err(format('select public.ops_set_tds_declaration(%L, true, %L)', '000001bd-0000-4000-a000-000000000002', 'Signed copy on file')) like '%PAN%', 'needs a PAN';
  assert pg_temp.po_err(format('select public.ops_set_tds_declaration(%L, true, %L)', '000001bd-0000-4000-a000-000000000003', 'Signed copy on file')) like '%30 trucks%', 'small fleets only';
  perform public.ops_set_tds_declaration(t1, true, 'Signed copy on file');
  v := public.ops_payout_preview(a, array[y3]) -> 0;
  assert (v ->> 'tds_paise')::bigint = 0 and v ->> 'tds_note' like '%declaration%', 'declared';

  -- 7. A deduction lowers the cost and the payout.
  assert pg_temp.po_err(format('select public.ops_set_deduction(%L, 6000000, %L)', y3, 'Everything lost')) like '%less than the amount%', 'not the whole amount';
  perform public.ops_set_deduction(y3, 500000, 'Two cartons damaged');
  perform public.ops_set_deduction(y3, 300000, 'One was repaired');
  assert (public.ops_payout_preview(a, array[y3]) -> 0 ->> 'net_paise')::bigint = 5700000, 'lower payout';
  execute 'reset role';
  assert (select sum(l.credit_paise - l.debit_paise) from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
    where e.client_account_id = a and e.kind = 'deduction' and l.account = 'freight_cost') = 300000, 'lower cost, the change only';

  -- 8. Rejected, then paid and returned by the bank: back to open, and the books agree.
  perform pg_temp.po_as('1');
  perform public.ops_prepare_payouts(a, array[y3]);
  p2 := (public.ops_payouts(a) -> 0 ->> 'id')::uuid;
  perform pg_temp.po_as('2');
  perform public.ops_decide_payout(p2, false, 'Wait for the photos');
  perform pg_temp.po_as('1');
  perform public.ops_prepare_payouts(a, array[y3]);
  p2 := (public.ops_payouts(a) -> 0 ->> 'id')::uuid;
  perform pg_temp.po_as('2');
  perform public.ops_decide_payout(p2, true, 'Photos are fine');
  perform pg_temp.po_as('1');
  assert pg_temp.po_err(format('select public.ops_record_payout_result(%L, true, %L, %L, null)', p2, 'HDFCR520001', today)) like '%already on%', 'a UTR is used once';
  perform public.ops_record_payout_result(p2, true, 'HDFCR520002', today, null);
  perform public.ops_record_payout_result(p2, false, null, null, 'Account closed');
  execute 'reset role';
  assert (select status from public.payouts where id = p2) = 'failed' and (select status from public.payables where id = y3) = 'open', 'open again';
  assert (select sum(l.debit_paise - l.credit_paise) from public.journal_lines l where l.client_account_id = a and l.account = 'bank') = -4172000, 'only the first one left the bank';
  set constraints all immediate;
end $$;

rollback;
select 'ops_payouts passed' as result;
