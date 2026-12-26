-- Phase 9 F3: money in.
--
--   1. Payments and what they were set against. One payment can cover several
--      invoices; the rest stays on account. TDS the shipper kept back is
--      recorded per invoice.
--   2. Taking a payment off an invoice, and bounced payments: always a
--      reversal, never an edit.
--   3. Write-offs, requested by one person and approved by another.
--   4. Ageing, the shipper's account, and daily reminders at 09:30 IST.
--   5. Credit control on new bookings, and real dues on the booking desk.
--
-- Rollback: supabase/rollbacks/20261216090200_ops_receivables.down.sql

select set_config('app.reason', 'Phase 9 receivables (migration)', true);

-- ---------------------------------------------------------------------------
-- 1. Tables.
-- ---------------------------------------------------------------------------
create table public.payments (
  id                uuid primary key default gen_random_uuid(),
  client_account_id uuid not null references public.client_accounts (id),
  ref               text not null,
  shipper_id        uuid not null,
  received_on       date not null,
  mode              text not null check (mode in ('neft', 'rtgs', 'imps', 'upi', 'cheque', 'cash')),
  reference         text,
  amount_paise      bigint not null check (amount_paise > 0),
  allocated_paise   bigint not null default 0,
  unallocated_paise bigint generated always as (amount_paise - allocated_paise) stored,
  note              text,
  status            text not null default 'received' check (status in ('received', 'bounced')),
  status_reason     text,
  recorded_by       uuid references public.staff (id),
  created_at        timestamptz not null default now(),
  created_by        uuid,
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  unique (client_account_id, ref),
  unique (id, client_account_id),
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id),
  constraint payments_not_over_allocated check (allocated_paise between 0 and amount_paise),
  check (mode = 'cash' or char_length(reference) >= 4)
);
-- The same UTR or cheque twice is a typing mistake, or the same money counted twice.
create unique index payments_reference_idx on public.payments (client_account_id, lower(reference))
  where status = 'received' and reference is not null;
create index payments_shipper_idx on public.payments (client_account_id, shipper_id, received_on desc);
create trigger payments_ref before insert on public.payments for each row execute function app.assign_ref('RC');
select app.setup_ops_table('public.payments', 'finance');

create table public.payment_allocations (
  id                uuid primary key default gen_random_uuid(),
  client_account_id uuid not null references public.client_accounts (id),
  payment_id        uuid not null,
  invoice_id        uuid not null,
  amount_paise      bigint not null check (amount_paise >= 0),
  tds_paise         bigint not null default 0 check (tds_paise >= 0),
  reversed_at       timestamptz,
  reversed_reason   text,
  created_at        timestamptz not null default now(),
  created_by        uuid,
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  foreign key (payment_id, client_account_id) references public.payments (id, client_account_id),
  foreign key (invoice_id, client_account_id) references public.invoices (id, client_account_id),
  check (amount_paise + tds_paise > 0)
);
create index payment_allocations_payment_idx on public.payment_allocations (payment_id);
create index payment_allocations_invoice_idx on public.payment_allocations (invoice_id);
select app.setup_ops_table('public.payment_allocations', 'finance');

create table public.write_offs (
  id                uuid primary key default gen_random_uuid(),
  client_account_id uuid not null references public.client_accounts (id),
  invoice_id        uuid not null,
  amount_paise      bigint not null check (amount_paise > 0),
  reason            text not null check (char_length(reason) >= 5),
  status            text not null default 'requested' check (status in ('requested', 'approved', 'rejected')),
  requested_by      uuid references public.staff (id),
  decided_by        uuid references public.staff (id),
  decided_at        timestamptz,
  decision_reason   text,
  created_at        timestamptz not null default now(),
  created_by        uuid,
  updated_at        timestamptz not null default now(),
  updated_by        uuid,
  foreign key (invoice_id, client_account_id) references public.invoices (id, client_account_id),
  check (status = 'requested' or decided_by is distinct from requested_by)
);
create unique index write_offs_one_open_idx on public.write_offs (invoice_id) where status = 'requested';
select app.setup_ops_table('public.write_offs', 'finance');

