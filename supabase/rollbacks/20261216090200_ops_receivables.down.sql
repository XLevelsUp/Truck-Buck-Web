-- Rollback for 20261216090200_ops_receivables.sql (Phase 9 F3).
-- Payments, what they paid for and write-offs are lost; the journal and the
-- received totals on receivables stay. Refuses to run once a real account has
-- recorded a payment.

select set_config('app.reason', 'Rollback of ops_receivables', true);

do $$
begin
  if exists (select 1 from public.payments p join public.client_accounts a on a.id = p.client_account_id where not a.is_sandbox) then
    raise exception 'A real account has recorded payments; do not roll back';
  end if;
end $$;

select cron.unschedule('ops-payment-reminders');
select app.patch_function('public.ops_shipper_context(uuid)', 'greatest(app.shipper_outstanding(v_s.id), 0)',
  $x$coalesce((select sum(i.total_paise) from public.invoices i
                            where i.shipper_id = v_s.id and i.status = 'issued'), 0)$x$);
select app.patch_function('public.ops_create_booking(jsonb)', $x$perform app.assert_credit(v_account, v_shipper, v_fare * v_qty, p ->> 'credit_reason');
  perform set_config('app.reason', 'Booking confirmed (' || (p ->> 'confirmed_via') || ')'
    || coalesce('; credit override: ' || nullif(btrim(p ->> 'credit_reason'), ''), ''), true);$x$,
  $x$perform set_config('app.reason', 'Booking confirmed (' || (p ->> 'confirmed_via') || ')', true);$x$);
select app.patch_function('app.message_variables(public.interactions)', $x$    when 'payment_reminder' then
      return (select jsonb_build_object('name', coalesce(i.buyer ->> 'name', 'there'), 'number', i.invoice_number,
          'ref', v_b.ref, 'amount', app.fmt_rupees(r.outstanding_paise), 'due_on', to_char(r.due_on, 'DD Mon YYYY'))
        from public.invoices i join public.receivables r on r.invoice_id = i.id
        where i.client_account_id = p_row.client_account_id and i.invoice_number = substring(v_text from 'Reminder (\S+)'));
    when 'payment_receipt' then
      return (select jsonb_build_object('name', s.name, 'amount', app.fmt_rupees(x.amount_paise),
          'reference', coalesce(x.reference, x.mode), 'receipt', x.ref)
        from public.payments x join public.shippers s on s.id = x.shipper_id
        where x.client_account_id = p_row.client_account_id and x.ref = substring(v_text from 'Receipt (\S+)'));
$x$, '');
delete from public.notification_rules where template_key in ('payment_reminder', 'payment_receipt');
delete from public.message_templates where key in ('payment_reminder', 'payment_receipt');
delete from public.settings where key = 'payment_reminder_days';

drop function if exists app.assert_credit(uuid, uuid, bigint, text);
drop function if exists app.run_payment_reminders();
drop function if exists public.ops_shipper_account(uuid);
drop function if exists public.ops_receivables(uuid);
drop function if exists app.shipper_outstanding(uuid);
drop function if exists public.ops_decide_write_off(uuid, boolean, text);
drop function if exists public.ops_request_write_off(uuid, bigint, text);
drop function if exists public.ops_bounce_payment(uuid, text);
drop function if exists public.ops_unallocate_payment(uuid, text);
drop function if exists public.ops_allocate_payment(uuid, jsonb);
drop function if exists public.ops_record_payment(jsonb);
drop function if exists app.reverse_allocation(uuid, text);
drop function if exists app.allocate_payment(uuid, jsonb, date);
drop table if exists public.write_offs;
drop table if exists public.payment_allocations;
drop table if exists public.payments;
