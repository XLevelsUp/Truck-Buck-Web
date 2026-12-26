-- Ops blueprint (8/9): finance structure. Invoices, receivables, payables,
-- payouts, commissions.
--
-- Structure only: GST rules (CGST/SGST vs IGST, GTA forward charge vs RCM),
-- TDS and numbering per financial year arrive in phase 9 and are flagged
-- "verify with CA". What is enforced now:
--   * money is integer paise everywhere;
--   * a payout is approved by a different person than the one who prepared
--     it (maker-checker), and only by roles with finance.approve;
--   * money columns change only with a reason (audited).
-- Rollback: supabase/rollbacks/20261203090700_ops_finance.down.sql

create table public.invoices (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  ref                 text not null,
  invoice_number      text,
  booking_id          uuid,
  shipper_id          uuid not null,
  invoice_date        date,
  place_of_supply     text,
  subtotal_paise      bigint not null default 0 check (subtotal_paise >= 0),
  cgst_paise          bigint not null default 0 check (cgst_paise >= 0),
  sgst_paise          bigint not null default 0 check (sgst_paise >= 0),
  igst_paise          bigint not null default 0 check (igst_paise >= 0),
  total_paise         bigint generated always as (subtotal_paise + cgst_paise + sgst_paise + igst_paise) stored,
  status              text not null default 'draft' check (status in ('draft', 'issued', 'cancelled', 'credit_noted')),
  pdf_attachment_id   uuid references public.attachments (id),
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, ref),
  unique (id, client_account_id),
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id),
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id),
  check ((cgst_paise = 0 and sgst_paise = 0) or igst_paise = 0)
);
create unique index invoices_number_idx on public.invoices (client_account_id, invoice_number) where invoice_number is not null;

create table public.invoice_lines (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  invoice_id          uuid not null,
  description         text not null,
  sac_code            text,
  quantity            numeric(10, 2) not null default 1 check (quantity > 0),
  rate_paise          bigint not null check (rate_paise >= 0),
  amount_paise        bigint not null check (amount_paise >= 0),
  tax_rate_pct        numeric(5, 2) not null default 0 check (tax_rate_pct >= 0),
  source              text not null default 'rate_card' check (source in ('rate_card', 'agent', 'dispute', 'extra')),
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  foreign key (invoice_id, client_account_id) references public.invoices (id, client_account_id)
);

create table public.receivables (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  shipper_id          uuid not null,
  invoice_id          uuid,
  amount_paise        bigint not null check (amount_paise > 0),
  received_paise      bigint not null default 0 check (received_paise >= 0),
  tds_paise           bigint not null default 0 check (tds_paise >= 0),
  due_on              date,
  status              text not null default 'open' check (status in ('open', 'part_paid', 'paid', 'written_off')),
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id),
  foreign key (invoice_id, client_account_id) references public.invoices (id, client_account_id),
  check (received_paise + tds_paise <= amount_paise)
);

create table public.payables (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  transporter_id      uuid not null,
  booking_id          uuid,
  kind                text not null check (kind in ('advance', 'balance', 'detention', 'adjustment')),
  amount_paise        bigint not null,
  deductions_paise    bigint not null default 0 check (deductions_paise >= 0),
  tds_paise           bigint not null default 0 check (tds_paise >= 0),
  due_on              date,
  status              text not null default 'open' check (status in ('open', 'in_payout', 'paid', 'cancelled')),
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (id, client_account_id),
  foreign key (transporter_id, client_account_id) references public.transporters (id, client_account_id),
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id)
);

create table public.payouts (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  ref                 text not null,
  transporter_id      uuid not null,
  payable_ids         uuid[] not null check (cardinality(payable_ids) > 0),
  amount_paise        bigint not null check (amount_paise > 0),
  prepared_by         uuid not null references public.staff (id),
  approved_by         uuid references public.staff (id),
  approved_at         timestamptz,
  status              text not null default 'requested' check (status in ('requested', 'approved', 'paid', 'rejected')),
  utr                 text,
  paid_at             timestamptz,
  rejection_reason    text,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, ref),
  foreign key (transporter_id, client_account_id) references public.transporters (id, client_account_id),
  -- Maker-checker: approver differs from preparer.
  check (approved_by is null or approved_by <> prepared_by),
  check (status not in ('approved', 'paid') or approved_by is not null),
  check (status <> 'paid' or (utr is not null and paid_at is not null))
);

create table public.commissions (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  booking_id          uuid not null,
  transporter_id      uuid,
  plan                jsonb not null default '{}'::jsonb,
  amount_paise        bigint not null,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (booking_id),
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id)
);

create trigger invoices_ref before insert on public.invoices for each row execute function app.assign_ref('IN');
create trigger payouts_ref before insert on public.payouts for each row execute function app.assign_ref('PO');

select app.setup_ops_table('public.invoices', 'finance');
select app.setup_ops_table('public.invoice_lines', 'finance');
select app.setup_ops_table('public.receivables', 'finance');
select app.setup_ops_table('public.payables', 'finance');
select app.setup_ops_table('public.payouts', 'finance');
select app.setup_ops_table('public.commissions', 'finance');

create trigger invoices_require_reason before update or delete on public.invoices
  for each row execute function audit.require_reason('subtotal_paise', 'cgst_paise', 'sgst_paise', 'igst_paise', 'status');
create trigger invoice_lines_require_reason before update or delete on public.invoice_lines
  for each row execute function audit.require_reason('rate_paise', 'amount_paise', 'quantity');
create trigger payables_require_reason before update or delete on public.payables
  for each row execute function audit.require_reason('amount_paise', 'deductions_paise');
create trigger commissions_require_reason before update or delete on public.commissions
  for each row execute function audit.require_reason('amount_paise');

-- Payout approval: finance.approve, and the approver is the caller (not just any id).
create or replace function app.payouts_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if audit.db_role() = 'authenticated' then
    if tg_op = 'INSERT' and new.prepared_by is distinct from app.my_staff_id(new.client_account_id) then
      raise exception 'prepared_by must be you' using errcode = '42501';
    end if;
    if new.approved_by is distinct from (case when tg_op = 'UPDATE' then old.approved_by end) then
      if not app.has_permission(new.client_account_id, 'finance.approve')
        or new.approved_by is distinct from app.my_staff_id(new.client_account_id) then
        raise exception 'Only another finance approver can approve a payout' using errcode = '42501';
      end if;
      new.approved_at := now();
    end if;
  end if;
  return new;
end;
$$;
create trigger payouts_guard before insert or update on public.payouts
  for each row execute function app.payouts_guard();
