-- Phase 9 F3 tests: payments across invoices, TDS, duplicates, over-allocation,
-- money on account, taking off and bouncing, write-offs by two people, ageing,
-- reminders and credit control. One transaction, rolled back.

begin;
select set_config('app.reason', 'receivables test', true);

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('000001aa-0000-4000-a000-000000000001', 'rcv-sandbox', 'Receivables sandbox', true);
create temporary table rv_users (user_id uuid, staff_id uuid, role_key text) on commit drop;
insert into rv_users values
  ('000001ab-0000-4000-a000-000000000001', '000001ac-0000-4000-a000-000000000001', 'finance'),
  ('000001ab-0000-4000-a000-000000000002', '000001ac-0000-4000-a000-000000000002', 'super_admin'),
  ('000001ab-0000-4000-a000-000000000003', '000001ac-0000-4000-a000-000000000003', 'shipper_agent'),
  ('000001ab-0000-4000-a000-000000000004', '000001ac-0000-4000-a000-000000000004', 'team_lead');
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'rv-' || right(staff_id::text, 1) || '@fin.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from rv_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, '000001aa-0000-4000-a000-000000000001', u.user_id, 'rv-' || right(u.staff_id::text, 1) || '@fin.test', u.role_key,
  (select id from public.roles r where r.client_account_id = '000001aa-0000-4000-a000-000000000001' and r.key = u.role_key)
from rv_users u;
grant select on rv_users to authenticated;
insert into public.shippers (id, client_account_id, name, credit_limit_paise) values
  ('000001ad-0000-4000-a000-000000000001', '000001aa-0000-4000-a000-000000000001', 'Payer One', 5000000),
  ('000001ad-0000-4000-a000-000000000002', '000001aa-0000-4000-a000-000000000001', 'Payer Two', 0);

