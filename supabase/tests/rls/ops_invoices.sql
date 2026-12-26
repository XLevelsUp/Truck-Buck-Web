-- Phase 9 F2 tests: numbering, CGST/SGST against IGST, reverse charge, rounding,
-- extras and deductions, the CA lock, final invoices, credit notes by two
-- people, and the journal behind them. One transaction, rolled back.

begin;
select set_config('app.reason', 'invoice test', true);

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('0000019a-0000-4000-a000-000000000001', 'inv-sandbox', 'Invoice sandbox', true),
  ('0000019a-0000-4000-a000-000000000002', 'inv-real', 'Invoice real', false);
create temporary table iv_users (user_id uuid, staff_id uuid, role_key text, account_id uuid) on commit drop;
insert into iv_users values
  ('0000019b-0000-4000-a000-000000000001', '0000019c-0000-4000-a000-000000000001', 'finance', '0000019a-0000-4000-a000-000000000001'),
  ('0000019b-0000-4000-a000-000000000002', '0000019c-0000-4000-a000-000000000002', 'super_admin', '0000019a-0000-4000-a000-000000000001'),
  ('0000019b-0000-4000-a000-000000000003', '0000019c-0000-4000-a000-000000000003', 'ops_manager', '0000019a-0000-4000-a000-000000000001'),
  ('0000019b-0000-4000-a000-000000000004', '0000019c-0000-4000-a000-000000000004', 'finance', '0000019a-0000-4000-a000-000000000002'),
  ('0000019b-0000-4000-a000-000000000005', '0000019c-0000-4000-a000-000000000005', 'qa_auditor', '0000019a-0000-4000-a000-000000000001');
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'iv-' || right(staff_id::text, 1) || '@fin.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from iv_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, u.account_id, u.user_id, 'iv-' || right(u.staff_id::text, 1) || '@fin.test', u.role_key,
  (select id from public.roles r where r.client_account_id = u.account_id and r.key = u.role_key)
from iv_users u;
grant select on iv_users to authenticated;

create function pg_temp.iv_gstin(p_state text) returns text language sql as $$
  select p_state || 'AAAAA0000A1Z' || c from regexp_split_to_table('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', '') c
  where app.is_valid_gstin(p_state || 'AAAAA0000A1Z' || c) limit 1
$$;
insert into public.shippers (id, client_account_id, name, gstin, credit_terms_days) values
  ('0000019d-0000-4000-a000-000000000001', '0000019a-0000-4000-a000-000000000001', 'Chennai Mills', pg_temp.iv_gstin('33'), 15),
  ('0000019d-0000-4000-a000-000000000002', '0000019a-0000-4000-a000-000000000001', 'Pune Steel', pg_temp.iv_gstin('27'), 0),
  ('0000019d-0000-4000-a000-000000000003', '0000019a-0000-4000-a000-000000000001', 'Walk In', null, 0),
  ('0000019d-0000-4000-a000-000000000004', '0000019a-0000-4000-a000-000000000002', 'Real Shipper', pg_temp.iv_gstin('33'), 0);
insert into public.settings (client_account_id, key, value)
select a.id, k.key, k.value from public.client_accounts a
cross join (values ('gst_details', jsonb_build_object('legal_name', 'Seller Ltd', 'address', 'Chennai', 'state_code', '33', 'gstin', pg_temp.iv_gstin('33'))),
  ('gst_rules', '{"mode": "forward", "rate_pct": 5, "sac": "996511"}'::jsonb)) k (key, value)
where a.slug in ('inv-sandbox', 'inv-real')
on conflict (client_account_id, key) do update set value = excluded.value;

