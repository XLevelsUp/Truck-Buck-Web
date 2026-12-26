-- Rollback for 20261216090000_ops_finance_ledger.sql (Phase 9 F1).
-- The journal, the CA confirmations and the month locks are lost. Payables
-- created by the trip stay. Direct writes by finance roles come back.

select set_config('app.reason', 'Rollback of ops_finance_ledger', true);

drop function if exists public.ops_booking_money(uuid);
drop function if exists public.ops_finance_rules(uuid);
drop function if exists public.ops_decide_rule_confirmation(uuid, boolean, text);
drop function if exists public.ops_request_rule_confirmation(uuid, text, date, text);
drop trigger if exists bookings_zz_finance on public.bookings;
drop function if exists app.bookings_follow_money();
drop function if exists app.sync_payables(uuid);
drop function if exists app.sync_finance_state(uuid);
drop function if exists app.assert_finance_ready(uuid);
drop function if exists app.finance_ready(uuid);
drop index if exists public.payables_one_per_kind_idx;
drop index if exists public.payables_open_idx;
drop table if exists public.finance_rule_confirmations;
drop function if exists app.finance_rules_fingerprint(uuid);
drop function if exists app.post_journal(uuid, date, text, text, text, uuid, jsonb);
drop function if exists app.assert_open_period(uuid, date);
drop table if exists public.journal_lines;
drop table if exists public.journal_entries;
drop table if exists public.finance_periods;
drop table if exists public.finance_accounts;
drop function if exists app.journal_is_final();
drop function if exists app.journal_balances();
drop function if exists app.today_ist();
delete from public.settings where key in ('gst_rules', 'tds_rules', 'invoice_series', 'balance_due_days');
update public.settings s set value = '{}'::jsonb from public.client_accounts a
where a.id = s.client_account_id and a.is_sandbox and s.key = 'gst_details'
  and s.value ->> 'legal_name' like '%(test only)';

do $do$
begin
  execute replace(pg_get_functiondef('app.table_module(text)'::regprocedure),
    ', ''journal_entries'', ''journal_lines'', ''finance_periods'', ''finance_rule_confirmations''', '');
end;
$do$;

create or replace function app.bookings_status_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'confirmed' and coalesce(current_setting('app.booking_transition', true), '') <> 'on' then
      raise exception 'New bookings start as confirmed' using errcode = '23514';
    end if;
    new.sla_due_at := coalesce(new.sla_due_at, now() + make_interval(mins =>
      (select sla_minutes from public.booking_states where key = new.status)));
  elsif new.status is distinct from old.status
    and coalesce(current_setting('app.booking_transition', true), '') <> 'on' then
    raise exception 'Booking status changes only through ops_transition_booking'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

grant insert (client_account_id, invoice_number, booking_id, shipper_id, invoice_date, place_of_supply, subtotal_paise,
  cgst_paise, sgst_paise, igst_paise, status, pdf_attachment_id),
  update (invoice_number, booking_id, shipper_id, invoice_date, place_of_supply, subtotal_paise, cgst_paise,
  sgst_paise, igst_paise, status, pdf_attachment_id) on public.invoices to authenticated;
grant insert (client_account_id, invoice_id, description, sac_code, quantity, rate_paise, amount_paise, tax_rate_pct, source),
  update (invoice_id, description, sac_code, quantity, rate_paise, amount_paise, tax_rate_pct, source)
  on public.invoice_lines to authenticated;
grant insert (client_account_id, shipper_id, invoice_id, amount_paise, received_paise, tds_paise, due_on, status),
  update (shipper_id, invoice_id, amount_paise, received_paise, tds_paise, due_on, status)
  on public.receivables to authenticated;
grant insert (client_account_id, transporter_id, booking_id, kind, amount_paise, deductions_paise, tds_paise, due_on, status),
  update (transporter_id, booking_id, kind, amount_paise, deductions_paise, tds_paise, due_on, status)
  on public.payables to authenticated;
grant insert (client_account_id, transporter_id, payable_ids, amount_paise, prepared_by, approved_by, approved_at, status,
  utr, paid_at, rejection_reason),
  update (transporter_id, payable_ids, amount_paise, prepared_by, approved_by, approved_at, status, utr, paid_at,
  rejection_reason) on public.payouts to authenticated;
grant insert (client_account_id, booking_id, transporter_id, plan, amount_paise),
  update (booking_id, transporter_id, plan, amount_paise) on public.commissions to authenticated;