revoke insert, update, delete on public.payments, public.payment_allocations, public.write_offs from authenticated;

insert into public.settings (client_account_id, key, value, description)
select a.id, 'payment_reminder_days', '[-3, 0, 7, 15]'::jsonb,
  'Days from the due date on which a shipper is reminded on WhatsApp (minus = before). The last one also opens a follow-up task.'
from public.client_accounts a on conflict (client_account_id, key) do nothing;

-- ---------------------------------------------------------------------------
-- 2. Receiving, setting against invoices, taking off, bouncing.
-- ---------------------------------------------------------------------------
/** Sets part of a payment against an invoice: totals, journal, booking status. */
create or replace function app.allocate_payment(p_payment uuid, p_allocations jsonb, p_on date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.payments;
  v_a jsonb;
  v_i record;
  v_id uuid;
  v_amount bigint;
  v_tds bigint;
begin
  select * into v_p from public.payments where id = p_payment for update;
  for v_a in select * from jsonb_array_elements(coalesce(p_allocations, '[]'::jsonb)) loop
    v_amount := coalesce((v_a ->> 'amount_paise')::bigint, 0);
    v_tds := coalesce((v_a ->> 'tds_paise')::bigint, 0);
    if v_amount < 0 or v_tds < 0 or v_amount + v_tds = 0 then
      raise exception 'Enter an amount for each invoice you pick' using errcode = '23514';
    end if;
    select i.id, i.booking_id, i.invoice_number, i.shipper_id, r.id as receivable_id, r.outstanding_paise into v_i
    from public.invoices i join public.receivables r on r.invoice_id = i.id
    where i.id = (v_a ->> 'invoice_id')::uuid and i.client_account_id = v_p.client_account_id
      and i.kind = 'invoice' and i.status = 'issued'
    for update of r;
    if not found or v_i.shipper_id <> v_p.shipper_id then
      raise exception 'That invoice is not an open invoice of this shipper' using errcode = '23514';
    end if;
    if v_amount + v_tds > v_i.outstanding_paise then
      raise exception '% has only % left to pay', v_i.invoice_number, app.fmt_rupees(v_i.outstanding_paise) using errcode = '23514', hint = 'over_allocated';
    end if;
    if v_p.allocated_paise + v_amount > v_p.amount_paise then
      raise exception 'You are setting more against invoices than was received' using errcode = '23514', hint = 'over_allocated';
    end if;
    v_p.allocated_paise := v_p.allocated_paise + v_amount;
    insert into public.payment_allocations (client_account_id, payment_id, invoice_id, amount_paise, tds_paise)
    values (v_p.client_account_id, p_payment, v_i.id, v_amount, v_tds) returning id into v_id;
    update public.payments set allocated_paise = v_p.allocated_paise where id = p_payment;
    update public.receivables set received_paise = received_paise + v_amount, tds_paise = tds_paise + v_tds where id = v_i.receivable_id;
    -- From the shipper's account in general to this booking.
    perform app.post_journal(v_p.client_account_id, p_on, 'receipt', v_p.ref || ' against ' || v_i.invoice_number,
      'allocation:' || v_id, null, jsonb_build_array(
        jsonb_build_object('account', 'shipper_receivable', 'shipper', v_p.shipper_id, 'debit', v_amount),
        jsonb_build_object('account', 'tds_receivable', 'shipper', v_p.shipper_id, 'booking', v_i.booking_id, 'debit', v_tds),
        jsonb_build_object('account', 'shipper_receivable', 'shipper', v_p.shipper_id, 'booking', v_i.booking_id, 'credit', v_amount + v_tds)));
    if v_i.booking_id is not null then perform app.sync_finance_state(v_i.booking_id); end if;
  end loop;
end;
$$;

create or replace function app.reverse_allocation(p_allocation uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_a public.payment_allocations;
  v_p public.payments;
  v_i public.invoices;
begin
  select * into v_a from public.payment_allocations where id = p_allocation for update;
  select * into v_p from public.payments where id = v_a.payment_id for update;
  select * into v_i from public.invoices where id = v_a.invoice_id;
  if v_a.reversed_at is not null then return; end if;
  update public.payment_allocations set reversed_at = now(), reversed_reason = p_reason where id = p_allocation;
  update public.payments set allocated_paise = allocated_paise - v_a.amount_paise where id = v_p.id;
  update public.receivables set received_paise = received_paise - v_a.amount_paise, tds_paise = tds_paise - v_a.tds_paise
  where invoice_id = v_a.invoice_id;
  perform app.post_journal(v_a.client_account_id, app.today_ist(), 'receipt_reversed', v_p.ref || ' taken off ' || v_i.invoice_number,
    'allocation_reversed:' || p_allocation, null, jsonb_build_array(
      jsonb_build_object('account', 'shipper_receivable', 'shipper', v_p.shipper_id, 'booking', v_i.booking_id, 'debit', v_a.amount_paise + v_a.tds_paise),
      jsonb_build_object('account', 'tds_receivable', 'shipper', v_p.shipper_id, 'booking', v_i.booking_id, 'credit', v_a.tds_paise),
      jsonb_build_object('account', 'shipper_receivable', 'shipper', v_p.shipper_id, 'credit', v_a.amount_paise)));
  if v_i.booking_id is not null then perform app.sync_finance_state(v_i.booking_id); end if;
end;
$$;

/** p: client_account_id, shipper_id, received_on, mode, reference, amount_paise, note, notify, allocations. */
create or replace function public.ops_record_payment(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid := (p ->> 'client_account_id')::uuid;
  v_shipper uuid := (p ->> 'shipper_id')::uuid;
  v_on date := (p ->> 'received_on')::date;
  v_ref text := nullif(upper(regexp_replace(coalesce(p ->> 'reference', ''), '\s', '', 'g')), '');
  v_same text;
  v_p public.payments;
  v_booking uuid;
begin
  if not app.has_permission(v_account, 'finance.create') then
    raise exception 'Your role cannot record payments' using errcode = '42501';
  end if;
  if not exists (select 1 from public.shippers s where s.id = v_shipper and s.client_account_id = v_account) then
    raise exception 'Pick the shipper who paid' using errcode = '23514';
  end if;
  if v_on is null or v_on > app.today_ist() then
    raise exception 'The payment date cannot be in the future' using errcode = '23514';
  end if;
  if coalesce((p ->> 'amount_paise')::bigint, 0) <= 0 then
    raise exception 'Enter the amount received' using errcode = '23514';
  end if;
  if p ->> 'mode' <> 'cash' and char_length(coalesce(v_ref, '')) < 4 then
    raise exception 'Enter the UTR, UPI or cheque number' using errcode = '23514';
  end if;
  select x.ref into v_same from public.payments x
  where x.client_account_id = v_account and x.status = 'received' and lower(x.reference) = lower(v_ref);
  if found then
    raise exception 'This reference is already recorded as %', v_same using errcode = '23514', hint = 'duplicate_reference';
  end if;
  perform app.assert_open_period(v_account, v_on);
  perform set_config('app.reason', 'Payment recorded', true);
  insert into public.payments (client_account_id, shipper_id, received_on, mode, reference, amount_paise, note, recorded_by)
  values (v_account, v_shipper, v_on, p ->> 'mode', v_ref, (p ->> 'amount_paise')::bigint,
    nullif(btrim(p ->> 'note'), ''), app.my_staff_id(v_account))
  returning * into v_p;
  perform app.post_journal(v_account, v_on, 'receipt', v_p.ref || ' ' || v_p.mode || coalesce(' ' || v_ref, ''), 'payment:' || v_p.id, null,
    jsonb_build_array(jsonb_build_object('account', 'bank', 'debit', v_p.amount_paise),
      jsonb_build_object('account', 'shipper_receivable', 'shipper', v_shipper, 'credit', v_p.amount_paise)));
  perform app.allocate_payment(v_p.id, p -> 'allocations', v_on);
  if coalesce((p ->> 'notify')::boolean, false) then
    select i.booking_id into v_booking from public.payment_allocations a join public.invoices i on i.id = a.invoice_id
    where a.payment_id = v_p.id and i.booking_id is not null limit 1;
    if v_booking is not null then
      perform app.queue_shipper_message(v_booking, 'payment_receipt', 'Receipt ' || v_p.ref, app.my_staff_id(v_account));
    end if;
  end if;
  return jsonb_build_object('id', v_p.id, 'ref', v_p.ref);
end;
$$;

/** Sets money that is on account against invoices. */
create or replace function public.ops_allocate_payment(p_payment uuid, p_allocations jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.payments;
begin
  select * into v_p from public.payments where id = p_payment;
  if not found or not app.has_permission(v_p.client_account_id, 'finance.create') then
    raise exception 'Payment not found or your role cannot use it' using errcode = '42501';
  end if;
  if v_p.status <> 'received' then
    raise exception 'This payment bounced' using errcode = '23514', hint = 'invalid_state';
  end if;
  perform set_config('app.reason', 'Payment set against invoices', true);
  perform app.allocate_payment(p_payment, p_allocations, app.today_ist());
end;
$$;

/** Takes a payment off an invoice; the money stays on the shipper's account. */
create or replace function public.ops_unallocate_payment(p_allocation uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid := (select a.client_account_id from public.payment_allocations a where a.id = p_allocation);
begin
  if v_account is null or not app.has_permission(v_account, 'finance.edit') then
    raise exception 'Payment not found or your role cannot change it' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  perform app.reverse_allocation(p_allocation, btrim(p_reason));
end;
$$;

/** The bank sent it back, or it was recorded by mistake. */
create or replace function public.ops_bounce_payment(p_payment uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.payments;
  r record;
begin
  select * into v_p from public.payments where id = p_payment for update;
  if not found or not app.has_permission(v_p.client_account_id, 'finance.edit') then
    raise exception 'Payment not found or your role cannot change it' using errcode = '42501';
  end if;
  if v_p.status <> 'received' then
    raise exception 'Already marked as bounced' using errcode = '23514', hint = 'invalid_state';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  for r in select a.id from public.payment_allocations a where a.payment_id = p_payment and a.reversed_at is null loop
    perform app.reverse_allocation(r.id, btrim(p_reason));
  end loop;
  update public.payments set status = 'bounced', status_reason = btrim(p_reason) where id = p_payment;
  perform app.post_journal(v_p.client_account_id, app.today_ist(), 'receipt_reversed', v_p.ref || ' bounced', 'payment_bounced:' || p_payment, null,
    jsonb_build_array(jsonb_build_object('account', 'shipper_receivable', 'shipper', v_p.shipper_id, 'debit', v_p.amount_paise),
      jsonb_build_object('account', 'bank', 'credit', v_p.amount_paise)));
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Write-offs.
-- ---------------------------------------------------------------------------
create or replace function public.ops_request_write_off(p_invoice uuid, p_amount_paise bigint, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r record;
  v_id uuid;
begin
  select r.client_account_id, r.outstanding_paise into v_r from public.receivables r where r.invoice_id = p_invoice;
  if not found or not app.has_permission(v_r.client_account_id, 'finance.create') then
    raise exception 'Invoice not found or your role cannot write it off' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  if p_amount_paise <= 0 or p_amount_paise > v_r.outstanding_paise then
    raise exception 'Write off at most what is unpaid (%)', app.fmt_rupees(v_r.outstanding_paise) using errcode = '23514';
  end if;
  if exists (select 1 from public.write_offs w where w.invoice_id = p_invoice and w.status = 'requested') then
    raise exception 'A write-off for this invoice is already waiting for approval' using errcode = '23514';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  insert into public.write_offs (client_account_id, invoice_id, amount_paise, reason, requested_by)
  values (v_r.client_account_id, p_invoice, p_amount_paise, btrim(p_reason), app.my_staff_id(v_r.client_account_id))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.ops_decide_write_off(p_id uuid, p_approve boolean, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_w public.write_offs;
  v_i public.invoices;
begin
  select * into v_w from public.write_offs where id = p_id for update;
  if not found or not app.has_permission(v_w.client_account_id, 'finance.approve') then
    raise exception 'Write-off not found or you cannot approve it' using errcode = '42501';
  end if;
  if v_w.status <> 'requested' then
    raise exception 'Already %', v_w.status using errcode = '23514', hint = 'invalid_state';
  end if;
  if v_w.requested_by = app.my_staff_id(v_w.client_account_id) then
    raise exception 'Someone else must approve what you prepared' using errcode = '23514', hint = 'maker_checker';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  if p_approve then
    if v_w.amount_paise > (select r.outstanding_paise from public.receivables r where r.invoice_id = v_w.invoice_id for update) then
      raise exception 'A payment came in since. Reject this write-off and ask for a smaller one' using errcode = '23514';
    end if;
    select * into v_i from public.invoices where id = v_w.invoice_id;
    update public.receivables set written_off_paise = written_off_paise + v_w.amount_paise where invoice_id = v_w.invoice_id;
    perform app.post_journal(v_w.client_account_id, app.today_ist(), 'write_off', 'Written off ' || v_i.invoice_number, 'write_off:' || p_id,
      v_i.booking_id, jsonb_build_array(jsonb_build_object('account', 'bad_debts', 'debit', v_w.amount_paise),
        jsonb_build_object('account', 'shipper_receivable', 'shipper', v_i.shipper_id, 'credit', v_w.amount_paise)));
  end if;
  update public.write_offs set status = case when p_approve then 'approved' else 'rejected' end, decided_at = now(),
    decided_by = app.my_staff_id(v_w.client_account_id), decision_reason = btrim(p_reason) where id = p_id;
  if p_approve and v_i.booking_id is not null then perform app.sync_finance_state(v_i.booking_id); end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Reading.
-- ---------------------------------------------------------------------------
/** What a shipper really owes: unpaid invoices less money on account. */
create or replace function app.shipper_outstanding(p_shipper uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select (coalesce((select sum(r.outstanding_paise) from public.receivables r where r.shipper_id = p_shipper), 0)
    - coalesce((select sum(p.unallocated_paise) from public.payments p where p.shipper_id = p_shipper and p.status = 'received'), 0))::bigint
$$;

/** Ageing per shipper by days past the due date, and the write-offs waiting for approval. */
create or replace function public.ops_receivables(p_account uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission(p_account, 'finance.view') then
    raise exception 'Your role cannot see finance' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'ageing', coalesce((select jsonb_agg(to_jsonb(q) order by q.total_paise desc, q.shipper) from (
      select s.id as shipper_id, s.name as shipper, s.ref, s.status, s.credit_limit_paise,
        coalesce(o.not_due, 0) as not_due_paise, coalesce(o.d0, 0) as d0_15_paise, coalesce(o.d16, 0) as d16_30_paise,
        coalesce(o.d31, 0) as d31_60_paise, coalesce(o.d61, 0) as over60_paise, coalesce(p.on_account, 0) as on_account_paise,
        coalesce(o.total, 0) - coalesce(p.on_account, 0) as total_paise
      from public.shippers s
      left join (select r.shipper_id, sum(r.outstanding_paise) as total,
          sum(r.outstanding_paise) filter (where coalesce(r.due_on, app.today_ist()) > app.today_ist()) as not_due,
          sum(r.outstanding_paise) filter (where app.today_ist() - coalesce(r.due_on, app.today_ist()) between 0 and 15) as d0,
          sum(r.outstanding_paise) filter (where app.today_ist() - r.due_on between 16 and 30) as d16,
          sum(r.outstanding_paise) filter (where app.today_ist() - r.due_on between 31 and 60) as d31,
          sum(r.outstanding_paise) filter (where app.today_ist() - r.due_on > 60) as d61
        from public.receivables r where r.client_account_id = p_account and r.outstanding_paise > 0 group by r.shipper_id) o on o.shipper_id = s.id
      left join (select x.shipper_id, sum(x.unallocated_paise) as on_account from public.payments x
        where x.client_account_id = p_account and x.status = 'received' group by x.shipper_id having sum(x.unallocated_paise) > 0) p on p.shipper_id = s.id
      where s.client_account_id = p_account and (o.total > 0 or p.on_account > 0)) q), '[]'::jsonb),
    'write_offs', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'invoice_id', w.invoice_id, 'number', i.invoice_number,
        'shipper', s.name, 'amount_paise', w.amount_paise, 'reason', w.reason, 'requested_by', w.requested_by,
        'requested_by_name', st.full_name) order by w.created_at)
      from public.write_offs w join public.invoices i on i.id = w.invoice_id join public.shippers s on s.id = i.shipper_id
      left join public.staff st on st.id = w.requested_by
      where w.client_account_id = p_account and w.status = 'requested'), '[]'::jsonb));
end;
$$;

/** One shipper: open invoices, payments, and the statement straight from the journal. */
create or replace function public.ops_shipper_account(p_shipper uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_s public.shippers;
begin
  select * into v_s from public.shippers where id = p_shipper;
  if not found or not app.has_permission(v_s.client_account_id, 'finance.view') then
    raise exception 'Shipper not found or your role cannot see finance' using errcode = '42501';
  end if;
  return jsonb_build_object('shipper_id', v_s.id, 'shipper', v_s.name, 'ref', v_s.ref, 'status', v_s.status,
    'credit_limit_paise', v_s.credit_limit_paise, 'outstanding_paise', app.shipper_outstanding(p_shipper),
    'open_invoices', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'number', i.invoice_number, 'booking_id', i.booking_id,
        'invoice_date', i.invoice_date, 'due_on', r.due_on, 'overdue_days', greatest(app.today_ist() - r.due_on, 0),
        'amount_paise', r.amount_paise, 'outstanding_paise', r.outstanding_paise) order by r.due_on nulls last, i.invoice_number)
      from public.receivables r join public.invoices i on i.id = r.invoice_id
      where r.shipper_id = p_shipper and r.outstanding_paise > 0), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(q) order by q.received_on desc, q.ref desc) from (
      select p.id, p.ref, p.received_on, p.mode, p.reference, p.amount_paise, p.unallocated_paise, p.status, p.status_reason, p.note,
        coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'number', i.invoice_number, 'amount_paise', a.amount_paise, 'tds_paise', a.tds_paise) order by a.created_at)
          from public.payment_allocations a join public.invoices i on i.id = a.invoice_id
          where a.payment_id = p.id and a.reversed_at is null), '[]'::jsonb) as allocations
      from public.payments p where p.shipper_id = p_shipper order by p.received_on desc limit 100) q), '[]'::jsonb),
    'statement', coalesce((select jsonb_agg(to_jsonb(q) order by q.entry_date, q.created_at) from (
      select e.entry_date, e.created_at, e.kind, e.memo, sum(l.debit_paise - l.credit_paise) as amount_paise
      from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
      where l.shipper_id = p_shipper and l.account = 'shipper_receivable'
      group by e.id, e.entry_date, e.created_at, e.kind, e.memo having sum(l.debit_paise - l.credit_paise) <> 0) q), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Reminders.
-- ---------------------------------------------------------------------------
create or replace function app.run_payment_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_days integer[];
  v_late integer;
  v_sent integer := 0;
begin
  perform set_config('app.reason', 'Payment reminder (automatic)', true);
  for r in
    select i.id, i.client_account_id, i.booking_id, i.invoice_number, rc.due_on, s.name as shipper
    from public.receivables rc join public.invoices i on i.id = rc.invoice_id join public.shippers s on s.id = i.shipper_id
    where rc.outstanding_paise > 0 and rc.due_on is not null and i.booking_id is not null and i.status = 'issued'
  loop
    select array_agg(d::integer order by d::integer) into v_days
    from jsonb_array_elements_text(app.setting_json(r.client_account_id, 'payment_reminder_days', '[-3, 0, 7, 15]')) d;
    v_late := app.today_ist() - r.due_on;
    if v_late = any (v_days) and not exists (
      select 1 from public.interactions x where x.booking_id = r.booking_id and x.template_key = 'payment_reminder'
        and x.summary = 'Reminder ' || r.invoice_number and (x.created_at at time zone 'Asia/Kolkata')::date = app.today_ist()) then
      perform app.queue_shipper_message(r.booking_id, 'payment_reminder', 'Reminder ' || r.invoice_number, null);
      v_sent := v_sent + 1;
    end if;
    -- From the last reminder on, a person has to call. One task per invoice.
    if v_late >= v_days[array_upper(v_days, 1)] and not exists (
      select 1 from public.tasks t where t.kind = 'payment_follow_up' and t.related_type = 'invoices' and t.related_id = r.id) then
      insert into public.tasks (client_account_id, kind, title, related_type, related_id, priority, due_at)
      values (r.client_account_id, 'payment_follow_up', 'Call ' || r.shipper || ': ' || r.invoice_number || ' is ' || v_late || ' days overdue',
        'invoices', r.id, 'high', now() + interval '8 hours');
    end if;
  end loop;
  return v_sent;
end;
$$;

insert into public.message_templates (client_account_id, key, channel, language, body, variables, status)
select a.id, t.key, 'whatsapp', t.lang, t.body, t.vars, 'draft'
from public.client_accounts a
cross join (values
  ('payment_reminder', 'en', 'Hello {{name}}, Rs {{amount}} is due on {{due_on}} for invoice {{number}} (booking {{ref}}). If you have already paid, please share the payment reference.', array['name', 'amount', 'due_on', 'number', 'ref']),
  ('payment_reminder', 'hi', 'नमस्ते {{name}}, इनवॉइस {{number}} (बुकिंग {{ref}}) के Rs {{amount}} की देय तिथि {{due_on}} है। यदि आपने भुगतान कर दिया है, तो कृपया भुगतान संदर्भ भेजें।', array['name', 'number', 'ref', 'amount', 'due_on']),
  ('payment_reminder', 'ta', 'வணக்கம் {{name}}, இன்வாய்ஸ் {{number}} (முன்பதிவு {{ref}}) க்கு Rs {{amount}} செலுத்த வேண்டிய தேதி {{due_on}}. ஏற்கனவே செலுத்தியிருந்தால், பணப்பரிவர்த்தனை எண்ணைப் பகிரவும்.', array['name', 'number', 'ref', 'amount', 'due_on']),
  ('payment_receipt', 'en', 'Thank you {{name}}. We received Rs {{amount}} (reference {{reference}}). Our receipt number is {{receipt}}.', array['name', 'amount', 'reference', 'receipt']),
  ('payment_receipt', 'hi', 'धन्यवाद {{name}}। हमें Rs {{amount}} मिले (संदर्भ {{reference}})। हमारा रसीद नंबर {{receipt}} है।', array['name', 'amount', 'reference', 'receipt']),
  ('payment_receipt', 'ta', 'நன்றி {{name}}. Rs {{amount}} பெறப்பட்டது (குறிப்பு {{reference}}). எங்கள் ரசீது எண் {{receipt}} ஆகும்.', array['name', 'amount', 'reference', 'receipt'])
) as t (key, lang, body, vars)
on conflict (client_account_id, key, channel, language) do nothing;

insert into public.notification_rules (client_account_id, template_key, party_type, channels, urgent)
select a.id, k.key, 'shipper', 'whatsapp', false from public.client_accounts a
cross join (values ('payment_reminder'), ('payment_receipt')) k (key);

select app.patch_function('app.message_variables(public.interactions)', '    when ''invoice_sent'' then', $x$    when 'payment_reminder' then
      return (select jsonb_build_object('name', coalesce(i.buyer ->> 'name', 'there'), 'number', i.invoice_number,
          'ref', v_b.ref, 'amount', app.fmt_rupees(r.outstanding_paise), 'due_on', to_char(r.due_on, 'DD Mon YYYY'))
        from public.invoices i join public.receivables r on r.invoice_id = i.id
        where i.client_account_id = p_row.client_account_id and i.invoice_number = substring(v_text from 'Reminder (\S+)'));
    when 'payment_receipt' then
      return (select jsonb_build_object('name', s.name, 'amount', app.fmt_rupees(x.amount_paise),
          'reference', coalesce(x.reference, x.mode), 'receipt', x.ref)
        from public.payments x join public.shippers s on s.id = x.shipper_id
        where x.client_account_id = p_row.client_account_id and x.ref = substring(v_text from 'Receipt (\S+)'));
    when 'invoice_sent' then$x$);

-- 04:00 UTC = 09:30 IST.
select cron.schedule('ops-payment-reminders', '0 4 * * *', 'select app.run_payment_reminders()');

-- ---------------------------------------------------------------------------
-- 6. Credit control.
-- ---------------------------------------------------------------------------
/** Refuses a new booking for a shipper on hold or over the limit, unless an approver gives a reason. */
create or replace function app.assert_credit(p_account uuid, p_shipper uuid, p_new_paise bigint, p_reason text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_s public.shippers;
  v_owed bigint := app.shipper_outstanding(p_shipper);
  v_why text;
begin
  select * into v_s from public.shippers where id = p_shipper and client_account_id = p_account;
  -- A limit of 0 means "not set".
  v_why := case
    when v_s.status = 'credit_hold' then v_s.name || ' is on credit hold'
    when v_s.credit_limit_paise > 0 and v_owed + p_new_paise > v_s.credit_limit_paise then
      v_s.name || ' would owe ' || app.fmt_rupees(v_owed + p_new_paise) || ', over the limit of ' || app.fmt_rupees(v_s.credit_limit_paise) end;
  if v_why is null then return; end if;
  if not app.has_permission(p_account, 'bookings.approve') then
    raise exception '%. Ask a team lead to confirm this booking', v_why using errcode = '23514', hint = 'credit_blocked';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception '%. Give a reason to book anyway', v_why using errcode = 'P0001', hint = 'reason_required';
  end if;
end;
$$;

select app.patch_function('public.ops_create_booking(jsonb)',
  'perform set_config(''app.reason'', ''Booking confirmed ('' || (p ->> ''confirmed_via'') || '')'', true);',
  $x$perform app.assert_credit(v_account, v_shipper, v_fare * v_qty, p ->> 'credit_reason');
  perform set_config('app.reason', 'Booking confirmed (' || (p ->> 'confirmed_via') || ')'
    || coalesce('; credit override: ' || nullif(btrim(p ->> 'credit_reason'), ''), ''), true);$x$);

-- Dues were the full value of every issued invoice, paid or not.
select app.patch_function('public.ops_shipper_context(uuid)', $x$coalesce((select sum(i.total_paise) from public.invoices i
                            where i.shipper_id = v_s.id and i.status = 'issued'), 0)$x$, 'greatest(app.shipper_outstanding(v_s.id), 0)');

revoke all on function app.allocate_payment(uuid, jsonb, date), app.reverse_allocation(uuid, text), app.shipper_outstanding(uuid),
  app.run_payment_reminders(), app.assert_credit(uuid, uuid, bigint, text) from public, anon, authenticated;
revoke all on function public.ops_record_payment(jsonb), public.ops_allocate_payment(uuid, jsonb), public.ops_unallocate_payment(uuid, text),
  public.ops_bounce_payment(uuid, text), public.ops_request_write_off(uuid, bigint, text), public.ops_decide_write_off(uuid, boolean, text),
  public.ops_receivables(uuid), public.ops_shipper_account(uuid) from public, anon;
grant execute on function public.ops_record_payment(jsonb), public.ops_allocate_payment(uuid, jsonb), public.ops_unallocate_payment(uuid, text),
  public.ops_bounce_payment(uuid, text), public.ops_request_write_off(uuid, bigint, text), public.ops_decide_write_off(uuid, boolean, text),
  public.ops_receivables(uuid), public.ops_shipper_account(uuid) to authenticated;
