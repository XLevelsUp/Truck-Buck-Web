-- Phase 9 F1 tests: no direct writes, balanced and final journal, month lock,
-- CA confirmation by two people, payables that follow the trip, and booking
-- states that follow the money. One transaction, rolled back.

begin;

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('0000009a-0000-4000-a000-000000000001', 'fin-sandbox', 'Finance sandbox', true),
  ('0000009a-0000-4000-a000-000000000002', 'fin-real', 'Finance real', false);
create temporary table fl_users (user_id uuid, staff_id uuid, role_key text, account_id uuid) on commit drop;
insert into fl_users values
  ('0000009b-0000-4000-a000-000000000001', '0000009c-0000-4000-a000-000000000001', 'finance', '0000009a-0000-4000-a000-000000000001'),
  ('0000009b-0000-4000-a000-000000000002', '0000009c-0000-4000-a000-000000000002', 'trip_agent', '0000009a-0000-4000-a000-000000000001'),
  ('0000009b-0000-4000-a000-000000000003', '0000009c-0000-4000-a000-000000000003', 'finance', '0000009a-0000-4000-a000-000000000002'),
  ('0000009b-0000-4000-a000-000000000004', '0000009c-0000-4000-a000-000000000004', 'super_admin', '0000009a-0000-4000-a000-000000000002'),
  ('0000009b-0000-4000-a000-000000000005', '0000009c-0000-4000-a000-000000000005', 'ops_manager', '0000009a-0000-4000-a000-000000000002');
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'fl-' || right(staff_id::text, 1) || '@fin.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from fl_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, u.account_id, u.user_id, 'fl-' || right(u.staff_id::text, 1) || '@fin.test', u.role_key,
  (select id from public.roles r where r.client_account_id = u.account_id and r.key = u.role_key)
from fl_users u;
grant select on fl_users to authenticated;

insert into public.shippers (id, client_account_id, name) values
  ('0000009d-0000-4000-a000-000000000001', '0000009a-0000-4000-a000-000000000001', 'Ledger Mills');
insert into public.transporters (id, client_account_id, name) values
  ('0000009e-0000-4000-a000-000000000001', '0000009a-0000-4000-a000-000000000001', 'Ledger Roadlines');
insert into public.trucks (id, client_account_id, transporter_id, vehicle_number, truck_type_slug) values
  ('0000009e-0000-4000-a000-000000000002', '0000009a-0000-4000-a000-000000000001', '0000009e-0000-4000-a000-000000000001', 'TN01FL0001', 'lcv-14ft');
insert into public.drivers (id, client_account_id, transporter_id, name, phone_e164) values
  ('0000009e-0000-4000-a000-000000000003', '0000009a-0000-4000-a000-000000000001', '0000009e-0000-4000-a000-000000000001', 'FL Driver', '+919000090002');
insert into public.settings (client_account_id, key, value) values
  ('0000009a-0000-4000-a000-000000000001', 'advance_pct', '70'),
  ('0000009a-0000-4000-a000-000000000001', 'detention_rate_paise_per_hour', '10000'),
  ('0000009a-0000-4000-a000-000000000002', 'gst_rules', '{"mode": "forward", "rate_pct": 5}')
on conflict (client_account_id, key) do update set value = excluded.value;