create function pg_temp.iv_as(p_staff text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from iv_users where staff_id = ('0000019c-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.iv_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
create function pg_temp.iv_booking(p_shipper text, p_fare bigint, p_status text default 'pod_verified') returns uuid language plpgsql as $$
declare v_id uuid;
begin
  perform set_config('app.booking_transition', 'on', true);
  insert into public.bookings (client_account_id, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise, status)
  select s.client_account_id, s.id, 'lcv-14ft', now(), p_fare, p_status from public.shippers s
  where s.id = ('0000019d-0000-4000-a000-00000000000' || p_shipper)::uuid returning id into v_id;
  perform set_config('app.booking_transition', 'off', true);
  return v_id;
end $$;

do $$
declare
  a constant uuid := '0000019a-0000-4000-a000-000000000001';
  today constant date := app.today_ist();
  b1 uuid := pg_temp.iv_booking('1', 2500033);
  b2 uuid := pg_temp.iv_booking('2', 1000000);
  b3 uuid := pg_temp.iv_booking('3', 1000000);
  b4 uuid := pg_temp.iv_booking('4', 1000000);
  b5 uuid := pg_temp.iv_booking('1', 1000000, 'unloaded');
  v jsonb; i1 uuid; i2 uuid; c uuid; r record; fy text := app.fin_year(app.today_ist());
begin
  -- 1. Financial year and number length.
  assert app.fin_year('2027-03-31') = '26-27' and app.fin_year('2027-04-01') = '27-28', 'April to March';

  -- 2. Who may, and when.
  perform pg_temp.iv_as('5');
  assert pg_temp.iv_err(format('select public.ops_issue_invoice(%L)', b1)) like '%cannot invoice%', 'QA only reads';
  perform pg_temp.iv_as('1');
  assert pg_temp.iv_err(format('select public.ops_issue_invoice(%L)', b5)) like '%after the POD%', 'not before the POD';
  perform pg_temp.iv_as('4');
  assert pg_temp.iv_err(format('select public.ops_issue_invoice(%L)', b4)) like '%CA has not confirmed%', 'a real account waits for the CA';

  -- 3. Same state: CGST + SGST, extras and a deduction, rounded to the rupee.
  perform pg_temp.iv_as('1');
  assert jsonb_array_length(public.ops_invoice_queue(a)) = 3, 'three to invoice';
  assert pg_temp.iv_err(format($q$select public.ops_issue_invoice(%L, '[{"kind":"toll","description":"","amount_paise":100}]')$q$, b1))
    like '%needs an amount and a reason%', 'extras need a reason';
  v := public.ops_invoice_preview(b1, '[{"kind":"detention","description":"4 hours at drop","amount_paise":40000},{"kind":"deduction","description":"Late by a day","amount_paise":10000}]');
  -- 25,000.33 + 400 - 100 = 25,300.33; 2.5 percent of each line, twice.
  assert (v ->> 'subtotal_paise')::bigint = 2530033 and (v ->> 'cgst_paise')::bigint = 63251 and (v ->> 'sgst_paise')::bigint = 63251
    and (v ->> 'igst_paise')::bigint = 0, 'CGST and SGST, got ' || v::text;
  assert (v ->> 'total_paise')::bigint = 2656500 and (v ->> 'round_off_paise')::bigint = -35, 'whole rupees';
  assert (v ->> 'due_on')::date = today + 7, 'no customer credit: a week, whatever the shipper''s old terms';
  execute 'reset role';
  perform set_config('app.reason', 'invoice test', true);
  insert into public.settings (client_account_id, key, value) values (a, 'customer_credit', '{"enabled": true}');
  perform pg_temp.iv_as('1');
  assert (public.ops_invoice_preview(b1) ->> 'due_on')::date = today + 15, 'credit switched on: the shipper''s days';
  v := public.ops_issue_invoice(b1, '[{"kind":"detention","description":"4 hours at drop","amount_paise":40000},{"kind":"deduction","description":"Late by a day","amount_paise":10000}]');
  i1 := (v ->> 'id')::uuid;
  assert v ->> 'number' = 'TB/' || fy || '/00001' and char_length(v ->> 'number') <= 16, 'first number, got ' || (v ->> 'number');
  assert pg_temp.iv_err(format('select public.ops_issue_invoice(%L)', b1)) like '%already has an invoice%', 'once only';

  -- 4. Another state: IGST, and the next number.
  v := public.ops_issue_invoice(b2);
  i2 := (v ->> 'id')::uuid;
  assert v ->> 'number' = 'TB/' || fy || '/00002', 'no gap after the refused ones';
  execute 'reset role';
  select * into r from public.invoices where id = i2;
  assert r.igst_paise = 50000 and r.cgst_paise = 0 and r.place_code = '27' and r.total_paise = 1050000, 'IGST outside the state';

  -- 5. No GSTIN: finance names the place of supply.
  perform pg_temp.iv_as('1');
  assert pg_temp.iv_err(format('select public.ops_issue_invoice(%L)', b3)) like '%Pick the place of supply%', 'asks for the place';
  execute 'reset role';
  perform set_config('app.reason', 'reverse charge', true);
  update public.settings set value = '{"mode": "reverse", "rate_pct": 5, "sac": "996511"}' where client_account_id = a and key = 'gst_rules';
  perform pg_temp.iv_as('1');
  v := public.ops_issue_invoice(b3, '[]', '33');
  execute 'reset role';
  select * into r from public.invoices where id = (v ->> 'id')::uuid;
  assert r.tax_mode = 'reverse' and r.total_paise = 1000000 and r.cgst_paise + r.sgst_paise + r.igst_paise = 0, 'reverse charge adds no tax';

  -- 6. Behind it: booking state, receivable, journal.
  assert (select status from public.bookings where id = b1) = 'invoiced', 'the booking moved';
  assert (select outstanding_paise from public.receivables where invoice_id = i1) = 2656500, 'the shipper owes it';
  assert (select sum(l.credit_paise) filter (where l.account = 'freight_income') = 2490033
      and sum(l.credit_paise) filter (where l.account = 'other_income') = 40000
      and sum(l.credit_paise) filter (where l.account = 'gst_output') = 126502
      and sum(l.debit_paise) filter (where l.account = 'round_off') = 35
      and sum(l.debit_paise) filter (where l.account = 'shipper_receivable') = 2656500
    from public.journal_lines l where l.booking_id = b1), 'journal lines add up';
  set constraints all immediate;
  set constraints all deferred;

  -- 7. Issued is final.
  assert pg_temp.iv_err(format('update public.invoices set subtotal_paise = 1 where id = %L', i1)) like '%never changed%', 'no edits';
  assert pg_temp.iv_err(format('update public.invoice_lines set amount_paise = 1 where invoice_id = %L', i1)) like '%never changed%', 'no line edits';
  assert pg_temp.iv_err(format('delete from public.invoices where id = %L', i1)) like '%never changed%', 'no delete';

  -- 8. A part credit, approved by someone else.
  perform pg_temp.iv_as('1');
  assert pg_temp.iv_err(format('select public.ops_request_credit_note(%L, 99999999, %L)', i2, 'Too much asked')) like '%at most what is left%', 'not more than the invoice';
  c := public.ops_request_credit_note(i2, 200000, 'Two cartons short');
  assert jsonb_array_length(public.ops_invoices(a, 'approval')) = 1, 'it waits for approval';
  assert pg_temp.iv_err(format('select public.ops_request_credit_note(%L, 100, %L)', i2, 'Another one')) like '%already waiting%', 'one at a time';
  assert pg_temp.iv_err(format('select public.ops_decide_credit_note(%L, true, %L)', c, 'Looks right')) like '%Someone else%', 'not your own';
  perform pg_temp.iv_as('3');
  assert pg_temp.iv_err(format('select public.ops_decide_credit_note(%L, true, %L)', c, 'Looks right')) like '%cannot approve%', 'not ops managers';
  perform pg_temp.iv_as('2');
  assert public.ops_decide_credit_note(c, true, 'Shortage confirmed') = 'TBC/' || fy || '/00001', 'its own series';
  execute 'reset role';
  assert (select outstanding_paise from public.receivables where invoice_id = i2) = 840000, '2,000 and 5 percent off';
  assert (select status from public.invoices where id = i2) = 'issued', 'the rest still stands';

  -- 9. Crediting the rest frees the booking for a new invoice, and income is back to zero.
  perform pg_temp.iv_as('1');
  c := public.ops_request_credit_note(i2, null, 'Wrong shipper billed');
  perform pg_temp.iv_as('2');
  perform public.ops_decide_credit_note(c, true, 'Agreed, bill again');
  execute 'reset role';
  assert (select status from public.invoices where id = i2) = 'credit_noted'
    and (select status from public.receivables where invoice_id = i2) = 'credited', 'fully credited';
  assert (select status from public.bookings where id = b2) = 'pod_verified', 'ready to invoice again';
  assert (select sum(l.credit_paise - l.debit_paise) from public.journal_lines l where l.booking_id = b2 and l.account = 'freight_income') = 0
    and (select sum(l.debit_paise - l.credit_paise) from public.journal_lines l where l.booking_id = b2 and l.account = 'shipper_receivable') = 0,
    'nothing left in the books';
  perform pg_temp.iv_as('1');
  assert (public.ops_issue_invoice(b2) ->> 'number') = 'TB/' || fy || '/00004', 'a new number, never a reused one';

  -- 10. The PDF data and the message.
  v := public.ops_prepare_invoice_pdf(i1, true);
  assert v ->> 'number' = 'TB/' || fy || '/00001' and v -> 'seller' ->> 'legal_name' = 'Seller Ltd'
    and jsonb_array_length(v -> 'lines') = 3 and (v ->> 'sandbox')::boolean, 'everything the PDF needs';
  execute 'reset role';
  assert (select app.message_variables(x) ->> 'amount' is not null and app.message_media(x) like 'invoice-pdfs/%'
    from public.interactions x where x.booking_id = b1 and x.template_key = 'invoice_sent'), 'the message has its values and file';
  set constraints all immediate;
end $$;

rollback;
select 'ops_invoices passed' as result;
