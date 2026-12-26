-- Rollback for 20261216090300_ops_payouts.sql (Phase 9 F4).
-- The TDS on each payout and the declarations are lost; payouts and the journal
-- stay. Refuses to run once a real account has prepared a payout.

select set_config('app.reason', 'Rollback of ops_payouts', true);

do $$
begin
  if exists (select 1 from public.payouts p join public.client_accounts a on a.id = p.client_account_id where not a.is_sandbox) then
    raise exception 'A real account has payouts; do not roll back';
  end if;
end $$;

select app.patch_function('app.message_variables(public.interactions)', $x$    when 'payout_advice' then
      return (select jsonb_build_object('name', t.name, 'amount', app.fmt_rupees(x.amount_paise), 'utr', x.utr,
          'tds', app.fmt_rupees(x.tds_paise), 'bookings', coalesce((select string_agg(distinct b.ref, ', ') from public.payables y
            join public.bookings b on b.id = y.booking_id where y.id = any (x.payable_ids)), x.ref))
        from public.payouts x join public.transporters t on t.id = x.transporter_id
        where x.client_account_id = p_row.client_account_id and x.ref = substring(v_text from 'Payout (\S+)'));
$x$, '');
delete from public.notification_rules where template_key = 'payout_advice';
delete from public.message_templates where key = 'payout_advice';
delete from public.settings where key in ('payout_bank_cooloff_hours', 'payout_file_columns');

drop function if exists public.ops_set_tds_declaration(uuid, boolean, text);
drop function if exists public.ops_set_deduction(uuid, bigint, text);
drop function if exists public.ops_record_payout_result(uuid, boolean, text, date, text);
drop function if exists public.ops_payout_file(uuid, uuid[]);
drop function if exists public.ops_decide_payout(uuid, boolean, text);
drop function if exists public.ops_prepare_payouts(uuid, uuid[]);
drop function if exists public.ops_payouts(uuid, text);
drop function if exists public.ops_payout_preview(uuid, uuid[]);
drop function if exists public.ops_payables(uuid);
drop function if exists app.payout_plan(uuid, uuid[]);
drop table if exists public.transporter_tds_declarations;

update public.payouts set status = 'rejected' where status = 'failed';
drop index if exists public.payouts_utr_idx;
drop index if exists public.payouts_transporter_idx;
alter table public.payouts
  drop constraint payouts_adds_up,
  drop constraint payouts_status_check,
  add constraint payouts_status_check check (status in ('requested', 'approved', 'paid', 'rejected')),
  drop column batch_ref, drop column bank_account_id, drop column gross_paise, drop column tds_base_paise, drop column tds_rate_pct,
  drop column tds_paise, drop column tds_note, drop column paid_on, drop column file_at;
drop index if exists public.payables_transporter_open_idx;
alter table public.payables drop column deduction_reason;
