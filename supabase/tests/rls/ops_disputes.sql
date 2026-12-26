-- Phase 8 F3 tests: who may propose and approve how much, never their own,
-- and finance applying it as a credit note, an invoice line or a deduction.
-- One transaction, rolled back.

begin;
select set_config('app.reason', 'disputes test', true);
insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('000004aa-0000-4000-a000-000000000001', 'dm-sandbox', 'Dispute sandbox', true);
create temporary table dm_users (user_id uuid, staff_id uuid, role_key text) on commit drop;
insert into dm_users values
  ('000004ab-0000-4000-a000-000000000001', '000004ac-0000-4000-a000-000000000001', 'shipper_agent'),
  ('000004ab-0000-4000-a000-000000000002', '000004ac-0000-4000-a000-000000000002', 'team_lead'),
  ('000004ab-0000-4000-a000-000000000003', '000004ac-0000-4000-a000-000000000003', 'ops_manager'),
  ('000004ab-0000-4000-a000-000000000004', '000004ac-0000-4000-a000-000000000004', 'super_admin'),
  ('000004ab-0000-4000-a000-000000000005', '000004ac-0000-4000-a000-000000000005', 'finance'),
  ('000004ab-0000-4000-a000-000000000006', '000004ac-0000-4000-a000-000000000006', 'dispatch_agent');
insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'dm-' || right(staff_id::text, 1) || '@dm.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000' from dm_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, '000004aa-0000-4000-a000-000000000001', u.user_id, 'dm-' || right(u.staff_id::text, 1) || '@dm.test', u.role_key,
  (select id from public.roles r where r.client_account_id = '000004aa-0000-4000-a000-000000000001' and r.key = u.role_key)
from dm_users u;
grant select on dm_users to authenticated;

create function pg_temp.dm_gstin() returns text language sql as $$
  select '33AAAAA0000A1Z' || c from regexp_split_to_table('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', '') c
  where app.is_valid_gstin('33AAAAA0000A1Z' || c) limit 1
$$;
insert into public.settings (client_account_id, key, value) values
  ('000004aa-0000-4000-a000-000000000001', 'gst_details', jsonb_build_object('legal_name', 'Seller Ltd', 'address', 'Chennai', 'state_code', '33', 'gstin', pg_temp.dm_gstin())),
  ('000004aa-0000-4000-a000-000000000001', 'gst_rules', '{"mode": "forward", "rate_pct": 5, "sac": "996511"}')
on conflict (client_account_id, key) do update set value = excluded.value;
insert into public.shippers (id, client_account_id, name, gstin) values
  ('000004ad-0000-4000-a000-000000000001', '000004aa-0000-4000-a000-000000000001', 'Short Bags Ltd', pg_temp.dm_gstin());
select set_config('app.transporter_status', 'on', true);
insert into public.transporters (id, client_account_id, name, status) values
  ('000004af-0000-4000-a000-000000000001', '000004aa-0000-4000-a000-000000000001', 'Dm Transport', 'active');
select set_config('app.transporter_status', 'off', true);
select set_config('app.booking_transition', 'on', true);
insert into public.bookings (id, client_account_id, shipper_id, transporter_id, truck_type_slug, pickup_window_start, shipper_fare_paise, transporter_cost_paise, status)
select ('000004ae-0000-4000-a000-00000000000' || n)::uuid, '000004aa-0000-4000-a000-000000000001', '000004ad-0000-4000-a000-000000000001',
  '000004af-0000-4000-a000-000000000001', 'lcv-14ft', now(), 10000000, 8000000, 'pod_verified' from generate_series(1, 2) n;
select set_config('app.booking_transition', 'off', true);