create function pg_temp.rv_as(p_staff text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from rv_users where staff_id = ('000001ac-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.rv_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
/** An issued, posted invoice of Rs 10,000 on its own booking, due p_late days ago. */
create function pg_temp.rv_invoice(p_shipper text, p_number text, p_late int) returns uuid language plpgsql as $$
declare
  a constant uuid := '000001aa-0000-4000-a000-000000000001';
  s uuid := ('000001ad-0000-4000-a000-00000000000' || p_shipper)::uuid;
  b uuid; i uuid;
begin
  perform set_config('app.booking_transition', 'on', true);
  insert into public.bookings (client_account_id, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise, status)
  values (a, s, 'lcv-14ft', now(), 1000000, 'pod_verified') returning id into b;
  perform set_config('app.booking_transition', 'off', true);
  insert into public.invoices (client_account_id, booking_id, shipper_id, subtotal_paise, status, invoice_number, invoice_date)
  values (a, b, s, 1000000, 'issued', p_number, app.today_ist()) returning id into i;
  insert into public.receivables (client_account_id, shipper_id, invoice_id, amount_paise, due_on)
  values (a, s, i, 1000000, app.today_ist() - p_late);
  perform app.post_journal(a, app.today_ist(), 'invoice', p_number, 'invoice:' || i, b, jsonb_build_array(
    jsonb_build_object('account', 'shipper_receivable', 'shipper', s, 'debit', 1000000),
    jsonb_build_object('account', 'freight_income', 'credit', 1000000)));
  perform app.sync_finance_state(b);
  return i;
end $$;
create function pg_temp.rv_pay(p_shipper text, p_reference text, p_amount bigint, p_alloc jsonb, p_on date default null) returns jsonb language sql as $$
  select jsonb_build_object('client_account_id', '000001aa-0000-4000-a000-000000000001', 'shipper_id', '000001ad-0000-4000-a000-00000000000' || p_shipper,
    'received_on', coalesce(p_on, (now() at time zone 'Asia/Kolkata')::date), 'mode', 'neft', 'reference', p_reference, 'amount_paise', p_amount,
    'allocations', p_alloc, 'notify', true)
$$;

do $$
declare
  a constant uuid := '000001aa-0000-4000-a000-000000000001';
  s1 constant uuid := '000001ad-0000-4000-a000-000000000001';
  i1 uuid := pg_temp.rv_invoice('1', 'T-1', -3);
  i2 uuid := pg_temp.rv_invoice('1', 'T-2', 20);
  i3 uuid := pg_temp.rv_invoice('2', 'T-3', 70);
  v jsonb; p1 uuid; w uuid; x uuid; t text;
begin
  -- 1. Who may, and what is refused.
  perform pg_temp.rv_as('3');
  assert pg_temp.rv_err(format('select public.ops_record_payment(%L)', pg_temp.rv_pay('1', 'UTR0001', 100, '[]'))) like '%cannot record%', 'agents do not record payments';
  perform pg_temp.rv_as('1');
  assert pg_temp.rv_err(format('select public.ops_record_payment(%L)', pg_temp.rv_pay('1', 'UT', 100, '[]'))) like '%Enter the UTR%', 'a reference is needed';
  assert pg_temp.rv_err(format('select public.ops_record_payment(%L)', pg_temp.rv_pay('1', 'UTR0001', 100, '[]', current_date + 5))) like '%future%', 'no future dates';
  assert pg_temp.rv_err(format('select public.ops_record_payment(%L)', pg_temp.rv_pay('1', 'UTR0001', 3000000,
    jsonb_build_array(jsonb_build_object('invoice_id', i1, 'amount_paise', 1000001))))) like '%left to pay%', 'not more than the invoice';
  assert pg_temp.rv_err(format('select public.ops_record_payment(%L)', pg_temp.rv_pay('1', 'UTR0001', 500000,
    jsonb_build_array(jsonb_build_object('invoice_id', i1, 'amount_paise', 600000))))) like '%more against invoices%', 'not more than received';
  assert pg_temp.rv_err(format('select public.ops_record_payment(%L)', pg_temp.rv_pay('1', 'UTR0001', 500000,
    jsonb_build_array(jsonb_build_object('invoice_id', i3, 'amount_paise', 100))))) like '%not an open invoice of this shipper%', 'not another shipper''s invoice';

  -- 2. One payment, two invoices, TDS on the first, the rest on account.
  v := public.ops_record_payment(pg_temp.rv_pay('1', 'utr 0001', 2000000, jsonb_build_array(
    jsonb_build_object('invoice_id', i1, 'amount_paise', 980000, 'tds_paise', 20000),
    jsonb_build_object('invoice_id', i2, 'amount_paise', 400000))));
  p1 := (v ->> 'id')::uuid;
  assert v ->> 'ref' like '%RC-%', 'a receipt number, got ' || v::text;
  assert pg_temp.rv_err(format('select public.ops_record_payment(%L)', pg_temp.rv_pay('2', 'UTR0001', 100, '[]'))) like '%already recorded as%', 'the same reference twice';
  v := public.ops_shipper_account(s1);
  assert (v -> 'payments' -> 0 ->> 'unallocated_paise')::bigint = 620000 and (v ->> 'outstanding_paise')::bigint = -20000
    and jsonb_array_length(v -> 'open_invoices') = 1, 'the rest is on account, got ' || v::text;
  execute 'reset role';
  assert (select status from public.receivables where invoice_id = i1) = 'paid'
    and (select status from public.receivables where invoice_id = i2) = 'part_paid', 'statuses follow the amounts';
  assert (select b.status from public.bookings b join public.invoices i on i.booking_id = b.id where i.id = i1) = 'paid', 'the booking is paid';
  assert (select sum(debit_paise - credit_paise) from public.journal_lines where shipper_id = s1 and account = 'shipper_receivable') = -20000
    and (select sum(l.debit_paise - l.credit_paise) from public.journal_lines l join public.invoices i on i.booking_id = l.booking_id
         where i.id = i1 and l.account = 'shipper_receivable') = 0
    and (select sum(debit_paise) from public.journal_lines where client_account_id = a and account = 'tds_receivable') = 20000
    and (select sum(debit_paise) from public.journal_lines where client_account_id = a and account = 'bank') = 2000000, 'the journal agrees, per shipper and per booking';
  assert (select app.message_variables(m) ->> 'receipt' from public.interactions m where m.client_account_id = a and m.template_key = 'payment_receipt') is not null, 'a receipt is queued';
  set constraints all immediate;
  set constraints all deferred;

  -- 3. Money on account, then off again, then bounced.
  perform pg_temp.rv_as('1');
  perform public.ops_allocate_payment(p1, jsonb_build_array(jsonb_build_object('invoice_id', i2, 'amount_paise', 600000)));
  select al.id into x from public.payment_allocations al where al.invoice_id = i1;
  assert pg_temp.rv_err(format('select public.ops_unallocate_payment(%L, %L)', x, '')) like '%reason%', 'a reason is needed';
  perform public.ops_unallocate_payment(x, 'Set against the wrong one');
  execute 'reset role';
  assert (select outstanding_paise from public.receivables where invoice_id = i1) = 1000000
    and (select unallocated_paise from public.payments where id = p1) = 1000000, 'back on account, TDS too';
  assert (select b.status from public.bookings b join public.invoices i on i.booking_id = b.id where i.id = i1) = 'invoiced', 'the booking moves back';
  perform pg_temp.rv_as('1');
  perform public.ops_bounce_payment(p1, 'Cheque returned');
  execute 'reset role';
  assert (select sum(outstanding_paise) from public.receivables where shipper_id = s1) = 2000000
    and (select sum(debit_paise - credit_paise) from public.journal_lines where client_account_id = a and account = 'bank') = 0
    and (select sum(debit_paise - credit_paise) from public.journal_lines where client_account_id = a and account = 'tds_receivable') = 0
    and (select sum(debit_paise - credit_paise) from public.journal_lines where shipper_id = s1 and account = 'shipper_receivable') = 2000000, 'as if it never came';
  perform pg_temp.rv_as('1');
  perform public.ops_record_payment(pg_temp.rv_pay('1', 'UTR0001', 100, '[]'));

  -- 4. Write-off by two people.
  w := public.ops_request_write_off(i3, 1000000, 'Shipper closed down');
  assert pg_temp.rv_err(format('select public.ops_decide_write_off(%L, true, %L)', w, 'Fine by me')) like '%Someone else%', 'not your own';
  perform pg_temp.rv_as('2');
  v := public.ops_receivables(a);
  assert jsonb_array_length(v -> 'write_offs') = 1, 'it waits for approval';
  assert (select (r ->> 'over60_paise')::bigint = 1000000 from jsonb_array_elements(v -> 'ageing') r where r ->> 'shipper' = 'Payer Two'), 'over 60 days';
  assert (select (r ->> 'not_due_paise')::bigint = 1000000 and (r ->> 'd16_30_paise')::bigint = 1000000 and (r ->> 'total_paise')::bigint = 1999900
    from jsonb_array_elements(v -> 'ageing') r where r ->> 'shipper' = 'Payer One'), 'ageing columns, got ' || (v ->> 'ageing');
  perform public.ops_decide_write_off(w, true, 'Checked with the owner');
  execute 'reset role';
  assert (select status from public.receivables where invoice_id = i3) = 'written_off', 'written off';

  -- 5. Reminders: 3 days before for T-1; T-2 is past the last one and gets a task, once.
  perform app.run_payment_reminders();
  perform app.run_payment_reminders();
  assert (select count(*) from public.interactions where client_account_id = a and template_key = 'payment_reminder') = 1, 'one reminder, once a day';
  assert (select app.message_variables(m) ->> 'number' from public.interactions m where m.client_account_id = a and m.template_key = 'payment_reminder') = 'T-1', 'for the right invoice';
  assert (select count(*) from public.tasks where client_account_id = a and kind = 'payment_follow_up') = 1, 'one task for the late one';

  -- 6. Credit control: owes 19,999 of a 50,000 limit.
  perform set_config('request.jwt.claims', json_build_object('sub', '000001ab-0000-4000-a000-000000000003', 'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  perform app.assert_credit(a, s1, 3000000, null);
  t := pg_temp.rv_err(format('select app.assert_credit(%L, %L, 3000200, %L)', a, s1, 'Please let me'));
  assert t like '%over the limit%Ask a team lead%', 'agents are stopped, got ' || coalesce(t, 'nothing');
  perform set_config('request.jwt.claims', json_build_object('sub', '000001ab-0000-4000-a000-000000000004', 'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  assert pg_temp.rv_err(format('select app.assert_credit(%L, %L, 3000200, null)', a, s1)) like '%Give a reason%', 'a lead gives a reason';
  perform app.assert_credit(a, s1, 3000200, 'Cheque is in hand');
  update public.shippers set status = 'credit_hold' where id = s1;
  assert pg_temp.rv_err(format('select app.assert_credit(%L, %L, 1, null)', a, s1)) like '%credit hold%', 'on hold';
  assert (public.ops_shipper_context(s1) ->> 'dues_paise')::bigint = 1999900, 'real dues on the booking desk';
  set constraints all immediate;
end $$;

rollback;
select 'ops_receivables passed' as result;
