-- FR8 parity phase 5 tests: team users, online payment, bank transfers, wallet
-- and refunds. Proves: a company sees and moves only its own money; bookers
-- see no money and accounts users do not book or cancel; the amount paid is
-- always worked out on the server; a repeated provider report records nothing
-- twice; refunds hold the money, need approval and a second person to pay;
-- every movement balances and the company's ledger agrees with what the portal
-- shows. One transaction, rolled back, in its own sandbox account.
-- Needs the mobile project's mobile_profiles.

begin;
select set_config('app.reason', 'portal payments test', true);

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('000005aa-0000-4000-a000-000000000001', 'pay-sandbox', 'Payments sandbox', true);
insert into public.settings (client_account_id, key, value) values
  ('000005aa-0000-4000-a000-000000000001', 'portal_payments',
   '{"provider": "test", "advance_pct": 90, "refund_days": 7, "order_minutes": 30, "topup": true, "topup_min_paise": 10000, "topup_max_paise": 100000000, "sample": true}')
on conflict (client_account_id, key) do update set value = excluded.value;
insert into public.settings (client_account_id, key, value) values
  ('000005aa-0000-4000-a000-000000000001', 'gst_rules', '{"mode": "forward", "rate_pct": 5, "sac": "996511"}')
on conflict (client_account_id, key) do update set value = excluded.value;
insert into public.shippers (id, client_account_id, name) values
  ('000005ad-0000-4000-a000-000000000001', '000005aa-0000-4000-a000-000000000001', 'Paying Co One'),
  ('000005ad-0000-4000-a000-000000000002', '000005aa-0000-4000-a000-000000000001', 'Paying Co Two');

-- Portal users: k, user, phone, company, role (null: no company yet).
create temporary table pp_users (k text, user_id uuid, phone text, shipper text, role text) on commit drop;
insert into pp_users values
  ('owner1',   '000005ab-0000-4000-a000-000000000001', '+919800000021', '1', 'owner'),
  ('booker1',  '000005ab-0000-4000-a000-000000000002', '+919800000022', '1', 'booker'),
  ('accts1',   '000005ab-0000-4000-a000-000000000003', '+919800000023', '1', 'accounts'),
  ('owner2',   '000005ab-0000-4000-a000-000000000004', '+919800000024', '2', 'owner'),
  ('invitee',  '000005ab-0000-4000-a000-000000000005', '+919800000025', null, null);
grant select on pp_users to authenticated;
insert into auth.users (id, phone, aud, role, instance_id)
select user_id, phone, 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000' from pp_users;
insert into public.mobile_profiles (user_id, phone_e164, full_name, roles, signup_source, status)
select user_id, phone, initcap(k), array['shipper'], 'app', 'active' from pp_users;
insert into public.portal_memberships (client_account_id, user_id, shipper_id, role)
select '000005aa-0000-4000-a000-000000000001', user_id, ('000005ad-0000-4000-a000-00000000000' || shipper)::uuid, role
from pp_users where shipper is not null;

-- Staff: 1 finance (approves), 2 super_admin, 3 shipper_agent, 4 ops_manager (records, cannot approve).
create temporary table pp_staff (n text, user_id uuid, staff_id uuid, role_key text) on commit drop;
insert into pp_staff values
  ('1', '000005ac-0000-4000-a000-000000000001', '000005ae-0000-4000-a000-000000000001', 'finance'),
  ('2', '000005ac-0000-4000-a000-000000000002', '000005ae-0000-4000-a000-000000000002', 'super_admin'),
  ('3', '000005ac-0000-4000-a000-000000000003', '000005ae-0000-4000-a000-000000000003', 'shipper_agent'),
  ('4', '000005ac-0000-4000-a000-000000000004', '000005ae-0000-4000-a000-000000000004', 'ops_manager');
grant select on pp_staff to authenticated;
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'pp-' || n || '@fin.test', now(), 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000' from pp_staff;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select s.staff_id, '000005aa-0000-4000-a000-000000000001', s.user_id, 'pp-' || s.n || '@fin.test', s.role_key,
  (select id from public.roles r where r.client_account_id = '000005aa-0000-4000-a000-000000000001' and r.key = s.role_key)
