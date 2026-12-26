-- Rollback of 20261224090000_portal_payments_wallet_team.sql.
-- Refuses if real money moved through the new paths: online or bank-transfer
-- payments, refunds or bank credits. Those must be reversed by finance first,
-- because their journal entries stay (the journal is append-only).

select set_config('app.reason', 'Rollback FR8 parity phase 5', true);

do $$
begin
  if exists (select 1 from public.payments where source <> 'console' or booking_id is not null or refunded_paise > 0)
     or exists (select 1 from public.wallet_refunds) or exists (select 1 from public.bank_credits) then
    raise exception 'Portal payments, refunds or bank credits exist. Reverse them in finance before rolling back.';
  end if;
end $$;

-- Functions put back as they were.
select app.patch_function('app.month_checks(uuid,date)',
  '  union all
  select ''refunds_open'', ''Wallet refunds not yet paid'', count(*), coalesce(sum(r.amount_paise), 0)::bigint, false
  from public.wallet_refunds r, d where r.client_account_id = p_account and r.status in (''requested'', ''approved'')
    and (r.created_at at time zone ''Asia/Kolkata'')::date < d.until
  union all
  select ''unmatched_credits'', ''Bank credits not matched to a shipper'', count(*), coalesce(sum(c.amount_paise), 0)::bigint, false
  from public.bank_credits c, d where c.client_account_id = p_account and c.status = ''unmatched'' and c.received_on < d.until
  union all
  select ''unbalanced'', ''Journal debits less credits''',
  '  union all
  select ''unbalanced'', ''Journal debits less credits''');
select app.patch_function('public.ops_prepare_invoice_pdf(uuid,boolean)',
  'if not found or not (app.has_permission(v_i.client_account_id, case when p_send then ''finance.create'' else ''finance.view'' end)
      or (not p_send and app.portal_can_open_invoice(v_i.shipper_id))) then',
  'if not found or not app.has_permission(v_i.client_account_id, case when p_send then ''finance.create'' else ''finance.view'' end) then');
select app.patch_function('public.portal_cancel_booking(text,text,bigint)',
  '  v_role public.portal_memberships := app.portal_member_as(array[''owner'', ''booker'']);
  v public.bookings := app.portal_own_booking(p_ref, true);',
  '  v public.bookings := app.portal_own_booking(p_ref, true);');
select app.patch_function('public.portal_create_booking_as(uuid,jsonb)',
  '  v_member := app.portal_member_as(array[''owner'', ''booker'']);',
  '  v_member := app.portal_member();');
select app.patch_function('public.portal_me()',
  '      when v_company is not null then ''ready''
      when exists (select 1 from public.portal_team_invites i where i.phone_e164 = app.portal_phone()
                   and i.status = ''invited'' and i.expires_at > now()) then ''invite''',
  '      when v_company is not null then ''ready''');
select app.patch_function('public.ops_bounce_payment(uuid,text)',
  '  if v_p.refunded_paise > 0 then
    raise exception ''A refund is being paid from this payment. Reject or finish the refund first.'' using errcode = ''23514'', hint = ''refund_held'';
  end if;
  if v_p.status <> ''received'' then',
  '  if v_p.status <> ''received'' then');
select app.patch_function('app.allocate_payment(uuid,jsonb,date)',
  'if v_p.allocated_paise + v_p.refunded_paise + v_amount > v_p.amount_paise then',
  'if v_p.allocated_paise + v_amount > v_p.amount_paise then');

drop function if exists public.portal_team();
drop function if exists public.portal_invite_member(text, text);
drop function if exists public.portal_revoke_invite(uuid);
drop function if exists public.portal_set_member_role(uuid, text);
drop function if exists public.portal_my_invites();
drop function if exists public.portal_answer_invite(uuid, boolean);
drop function if exists public.portal_create_payment_order(jsonb);
drop function if exists public.portal_payment_order(text);
drop function if exists public.svc_payment_result(text, text, text, text, bigint, text, text);
drop function if exists public.portal_virtual_account();
drop function if exists public.svc_bank_credit(jsonb);
drop function if exists public.ops_bank_credits(uuid);
drop function if exists public.ops_assign_bank_credit(uuid, uuid);
drop function if exists public.ops_return_bank_credit(uuid, text, text);
drop function if exists public.portal_request_refund(bigint, text, text, text);
drop function if exists public.portal_cancel_refund(text);
drop function if exists public.ops_refunds(uuid);
drop function if exists public.ops_decide_refund(uuid, boolean, text);
drop function if exists public.ops_mark_refund_paid(uuid, text, date);
drop function if exists public.portal_account();
drop function if exists public.portal_booking_money(text);
drop function if exists public.portal_pay_from_wallet(uuid[]);
drop function if exists app.portal_can_open_invoice(uuid);
drop function if exists app.release_refund(uuid);
drop trigger if exists receivables_apply_advances on public.receivables;
drop function if exists app.apply_booking_advances();
drop function if exists app.booking_money(public.bookings);
drop function if exists app.apply_wallet(uuid, uuid[], bigint, uuid);
drop function if exists app.open_invoices(uuid, uuid);
drop function if exists app.payment_is_free(public.payments);
drop function if exists app.record_receipt(uuid, uuid, date, text, text, bigint, text, text, uuid, text);
drop function if exists app.portal_member_as(text[]);
drop function if exists app.india_mobile(text);
drop function if exists app.payments_setting(uuid);

drop table if exists public.wallet_refund_parts;
drop table if exists public.wallet_refunds;
drop table if exists public.bank_credits;
drop table if exists public.shipper_virtual_accounts;
drop table if exists public.payment_orders;
drop table if exists public.portal_team_invites;

drop index if exists public.payments_open_idx;
drop index if exists public.payments_booking_idx;
alter table public.payments alter column unallocated_paise set expression as (amount_paise - allocated_paise);
alter table public.payments
  drop constraint payments_not_over_allocated,
  add constraint payments_not_over_allocated check (allocated_paise between 0 and amount_paise),
  drop constraint payments_mode_check,
  add constraint payments_mode_check check (mode in ('neft', 'rtgs', 'imps', 'upi', 'cheque', 'cash')),
  drop column source,
  drop column booking_id,
  drop column refunded_paise;

alter table public.journal_entries drop constraint journal_entries_kind_check,
  add constraint journal_entries_kind_check check (kind in ('invoice', 'credit_note', 'receipt', 'receipt_reversed', 'write_off',
    'cost', 'deduction', 'payout', 'payout_failed', 'opening'));
delete from public.finance_accounts f where f.key = 'unapplied_receipts'
  and not exists (select 1 from public.journal_lines l where l.account = f.key);
delete from public.settings where key = 'portal_payments';
delete from public.ref_counters where prefix in ('OP', 'BC', 'RF', 'VA');
