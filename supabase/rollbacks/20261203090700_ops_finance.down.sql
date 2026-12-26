-- Reverses 20261203090700_ops_finance.sql. Drops all finance records: export first.
drop table if exists public.commissions;
drop table if exists public.payouts;
drop table if exists public.payables;
drop table if exists public.receivables;
drop table if exists public.invoice_lines;
drop table if exists public.invoices;
drop function if exists app.payouts_guard();
delete from public.ref_counters where prefix in ('IN', 'PO');