from pp_staff s;

create function pg_temp.pp_as(p_k text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', coalesce((select user_id from pp_users where k = p_k), (select user_id from pp_staff where n = p_k)),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.pp_owner() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', '', true);
end $$;
create function pg_temp.pp_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
/** A booking of company p_shipper (fare Rs 10,000) in p_status. */
create function pg_temp.pp_booking(p_shipper text, p_status text) returns uuid language plpgsql as $$
declare
  b uuid;
begin
  perform set_config('app.booking_transition', 'on', true);
  insert into public.bookings (client_account_id, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise, status, payment_option)
  values ('000005aa-0000-4000-a000-000000000001', ('000005ad-0000-4000-a000-00000000000' || p_shipper)::uuid, 'mcv-20ft', now(),
    1000000, p_status, 'after_loading') returning id into b;
  perform set_config('app.booking_transition', 'off', true);
  return b;
end $$;
/** An issued, posted invoice of Rs 10,000 on booking p_booking, due p_late days ago. */
create function pg_temp.pp_invoice(p_booking uuid, p_number text, p_late int) returns uuid language plpgsql as $$
declare
  a constant uuid := '000005aa-0000-4000-a000-000000000001';
  s uuid := (select shipper_id from public.bookings where id = p_booking);
  i uuid;
begin
  perform set_config('app.booking_transition', 'on', true);
  update public.bookings set status = 'pod_verified' where id = p_booking;
  perform set_config('app.booking_transition', 'off', true);
  insert into public.invoices (client_account_id, booking_id, shipper_id, subtotal_paise, status, invoice_number, invoice_date, seller, buyer)
  values (a, p_booking, s, 1000000, 'issued', p_number, app.today_ist(), '{"legal_name": "Test seller"}', '{"name": "Test buyer"}')
  returning id into i;
  insert into public.receivables (client_account_id, shipper_id, invoice_id, amount_paise, due_on)
  values (a, s, i, 1000000, app.today_ist() - p_late);
  perform app.post_journal(a, app.today_ist(), 'invoice', p_number, 'invoice:' || i, p_booking, jsonb_build_array(
    jsonb_build_object('account', 'shipper_receivable', 'shipper', s, 'debit', 1000000),
    jsonb_build_object('account', 'freight_income', 'credit', 1000000)));
  perform app.sync_finance_state(p_booking);
  return i;
end $$;
/** The company's ledger balance must equal what is owed less money held for it. */
create function pg_temp.pp_agrees(p_shipper text) returns text language sql as $$
  with s as (select ('000005ad-0000-4000-a000-00000000000' || p_shipper)::uuid as id),
  l as (select coalesce(sum(debit_paise - credit_paise), 0) as v from public.journal_lines, s
        where shipper_id = s.id and account = 'shipper_receivable'),
  o as (select coalesce(sum(r.outstanding_paise), 0) as v from public.receivables r join public.invoices i on i.id = r.invoice_id, s
        where i.shipper_id = s.id and i.kind = 'invoice' and i.status = 'issued'),
  u as (select coalesce(sum(unallocated_paise), 0) as v from public.payments, s where shipper_id = s.id and status = 'received'),
  h as (select coalesce(sum(x.amount_paise), 0) as v from public.wallet_refund_parts x join public.wallet_refunds r on r.id = x.refund_id, s
        where r.shipper_id = s.id and r.status in ('requested', 'approved') and x.released_at is null)
  select case when l.v = o.v - u.v - h.v then null
    else format('ledger %s, outstanding %s, on account %s, held %s', l.v, o.v, u.v, h.v) end from l, o, u, h
$$;