create function pg_temp.dm_as(p_staff text) returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from dm_users where staff_id = ('000004ac-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated', 'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;
create function pg_temp.dm_err(p_sql text) returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;

do $$
declare
  a constant uuid := '000004aa-0000-4000-a000-000000000001';
  b1 constant uuid := '000004ae-0000-4000-a000-000000000001';
  b2 constant uuid := '000004ae-0000-4000-a000-000000000002';
  t uuid; t2 uuid; x uuid; y uuid; z uuid; p uuid; c uuid; v jsonb; n bigint;
begin
  perform set_config('app.reason', 'disputes test', true);
  delete from public.payables where booking_id in (b1, b2);
  insert into public.payables (client_account_id, transporter_id, booking_id, kind, amount_paise, due_on)
  values (a, '000004af-0000-4000-a000-000000000001', b1, 'balance', 5000000, app.today_ist()) returning id into p;

  -- 1. Proposing.
  perform pg_temp.dm_as('1');
  t := (public.ops_create_ticket(jsonb_build_object('client_account_id', a, 'category', 'damage_shortage', 'side', 'shipper', 'booking_id', b1, 'subject', 'Two bags short', 'take', true)) ->> 'id')::uuid;
  assert pg_temp.dm_err(format('insert into public.ticket_adjustments (client_account_id, ticket_id, booking_id, kind, amount_paise, reason, proposed_by) values (%L, %L, %L, ''credit_shipper'', 5, ''direct'', %L)',
    a, t, b1, '000004ac-0000-4000-a000-000000000001')) like '%permission denied%', 'no direct insert';
  assert pg_temp.dm_err(format('select public.ops_propose_adjustment(%L, ''credit_shipper'', 10000000, ''All of it'')', t)) like '%at most%', 'less than the fare when not invoiced';
  assert pg_temp.dm_err(format('select public.ops_propose_adjustment(%L, ''credit_shipper'', 1000, '''')', t)) like '%why%', 'a reason';
  x := public.ops_propose_adjustment(t, 'credit_shipper', 500000, 'Two of 100 bags missing');
  assert pg_temp.dm_err(format('select public.ops_propose_adjustment(%L, ''credit_shipper'', 1000, ''One more please'')', t)) like '%already waiting%', 'one at a time';
  y := public.ops_propose_adjustment(t, 'deduct_transporter', 500100, 'Short at the drop');
  assert pg_temp.dm_err(format('select public.ops_decide_adjustment(%L, true, null)', x)) like '%cannot approve money%', 'an agent cannot approve';
  assert pg_temp.dm_err(format('select public.ops_move_ticket(%L, ''resolved'', ''Agreed with them'', ''fixed'')', t)) like '%waiting for approval%', 'not solved with money open';
  assert (public.ops_tickets(a, 'approval') #>> '{counts,approval}') = '1' and jsonb_array_length(public.ops_tickets(a, 'approval') -> 'rows') = 1, 'the approval list';

  -- 2. Limits: team lead Rs 5,000, ops manager Rs 50,000, super admin above.
  perform pg_temp.dm_as('2');
  v := public.ops_ticket(t);
  assert (v #>> '{adjustments,0,can_approve}')::boolean and not (v #>> '{adjustments,1,can_approve}')::boolean and (v #>> '{adjustments,1,can_reject}')::boolean, 'the page knows the limit: ' || (v -> 'adjustments')::text;
  perform public.ops_decide_adjustment(x, true, 'Right amount');
  assert pg_temp.dm_err(format('select public.ops_decide_adjustment(%L, true, null)', x)) like '%Already approved%', 'once';
  assert pg_temp.dm_err(format('select public.ops_decide_adjustment(%L, true, null)', y)) like '%up to Rs 5,000%', 'Rs 5,001 is too much for a team lead';
  z := public.ops_propose_adjustment(t, 'credit_shipper', 100, 'My own idea');
  assert pg_temp.dm_err(format('select public.ops_decide_adjustment(%L, true, null)', z)) like '%Someone else%', 'never your own';
  perform public.ops_withdraw_adjustment(z, 'Not needed any more');
  perform pg_temp.dm_as('3');
  perform public.ops_decide_adjustment(y, true, 'Right amount');
  assert (public.ops_ticket(t) ->> 'amount_impact_paise')::bigint = -100, 'credit less deduction';
  z := public.ops_propose_adjustment(t, 'credit_shipper', 5000100, 'A very big credit');
  perform pg_temp.dm_as('4');
  assert pg_temp.dm_err(format('select public.ops_decide_adjustment(%L, false, null)', z)) like '%reason%', 'rejecting needs a reason';
  perform public.ops_decide_adjustment(z, true, 'Agreed with the customer');
  perform public.ops_withdraw_adjustment(z, 'Customer took less');
  execute 'reset role';
  select count(*) into n from public.notifications where recipient_id = '000004ac-0000-4000-a000-000000000002' and title like 'Approve Rs%';
  assert n = 1, 'a team lead is only asked for what they may approve, got ' || n;
  assert exists (select 1 from public.notifications where recipient_id = '000004ac-0000-4000-a000-000000000005' and title like 'From a dispute%'), 'finance is told';

  -- 3. Finance: the credit comes off the invoice, the deduction off the payable.
  perform pg_temp.dm_as('2');
  assert pg_temp.dm_err(format('select public.ops_apply_adjustment(%L)', y)) like '%cannot apply%', 'only finance applies';
  perform pg_temp.dm_as('1');
  perform public.ops_move_ticket(t, 'resolved', 'Agreed with both', 'fixed');
  assert pg_temp.dm_err(format('select public.ops_move_ticket(%L, ''closed'')', t)) like '%Finance has not applied%', 'not closed before finance is done';
  perform pg_temp.dm_as('5');
  v := public.ops_dispute_money(a);
  assert jsonb_array_length(v) = 2 and v @> '[{"kind": "credit_shipper", "step": "next_invoice"}, {"kind": "deduct_transporter", "step": "deduct"}]', 'what finance can do, got ' || v::text;
  assert pg_temp.dm_err(format('select public.ops_apply_adjustment(%L)', x)) like '%Not invoiced yet%', 'nothing to credit yet';
  assert public.ops_apply_adjustment(y) = 'deduct', 'deducted';
  assert pg_temp.dm_err(format('select public.ops_apply_adjustment(%L)', y)) like '%This is applied%', 'once';
  v := public.ops_invoice_preview(b1);
  assert (v ->> 'subtotal_paise')::bigint = 9500000 and (v #>> '{lines,1,dispute}')::boolean, 'the credit is a line';
  perform public.ops_issue_invoice(b1);
  assert jsonb_array_length(public.ops_dispute_money(a)) = 0, 'nothing left to do';
  execute 'reset role';
  assert (select deductions_paise = 500100 and deduction_reason like '%Short at the drop' from public.payables where id = p), 'the payable is less';
  assert (select status = 'applied' and invoice_id is not null and applied_by = '000004ac-0000-4000-a000-000000000005' from public.ticket_adjustments where id = x), 'the credit is applied';
  perform pg_temp.dm_as('1');
  perform public.ops_move_ticket(t, 'closed');

  -- 4. After the invoice: a credit note with finance's own second person.
  t2 := (public.ops_create_ticket(jsonb_build_object('client_account_id', a, 'category', 'dispute', 'side', 'shipper', 'booking_id', b2, 'subject', 'Wrong fare', 'take', true)) ->> 'id')::uuid;
  perform pg_temp.dm_as('5');
  perform public.ops_issue_invoice(b2);
  perform pg_temp.dm_as('1');
  x := public.ops_propose_adjustment(t2, 'credit_shipper', 10000000, 'Never should be billed');
  perform pg_temp.dm_as('4');
  perform public.ops_decide_adjustment(x, true, 'Right amount');
  assert pg_temp.dm_err(format('select public.ops_propose_adjustment(%L, ''credit_shipper'', 1, ''One paisa more'')', t2)) like '%at most Rs 0%', 'no room left';
  perform pg_temp.dm_as('5');
  assert public.ops_dispute_money(a) #>> '{0,step}' = 'credit_note', 'a credit note is next';
  assert public.ops_apply_adjustment(x) = 'credit_note', 'asked';
  assert public.ops_dispute_money(a) #>> '{0,step}' = 'waiting_approval', 'finance waits for the second person';
  perform pg_temp.dm_as('4');
  assert pg_temp.dm_err(format('select public.ops_withdraw_adjustment(%L, ''Too late now'')', x)) like '%already asked%', 'not withdrawn under finance';
  execute 'reset role';
  select invoice_id into c from public.ticket_adjustments where id = x;
  perform pg_temp.dm_as('4');
  perform public.ops_decide_credit_note(c, false, 'Check the ticket');
  execute 'reset role';
  assert (select status = 'approved' and invoice_id is null from public.ticket_adjustments where id = x), 'rejected: finance can ask again';
  perform pg_temp.dm_as('5');
  perform public.ops_apply_adjustment(x);
  execute 'reset role';
  select invoice_id into c from public.ticket_adjustments where id = x;
  perform pg_temp.dm_as('4');
  perform public.ops_decide_credit_note(c, true, 'Checked the ticket');
  execute 'reset role';
  assert (select status from public.ticket_adjustments where id = x) = 'applied', 'issued: applied';

  -- 5. Others.
  perform pg_temp.dm_as('6');
  assert pg_temp.dm_err(format('select public.ops_dispute_money(%L)', a)) like '%cannot see finance%', 'dispatch does not see finance';
  assert public.ops_ticket(t2) ->> 'money' is null, 'or the money of a ticket';
  execute 'reset role';
end $$;
set constraints all immediate;
select 'disputes: all passed' as result;
rollback;
