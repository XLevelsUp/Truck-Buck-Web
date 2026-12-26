-- Rollback for 20261216090100_ops_invoices.sql (Phase 9 F2).
-- Invoices keep their numbers, but credit notes, the seller and buyer details
-- and the number counters are lost. Refuses to run once a real account has
-- issued an invoice: by law those records have to be kept.

select set_config('app.reason', 'Rollback of ops_invoices', true);

do $$
begin
  if exists (select 1 from public.invoices i join public.client_accounts a on a.id = i.client_account_id
             where not a.is_sandbox and i.status in ('issued', 'credit_noted')) then
    raise exception 'A real account has issued invoices; do not roll back';
  end if;
end $$;

select app.patch_function('app.sync_finance_state(uuid)', 'i.booking_id = p_booking and i.kind = ''invoice'' and i.status = ''issued''',
  'i.booking_id = p_booking and i.status = ''issued''');
select app.patch_function('public.ops_booking_money(uuid)', '''ref'', i.ref, ''kind'', i.kind, ''number''', '''ref'', i.ref, ''number''');
select app.patch_function('public.ops_booking_money(uuid)', 'select sum(r.amount_paise - r.credited_paise) from', 'select sum(r.amount_paise) from');
select app.patch_function('app.message_media(public.interactions)', $x$    when 'invoice_sent' then
      (select 'invoice-pdfs/' || i.pdf_path from public.invoices i
       where i.client_account_id = p_row.client_account_id and i.pdf_path is not null
         and i.invoice_number = substring(coalesce(p_row.summary, '') from 'Invoice (\S+)'))
$x$, '');
select app.patch_function('app.message_variables(public.interactions)', $x$    when 'invoice_sent' then
      return (select jsonb_build_object('name', coalesce(i.buyer ->> 'name', 'there'), 'number', i.invoice_number,
          'ref', v_b.ref, 'amount', app.fmt_rupees(i.total_paise), 'due_on', to_char(r.due_on, 'DD Mon YYYY'))
        from public.invoices i left join public.receivables r on r.invoice_id = i.id
        where i.client_account_id = p_row.client_account_id and i.invoice_number = substring(v_text from 'Invoice (\S+)'));
$x$, '');
delete from public.notification_rules where template_key = 'invoice_sent';
delete from public.message_templates where key = 'invoice_sent';

drop function if exists public.ops_prepare_invoice_pdf(uuid, boolean);
drop function if exists public.ops_invoices(uuid, text, text);
drop function if exists public.ops_invoice_queue(uuid);
drop function if exists public.ops_decide_credit_note(uuid, boolean, text);
drop function if exists public.ops_request_credit_note(uuid, bigint, text);
drop function if exists public.ops_issue_invoice(uuid, jsonb, text);
drop function if exists public.ops_invoice_preview(uuid, jsonb, text);
drop function if exists app.assert_invoiceable(uuid, text);
drop function if exists app.build_invoice(uuid, jsonb, text);
drop function if exists app.gst_split(bigint, numeric, boolean, text);
drop function if exists app.next_document_number(uuid, text, date);
drop function if exists app.fin_year(date);
drop function if exists app.patch_function(regprocedure, text, text);

drop trigger if exists invoice_lines_final on public.invoice_lines;
drop trigger if exists invoices_final on public.invoices;
drop function if exists app.invoice_lines_are_final();
drop function if exists app.invoices_are_final();
drop trigger if exists receivables_status on public.receivables;
drop function if exists app.receivables_status();

-- The journal keeps the postings; the documents behind them go.
delete from public.invoice_lines l using public.invoices i where i.id = l.invoice_id and i.kind = 'credit_note';
delete from public.invoices where kind = 'credit_note';
update public.invoice_lines set source = 'extra' where source in ('charge', 'deduction', 'credit');
update public.invoice_lines set amount_paise = 0, rate_paise = 0 where amount_paise < 0;
update public.receivables set status = 'written_off' where status = 'credited';

drop index if exists public.invoices_one_per_booking_idx;
drop index if exists public.receivables_open_idx;
drop index if exists public.receivables_invoice_idx;
drop index if exists public.invoice_lines_invoice_idx;
drop index if exists public.invoices_booking_idx;
alter table public.receivables
  drop column outstanding_paise,
  drop column credited_paise,
  drop column written_off_paise,
  drop constraint receivables_status_check,
  add constraint receivables_status_check check (status in ('open', 'part_paid', 'paid', 'written_off'));
alter table public.invoice_lines
  drop constraint if exists invoice_lines_source_check,
  drop constraint if exists invoice_lines_check,
  add constraint invoice_lines_source_check check (source in ('rate_card', 'agent', 'dispute', 'extra')),
  add constraint invoice_lines_amount_paise_check check (amount_paise >= 0),
  add constraint invoice_lines_rate_paise_check check (rate_paise >= 0);
alter table public.invoices drop constraint invoices_issued_is_numbered;
alter table public.invoices alter column total_paise
  set expression as (subtotal_paise + cgst_paise + sgst_paise + igst_paise);
alter table public.invoices
  drop column kind, drop column original_id, drop column tax_mode, drop column place_code, drop column round_off_paise,
  drop column seller, drop column buyer, drop column reason, drop column requested_by, drop column issued_by,
  drop column issued_at, drop column decision_reason, drop column pdf_path;
drop table app.document_counters;
drop table public.gst_states;
-- The private `invoice-pdfs` bucket stays; empty and delete it in the dashboard.