do $$
declare
  a constant uuid := '000005aa-0000-4000-a000-000000000001';
  s1 constant uuid := '000005ad-0000-4000-a000-000000000001';
  s2 constant uuid := '000005ad-0000-4000-a000-000000000002';
  b1 uuid := pg_temp.pp_booking('1', 'pod_verified');
  b2 uuid := pg_temp.pp_booking('1', 'pod_verified');
  b3 uuid := pg_temp.pp_booking('1', 'loaded');
  b4 uuid := pg_temp.pp_booking('2', 'pod_verified');
  i1 uuid := pg_temp.pp_invoice(b1, 'PP-1', 10);
  i2 uuid := pg_temp.pp_invoice(b2, 'PP-2', 5);
  i4 uuid := pg_temp.pp_invoice(b4, 'PP-4', 0);
  i3 uuid;
  r1 text := (select ref from public.bookings where id = b1);
  r3 text := (select ref from public.bookings where id = b3);
  v jsonb; t text; x uuid; ref1 text; refund1 text; refund2 text; va text; m uuid;
begin
  -- 1. Team users.
  perform pg_temp.pp_as('booker1');
  assert pg_temp.pp_err('select public.portal_team()') like '%Your role%', 'only the owner manages the team';
  perform pg_temp.pp_as('owner1');
  assert pg_temp.pp_err('select public.portal_invite_member(''12345'', ''accounts'')') like '%10-digit%', 'a real mobile number';
  assert pg_temp.pp_err('select public.portal_invite_member(''9800000025'', ''admin'')') like '%Pick a role%', 'a known role';
  assert pg_temp.pp_err('select public.portal_invite_member(''98000 00022'', ''accounts'')') like '%already in your team%', 'not twice';
  v := public.portal_invite_member('098000 00025', 'accounts');
  assert v ->> 'phone_masked' not like '%800000025%', 'the number comes back masked, got ' || v::text;
  v := public.portal_team();
  assert jsonb_array_length(v -> 'members') = 3 and jsonb_array_length(v -> 'invites') = 1, 'members and the invite, got ' || v::text;
  perform pg_temp.pp_as('owner2');
  assert pg_temp.pp_err(format('select public.portal_revoke_invite(%L)', (v -> 'invites' -> 0 ->> 'id'))) like '%not found%',
    'another company cannot touch the invite';
  perform pg_temp.pp_as('invitee');
  assert public.portal_me() ->> 'next' = 'invite', 'the invited number goes to its invitation';
  v := public.portal_my_invites();
  assert jsonb_array_length(v) = 1 and v -> 0 ->> 'company' = 'Paying Co One', 'the invite is shown, got ' || v::text;
  assert (public.portal_answer_invite((v -> 0 ->> 'id')::uuid, true)) ->> 'role' = 'accounts', 'accepted';
  assert public.portal_me() -> 'company' ->> 'role' = 'accounts', 'now in the company';
  perform pg_temp.pp_as('owner2');
  v := public.portal_invite_member('9800000025', 'owner');
  perform pg_temp.pp_as('invitee');
  assert pg_temp.pp_err(format('select public.portal_answer_invite(%L, true)', v ->> 'id')) like '%already belongs to a company%',
    'one company per login';
  perform pg_temp.pp_as('owner1');
  v := public.portal_team();
  m := (select (e ->> 'id')::uuid from jsonb_array_elements(v -> 'members') e where (e ->> 'is_me')::boolean);
  x := (select (e ->> 'id')::uuid from jsonb_array_elements(v -> 'members') e where e ->> 'name' = 'Invitee');
  assert pg_temp.pp_err(format('select public.portal_set_member_role(%L, %L)', m, 'booker')) like '%at least one owner%', 'the last owner stays';
  perform public.portal_set_member_role(x, null);
  assert jsonb_array_length(public.portal_team() -> 'members') = 3, 'removed';

  -- 2. Roles and companies around money.
  perform pg_temp.pp_as('booker1');
  assert pg_temp.pp_err('select public.portal_account()') like '%Your role%', 'bookers see no money';
  assert pg_temp.pp_err(format('select public.portal_booking_money(%L)', r1)) like '%Your role%',
    'nor a booking''s money';
  perform pg_temp.pp_as('accts1');
  assert pg_temp.pp_err(format('select public.portal_cancel_booking(%L, %L, 0)', r3, 'Plans changed'))
    like '%Your role%', 'accounts users do not cancel';
  v := public.portal_account();
  assert jsonb_array_length(v -> 'invoices') = 2 and (v ->> 'outstanding_paise')::bigint = 2000000
    and (v ->> 'overdue_paise')::bigint = 2000000, 'only its own invoices, got ' || v::text;
  perform pg_temp.pp_as('owner2');
  assert jsonb_array_length(public.portal_account() -> 'invoices') = 1, 'company two sees only its own';
  assert pg_temp.pp_err(format('select public.portal_booking_money(%L)', r1)) like '%not found%',
    'not another company''s booking';
  assert pg_temp.pp_err(format('select public.portal_create_payment_order(%L)', jsonb_build_object('purpose', 'invoices',
    'invoice_ids', jsonb_build_array(i1)))) like '%Pick open invoices%', 'not another company''s invoice';
  perform pg_temp.pp_as('3');
  assert pg_temp.pp_err('select public.portal_account()') like '%Staff accounts%', 'staff are refused';
  assert (select count(*) from public.payments) = 0, 'staff without finance see no payments';

  -- 3. Invoice PDF: owner and accounts may open, never send; others may not.
  perform pg_temp.pp_as('owner1');
  assert (public.ops_prepare_invoice_pdf(i1, false)) ->> 'number' = 'PP-1', 'the owner opens the PDF';
  assert pg_temp.pp_err(format('select public.ops_prepare_invoice_pdf(%L, true)', i1)) like '%not found or your role%', 'but cannot send it';
  assert pg_temp.pp_err(format('select public.ops_prepare_invoice_pdf(%L, false)', i4)) like '%not found or your role%', 'nor open another''s';
  perform pg_temp.pp_as('booker1');
  assert pg_temp.pp_err(format('select public.ops_prepare_invoice_pdf(%L, false)', i1)) like '%not found or your role%', 'bookers cannot';

  -- 4. Online payment: the server sets the amount; repeats are harmless.
  perform pg_temp.pp_as('owner1');
  v := public.portal_create_payment_order(jsonb_build_object('purpose', 'invoices', 'invoice_ids', jsonb_build_array(i1), 'amount_paise', 1));
  ref1 := v ->> 'ref';
  assert (v ->> 'amount_paise')::bigint = 1000000 and (v ->> 'test_mode')::boolean, 'the amount is what is owed, got ' || v::text;
  assert pg_temp.pp_err(format('select public.svc_payment_result(%L, %L, %L, %L, %s)', ref1, 'test', 'captured', 'pay_T0001', 1000000))
    like '%permission denied%', 'a customer cannot report a payment';
  perform pg_temp.pp_owner();
  v := public.svc_payment_result(ref1, 'test', 'captured', 'pay_T0001', 1000000, 'upi');
  assert v ->> 'status' = 'paid', 'paid, got ' || v::text;
  v := public.svc_payment_result(ref1, 'test', 'captured', 'pay_T0001', 1000000, 'upi');
  assert (v ->> 'repeat')::boolean and (select count(*) from public.payments where reference = 'pay_T0001') = 1, 'recorded once';
  assert pg_temp.pp_err(format('select public.svc_payment_result(%L, %L, %L, %L, %s)', ref1, 'test', 'captured', 'pay_T0002', 1000000))
    like '%already paid%', 'an order is paid once';
  assert (select outstanding_paise from public.receivables where invoice_id = i1) = 0
    and (select status from public.bookings where id = b1) = 'paid', 'the invoice and booking are paid';
  assert pg_temp.pp_agrees('1') is null, pg_temp.pp_agrees('1');
  -- A failed payment changes no money.
  perform pg_temp.pp_as('owner1');
  v := public.portal_create_payment_order('{"purpose": "wallet", "amount_paise": 50000}');
  perform pg_temp.pp_owner();
  perform public.svc_payment_result(v ->> 'ref', 'test', 'failed', null, null, null, 'Bank declined');
  perform pg_temp.pp_as('owner1');
  assert public.portal_payment_order(v ->> 'ref') ->> 'status' = 'failed', 'shown as failed';
  assert pg_temp.pp_err('select public.portal_create_payment_order(''{"purpose": "wallet", "amount_paise": 500}'')') like '%Enter between%',
    'top-up limits';
  -- Wallet top-up.
  v := public.portal_create_payment_order('{"purpose": "wallet", "amount_paise": 50000}');
  perform pg_temp.pp_owner();
  perform public.svc_payment_result(v ->> 'ref', 'test', 'captured', 'pay_T0003', 50000, 'card');
  perform pg_temp.pp_as('accts1');
  assert (public.portal_account() ->> 'wallet_paise')::bigint = 50000, 'the top-up is in the wallet';

  -- 5. Advance for a loaded booking, held for it, used when its invoice is issued.
  v := public.portal_booking_money(r3);
  assert (v ->> 'advance_due_paise')::bigint = 945000 and (v ->> 'terms_are_sample')::boolean,
    '90% of the fare (sample terms), got ' || v::text;
  v := public.portal_create_payment_order(jsonb_build_object('purpose', 'advance', 'booking_ref', r3));
  perform pg_temp.pp_owner();
  perform public.svc_payment_result(v ->> 'ref', 'test', 'captured', 'pay_T0004', 945000, 'netbanking');
  perform pg_temp.pp_as('accts1');
  v := public.portal_account();
  assert (v ->> 'wallet_paise')::bigint = 50000 and (v ->> 'held_for_bookings_paise')::bigint = 945000, 'the advance is held, got ' || v::text;
  assert (public.portal_booking_money(r3) ->> 'advance_due_paise')::bigint = 0, 'no more advance due';
  perform pg_temp.pp_owner();
  i3 := pg_temp.pp_invoice(b3, 'PP-3', -7);
  assert (select outstanding_paise from public.receivables where invoice_id = i3) = 55000, 'the advance is set against its invoice';
  assert pg_temp.pp_agrees('1') is null, pg_temp.pp_agrees('1');

  -- 6. Pay from the wallet.
  perform pg_temp.pp_as('accts1');
  assert (public.portal_pay_from_wallet(array[i2]) ->> 'applied_paise')::bigint = 50000, 'the wallet pays part';
  assert (public.portal_account() ->> 'wallet_paise')::bigint = 0, 'the wallet is empty';
  assert pg_temp.pp_err(format('select public.portal_pay_from_wallet(%L)', array[i2])) like '%no wallet money%', 'nothing left to use';

  -- 7. Bank transfer to the company's number.
  v := public.portal_virtual_account();
  va := v ->> 'account_number';
  assert (v ->> 'is_sample')::boolean and va like 'TBSAMPLE%', 'a sample number while no bank is chosen, got ' || v::text;
  assert public.portal_virtual_account() ->> 'account_number' = va, 'the same number every time';
  perform pg_temp.pp_owner();
  v := public.svc_bank_credit(jsonb_build_object('provider', 'test', 'utr', 'UTRPP0001', 'account_number', va, 'amount_paise', 2000000,
    'mode', 'imps', 'payer_name', 'Paying Co One'));
  assert v ->> 'status' = 'matched', 'matched to the company, got ' || v::text;
  assert (public.svc_bank_credit(jsonb_build_object('provider', 'test', 'utr', 'UTRPP0001', 'account_number', va,
    'amount_paise', 2000000)) ->> 'repeat')::boolean, 'a repeat is ignored';
  assert (select coalesce(sum(outstanding_paise), 0) from public.receivables r join public.invoices i on i.id = r.invoice_id where i.shipper_id = s1) = 0,
    'the oldest invoices are paid';
  assert (select sum(unallocated_paise) from public.payments where shipper_id = s1 and status = 'received') = 995000, 'the rest is in the wallet';
  v := public.svc_bank_credit(jsonb_build_object('provider', 'test', 'utr', 'pay_T0003', 'account_number', va, 'amount_paise', 50000));
  assert v ->> 'status' = 'duplicate', 'a UTR already recorded is not counted twice';
  assert pg_temp.pp_agrees('1') is null, pg_temp.pp_agrees('1');
  -- A credit to no known number waits for finance.
  v := public.svc_bank_credit(jsonb_build_object('client_account_id', a, 'provider', 'test', 'utr', 'UTRPP0002',
    'account_number', 'TBNOSUCH0001', 'amount_paise', 300000, 'payer_name', 'Paying Co Two'));
  assert v ->> 'status' = 'unmatched', 'unmatched';
  x := (select id from public.bank_credits where utr = 'UTRPP0002');
  perform pg_temp.pp_as('3');
  assert pg_temp.pp_err(format('select public.ops_assign_bank_credit(%L, %L)', x, s2)) like '%your role%', 'agents cannot assign';
  perform pg_temp.pp_as('4');
  assert jsonb_array_length(public.ops_bank_credits(a)) >= 2, 'finance sees bank credits';
  perform public.ops_assign_bank_credit(x, s2);
  perform pg_temp.pp_owner();
  assert (select outstanding_paise from public.receivables where invoice_id = i4) = 700000, 'set against company two''s invoice';
  assert (select sum(debit_paise - credit_paise) from public.journal_lines where client_account_id = a and account = 'unapplied_receipts') = 0,
    'nothing left unmatched';
  assert pg_temp.pp_agrees('2') is null, pg_temp.pp_agrees('2');

  -- 8. Refunds: held, approved, paid by someone else; cancelled and rejected ones come back.
  perform pg_temp.pp_as('booker1');
  assert pg_temp.pp_err('select public.portal_request_refund(100000, ''Paying Co One'', ''123456789012'', ''HDFC0001234'')') like '%Your role%',
    'bookers cannot ask for refunds';
  perform pg_temp.pp_as('accts1');
  assert pg_temp.pp_err('select public.portal_request_refund(1000000, ''Paying Co One'', ''123456789012'', ''HDFC0001234'')') like '%up to%',
    'not more than the wallet';
  assert pg_temp.pp_err('select public.portal_request_refund(100000, ''Paying Co One'', ''12AB'', ''HDFC0001234'')') like '%account number%',
    'a real account number';
  assert pg_temp.pp_err('select public.portal_request_refund(100000, ''Paying Co One'', ''123456789012'', ''HDFC1234'')') like '%IFSC%',
    'a real IFSC';
  v := public.portal_request_refund(300000, 'Paying Co One', '1234 5678 9012', 'hdfc0001234');
  refund1 := v ->> 'ref';
  assert (public.portal_account() ->> 'wallet_paise')::bigint = 695000, 'the refund is held';
  assert (select e ->> 'account_masked' from jsonb_array_elements(public.portal_account() -> 'refunds') e where e ->> 'ref' = refund1) = 'XXXX9012',
    'the account is masked';
  assert pg_temp.pp_err('select public.portal_request_refund(700000, ''Paying Co One'', ''123456789012'', ''HDFC0001234'')') like '%up to%',
    'held money cannot be asked for twice';
  assert pg_temp.pp_agrees('1') is null, pg_temp.pp_agrees('1');
  perform pg_temp.pp_owner();
  x := (select id from public.wallet_refunds where ref = refund1 and client_account_id = a);
  perform pg_temp.pp_as('4');
  assert pg_temp.pp_err(format('select public.ops_decide_refund(%L, true)', x)) like '%cannot approve%', 'ops managers do not approve';
  assert pg_temp.pp_err(format('select public.ops_mark_refund_paid(%L, %L, %L)', x, 'UTRRF0001', (now() at time zone 'Asia/Kolkata')::date)) like '%Only an approved%',
    'not paid before approval';
  perform pg_temp.pp_as('1');
  perform public.ops_decide_refund(x, true);
  assert pg_temp.pp_err(format('select public.ops_mark_refund_paid(%L, %L, %L)', x, 'UTRRF0001', (now() at time zone 'Asia/Kolkata')::date)) like '%other than the approver%',
    'the approver does not record the payment';
  perform pg_temp.pp_as('4');
  assert (public.ops_refunds(a) -> 0 ->> 'account_number') = '123456789012', 'the payer sees the full number';
  perform public.ops_mark_refund_paid(x, 'UTRRF0001', (now() at time zone 'Asia/Kolkata')::date);
  perform pg_temp.pp_owner();
  assert (select status from public.wallet_refunds where id = x) = 'paid', 'paid';
  assert pg_temp.pp_agrees('1') is null, pg_temp.pp_agrees('1');
  -- Cancelled by the customer.
  perform pg_temp.pp_as('accts1');
  refund2 := public.portal_request_refund(150000, 'Paying Co One', '123456789012', 'HDFC0001234') ->> 'ref';
  perform pg_temp.pp_as('4');
  assert pg_temp.pp_err(format('select public.ops_bounce_payment(%L, %L)',
    (select payment_id from public.wallet_refund_parts p join public.wallet_refunds r on r.id = p.refund_id where r.ref = refund2 and r.client_account_id = a),
    'Cheque returned')) like '%refund is being paid%', 'a payment holding a refund cannot bounce';
  perform pg_temp.pp_as('owner2');
  assert pg_temp.pp_err(format('select public.portal_cancel_refund(%L)', refund2)) like '%not found%', 'not another company''s refund';
  perform pg_temp.pp_as('owner1');
  perform public.portal_cancel_refund(refund2);
  assert (public.portal_account() ->> 'wallet_paise')::bigint = 695000, 'back in the wallet';
  -- Rejected by finance.
  perform pg_temp.pp_as('accts1');
  refund2 := public.portal_request_refund(100000, 'Paying Co One', '123456789012', 'HDFC0001234') ->> 'ref';
  perform pg_temp.pp_owner();
  x := (select id from public.wallet_refunds where ref = refund2 and client_account_id = a);
  perform pg_temp.pp_as('2');
  assert pg_temp.pp_err(format('select public.ops_decide_refund(%L, false, %L)', x, '')) like '%reason%', 'a reason to reject';
  perform public.ops_decide_refund(x, false, 'Account name does not match');
  perform pg_temp.pp_as('accts1');
  v := public.portal_account();
  assert (v ->> 'wallet_paise')::bigint = 695000
    and (select e ->> 'reason' from jsonb_array_elements(v -> 'refunds') e where e ->> 'ref' = refund2) = 'Account name does not match',
    'back in the wallet, with the reason, got ' || v::text;

  -- 9. Customers never reach the tables; the books balance; month end sees it all.
  assert (select count(*) from public.payments) = 0 and (select count(*) from public.wallet_refunds) = 0
    and (select count(*) from public.bank_credits) = 0 and (select count(*) from public.payment_orders) = 0,
    'customers read no money tables directly';
  assert pg_temp.pp_err('insert into public.bank_credits (client_account_id, provider, utr, mode, amount_paise, received_on) values (''000005aa-0000-4000-a000-000000000001'', ''x'', ''UTR9'', ''neft'', 1, now())')
    like '%permission denied%', 'nor write them';
  perform pg_temp.pp_owner();
  assert (select sum(debit_paise - credit_paise) from public.journal_lines where client_account_id = a) = 0, 'the books balance';
  assert pg_temp.pp_agrees('1') is null and pg_temp.pp_agrees('2') is null, 'both companies agree with the ledger';
  assert (select count(*) from app.month_checks(a, date_trunc('month', app.today_ist())::date)
          where key in ('refunds_open', 'unmatched_credits')) = 2
    and (select amount_paise from app.month_checks(a, date_trunc('month', app.today_ist())::date) where key = 'unbalanced') = 0,
    'month end lists refunds and bank credits, and balances';
  -- With no provider, nothing can be paid online.
  update public.settings set value = value || '{"provider": null}' where client_account_id = a and key = 'portal_payments';
  perform pg_temp.pp_as('owner1');
  assert pg_temp.pp_err('select public.portal_create_payment_order(''{"purpose": "wallet", "amount_paise": 50000}'')') like '%not switched on%',
    'online payment stays off until a provider is set';
  assert (public.portal_account() -> 'online' ->> 'enabled')::boolean = false, 'and the portal says so';
  perform pg_temp.pp_owner();
end $$;

rollback;