create function pg_temp.fl_as(p_staff text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from fl_users where staff_id = ('0000009c-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.fl_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
/** Moves the test booking the way ops_transition_booking does. */
create function pg_temp.fl_move(p_booking uuid, p_to text) returns void language plpgsql as $$
begin
  perform set_config('app.booking_transition', 'on', true);
  update public.bookings set status = p_to where id = p_booking;
  perform set_config('app.booking_transition', 'off', true);
end $$;

do $$
declare
  a constant uuid := '0000009a-0000-4000-a000-000000000001';
  real_acc constant uuid := '0000009a-0000-4000-a000-000000000002';
  b constant uuid := '0000009f-0000-4000-a000-000000000001';
  t constant uuid := '0000009e-0000-4000-a000-000000000001';
  e text; v_id uuid; v_entry uuid; v jsonb;
begin
  perform set_config('app.reason', 'ledger test', true);

  -- 1. Finance reads, but writes only through functions.
  perform pg_temp.fl_as('1');
  foreach e in array array['invoices', 'invoice_lines', 'receivables', 'payables', 'payouts', 'commissions',
      'journal_entries', 'journal_lines', 'finance_periods', 'finance_rule_confirmations'] loop
    assert not has_table_privilege('authenticated', 'public.' || e, 'insert')
      and not has_any_column_privilege('authenticated', 'public.' || e, 'insert, update'), e || ' is not writable';
  end loop;
  assert pg_temp.fl_err($q$select app.post_journal(null, null, null, null, null, null, '[]')$q$) like '%permission denied%',
    'staff cannot post to the journal';
  execute 'reset role';

  -- 2. An entry must balance, and is final.
  e := pg_temp.fl_err(format($q$do $x$ begin
      perform app.post_journal(%L, app.today_ist(), 'opening', 'Lopsided', 't:1', null,
        '[{"account":"bank","debit":100},{"account":"freight_income","credit":90}]');
      set constraints all immediate;
    end $x$ $q$, a));
  assert e like '%does not balance%', 'an unbalanced entry is refused, got ' || coalesce(e, 'nothing');
  set constraints all deferred;
  v_entry := app.post_journal(a, app.today_ist(), 'opening', 'Fine', 't:2', null,
    '[{"account":"bank","debit":100},{"account":"freight_income","credit":100},{"account":"round_off","debit":0}]');
  set constraints all immediate;
  set constraints all deferred;
  assert (select count(*) from public.journal_lines where entry_id = v_entry) = 2, 'zero lines are dropped';
  assert pg_temp.fl_err(format('update public.journal_lines set debit_paise = 5 where entry_id = %L and debit_paise > 0', v_entry))
    like '%never changed%', 'a line cannot change';
  assert pg_temp.fl_err(format('delete from public.journal_lines where entry_id = %L', v_entry)) like '%never changed%',
    'a line cannot be deleted';
  assert pg_temp.fl_err(format($q$select app.post_journal(%L, app.today_ist(), 'opening', 'Again', 't:2', null,
    '[{"account":"bank","debit":1},{"account":"round_off","credit":1}]')$q$, a)) like '%dedupe_key%', 'no double posting';

  -- 3. Locked months and future dates.
  insert into public.finance_periods (client_account_id, month, status, requested_by, locked_by, locked_at)
  values (a, date_trunc('month', app.today_ist() - interval '2 months')::date, 'locked',
    '0000009c-0000-4000-a000-000000000002', '0000009c-0000-4000-a000-000000000001', now());
  assert pg_temp.fl_err(format('select app.assert_open_period(%L, %L)', a, (app.today_ist() - interval '2 months')::date))
    like '%is locked%', 'a locked month refuses';
  assert pg_temp.fl_err(format('select app.assert_open_period(%L, %L)', a, app.today_ist() + 1)) like '%future%', 'no future dates';
  perform app.assert_open_period(a, app.today_ist());

  -- 4. The CA's confirmation: two people, and only for the rules they saw.
  assert app.finance_ready(a), 'the sandbox is always ready';
  assert not app.finance_ready(real_acc), 'a real account is not';
  assert pg_temp.fl_err(format('select app.assert_finance_ready(%L)', real_acc)) like '%CA has not confirmed%', 'and is refused';
  perform pg_temp.fl_as('3');
  assert pg_temp.fl_err(format($q$select public.ops_request_rule_confirmation(%L, 'CA Meena', current_date - 1)$q$, real_acc))
    like '%GST details first%', 'the seller must be filled in';
  execute 'reset role';
  perform set_config('app.reason', 'seller filled in', true);
  update public.settings set value = jsonb_build_object(
    'legal_name', 'Real Ltd', 'address', 'Chennai', 'state_code', '33',
    'gstin', (select '33AAAAA0000A1Z' || c from regexp_split_to_table('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', '') c
              where app.is_valid_gstin('33AAAAA0000A1Z' || c) limit 1))
  where client_account_id = real_acc and key = 'gst_details';
  perform pg_temp.fl_as('3');
  assert pg_temp.fl_err(format($q$select public.ops_request_rule_confirmation(%L, 'CA Meena', current_date - 1)$q$, real_acc))
    like '%TDS rules first%', 'and so must the rules';
  execute 'reset role';
  insert into public.settings (client_account_id, key, value) values
    (real_acc, 'tds_rules', '{"individual_pct": 1, "other_pct": 2, "no_pan_pct": 20}'),
    (real_acc, 'gst_rules', '{"mode": "forward", "rate_pct": 5, "sac": "996511"}')
  on conflict (client_account_id, key) do update set value = excluded.value;
  perform pg_temp.fl_as('3');
  v_id := public.ops_request_rule_confirmation(real_acc, 'CA Meena', current_date - 1);
  assert pg_temp.fl_err(format($q$select public.ops_decide_rule_confirmation(%L, true, 'Checked letter')$q$, v_id))
    like '%Someone else%', 'not the person who recorded it';
  perform pg_temp.fl_as('5');
  assert pg_temp.fl_err(format($q$select public.ops_decide_rule_confirmation(%L, true, 'Checked letter')$q$, v_id))
    like '%cannot approve%', 'not an ops manager';
  perform pg_temp.fl_as('4');
  perform public.ops_decide_rule_confirmation(v_id, true, 'Checked the letter');
  v := public.ops_finance_rules(real_acc);
  assert (v ->> 'ready')::boolean and v -> 'confirmation' ->> 'ca_name' = 'CA Meena', 'now ready';
  execute 'reset role';
  perform set_config('app.reason', 'rate changed', true);
  update public.settings set value = '{"mode": "forward", "rate_pct": 18}' where client_account_id = real_acc and key = 'gst_rules';
  assert not app.finance_ready(real_acc), 'changing a rule cancels the confirmation';

  -- 5. Payables follow the trip.
  insert into public.bookings (id, client_account_id, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise,
    transporter_cost_paise, transporter_id)
  values (b, a, '0000009d-0000-4000-a000-000000000001', 'lcv-14ft', now(), 2500000, 2000000, t);
  insert into public.trips (client_account_id, booking_id, truck_id, driver_id)
  values (a, b, '0000009e-0000-4000-a000-000000000002', '0000009e-0000-4000-a000-000000000003');
  perform pg_temp.fl_move(b, 'in_transit');
  assert (select count(*) = 1 and sum(amount_paise) = 1400000 from public.payables where booking_id = b and kind = 'advance'),
    '70 percent advance once the load is on';
  update public.trips set detention_pickup_minutes = 90 where booking_id = b;
  perform set_config('app.reason', 'rate agreed again', true);
  update public.bookings set transporter_cost_paise = 2100000 where id = b;
  assert (select amount_paise from public.payables where booking_id = b and kind = 'advance') = 1470000, 'an open advance follows the cost';
  update public.payables set status = 'paid' where booking_id = b and kind = 'advance';
  perform pg_temp.fl_move(b, 'pod_verified');
  assert (select amount_paise from public.payables where booking_id = b and kind = 'balance') = 630000, 'the rest is the balance';
  assert (select amount_paise from public.payables where booking_id = b and kind = 'detention') = 15000, '90 minutes at Rs 100 an hour';
  assert (select sum(debit_paise) from public.journal_lines where booking_id = b and account = 'freight_cost') = 2115000, 'the cost is booked';
  perform app.sync_payables(b);
  assert (select count(*) from public.payables where booking_id = b) = 3, 'running it again adds nothing';
  perform set_config('app.reason', 'rate reduced after a dispute', true);
  update public.bookings set transporter_cost_paise = 2000000 where id = b;
  assert (select amount_paise from public.payables where booking_id = b and kind = 'balance') = 530000, 'a paid advance stays, the balance drops';
  assert (select sum(debit_paise - credit_paise) from public.journal_lines where booking_id = b and account = 'freight_cost') = 2015000,
    'and the booked cost follows';

  -- 6. Nobody sets invoiced, paid or settled by hand.
  perform pg_temp.fl_as('1');
  e := pg_temp.fl_err(format($q$select public.ops_transition_booking(%L, 'invoiced')$q$, b));
  assert e like '%follows the invoice%', 'invoiced needs an invoice, got ' || coalesce(e, 'nothing');
  v := public.ops_booking_money(b);
  assert (v ->> 'cost_paise')::bigint = 2000000 and jsonb_array_length(v -> 'payables') = 3, 'the money panel reads';
  perform pg_temp.fl_as('2');
  assert pg_temp.fl_err(format('select public.ops_booking_money(%L)', b)) like '%cannot see finance%', 'trip agents do not see margins';
  execute 'reset role';

  -- The state follows invoice, receipt and payout, in either order, and back again.
  assert app.sync_finance_state(b) = 'pod_verified', 'nothing invoiced yet';
  insert into public.invoices (client_account_id, booking_id, shipper_id, subtotal_paise, status, invoice_number, invoice_date)
  values (a, b, '0000009d-0000-4000-a000-000000000001', 2500000, 'issued', 'TEST-1', app.today_ist()) returning id into v_id;
  insert into public.receivables (client_account_id, shipper_id, invoice_id, amount_paise)
  values (a, '0000009d-0000-4000-a000-000000000001', v_id, 2500000);
  assert app.sync_finance_state(b) = 'invoiced', 'invoiced';
  update public.payables set status = 'paid' where booking_id = b;
  assert app.sync_finance_state(b) = 'invoiced', 'the transporter is paid first: still waiting for the shipper';
  update public.receivables set received_paise = 2500000, status = 'paid' where invoice_id = v_id;
  assert app.sync_finance_state(b) = 'settled', 'both sides done';
  update public.receivables set received_paise = 0, status = 'open' where invoice_id = v_id;
  assert app.sync_finance_state(b) = 'invoiced', 'a bounced payment moves it back';
  set constraints all immediate;
end $$;

rollback;
select 'ops_finance_ledger passed' as result;
