-- Phase 9 F2: GST invoices and credit notes.
--
-- 1. An issued invoice is final: numbered, taxed, posted to the journal and
--    never changed. A mistake is corrected by a credit note.
-- 2. One gapless series per account, document and financial year
--    (TB/26-27/00001). The counter row is locked, so two people issuing at
--    once get consecutive numbers.
-- 3. Tax follows gst_rules: forward charge splits into CGST+SGST inside the
--    seller's state and IGST outside it; reverse charge shows no tax.
-- 4. Credit notes are prepared by one person and approved by another.
-- 5. The PDF is drawn by the invoice-pdf function from the stored copy of the
--    seller and buyer, into a private bucket.
-- Rollback: supabase/rollbacks/20261216090100_ops_invoices.down.sql

select set_config('app.reason', 'Phase 9 invoices (migration)', true);

-- ---------------------------------------------------------------------------
-- 1. States, counters, columns.
-- ---------------------------------------------------------------------------
create table public.gst_states (code text primary key check (code ~ '^[0-9]{2}$'), name text not null);
insert into public.gst_states (code, name) values
  ('01', 'Jammu and Kashmir'), ('02', 'Himachal Pradesh'), ('03', 'Punjab'), ('04', 'Chandigarh'), ('05', 'Uttarakhand'),
  ('06', 'Haryana'), ('07', 'Delhi'), ('08', 'Rajasthan'), ('09', 'Uttar Pradesh'), ('10', 'Bihar'), ('11', 'Sikkim'),
  ('12', 'Arunachal Pradesh'), ('13', 'Nagaland'), ('14', 'Manipur'), ('15', 'Mizoram'), ('16', 'Tripura'), ('17', 'Meghalaya'),
  ('18', 'Assam'), ('19', 'West Bengal'), ('20', 'Jharkhand'), ('21', 'Odisha'), ('22', 'Chhattisgarh'), ('23', 'Madhya Pradesh'),
  ('24', 'Gujarat'), ('26', 'Dadra and Nagar Haveli and Daman and Diu'), ('27', 'Maharashtra'), ('29', 'Karnataka'), ('30', 'Goa'),
  ('31', 'Lakshadweep'), ('32', 'Kerala'), ('33', 'Tamil Nadu'), ('34', 'Puducherry'), ('35', 'Andaman and Nicobar Islands'),
  ('36', 'Telangana'), ('37', 'Andhra Pradesh'), ('38', 'Ladakh'), ('97', 'Other Territory');
alter table public.gst_states enable row level security;
revoke all on public.gst_states from anon, authenticated;
grant select on public.gst_states to authenticated;
grant all on public.gst_states to service_role;
create policy "staff read gst states" on public.gst_states for select to authenticated using (true);

create table app.document_counters (
  client_account_id uuid not null references public.client_accounts (id),
  kind              text not null check (kind in ('invoice', 'credit_note')),
  fin_year          text not null check (fin_year ~ '^[0-9]{2}-[0-9]{2}$'),
  last_value        integer not null check (last_value > 0),
  primary key (client_account_id, kind, fin_year)
);
alter table app.document_counters enable row level security;
revoke all on app.document_counters from public, anon, authenticated;

alter table public.invoices
  add column kind text not null default 'invoice' check (kind in ('invoice', 'credit_note')),
  add column original_id uuid,
  add column tax_mode text check (tax_mode in ('forward', 'reverse')),
  add column place_code text references public.gst_states (code),
  add column round_off_paise bigint not null default 0 check (round_off_paise between -50 and 50),
  add column seller jsonb,
  add column buyer jsonb,
  add column reason text,
  add column requested_by uuid references public.staff (id),
  add column issued_by uuid references public.staff (id),
  add column issued_at timestamptz,
  add column decision_reason text,
  add column pdf_path text,
  add foreign key (original_id, client_account_id) references public.invoices (id, client_account_id),
  add check (kind = 'invoice' or original_id is not null),
  -- Maker-checker for credit notes.
  add check (kind = 'invoice' or status <> 'issued' or issued_by is distinct from requested_by);
alter table public.invoices alter column total_paise
  set expression as (subtotal_paise + cgst_paise + sgst_paise + igst_paise + round_off_paise);
grant select (kind, original_id, tax_mode, place_code, round_off_paise, seller, buyer, reason, requested_by, issued_by,
  issued_at, decision_reason, pdf_path) on public.invoices to authenticated;
create index invoices_original_idx on public.invoices (original_id) where original_id is not null;
create index invoices_booking_idx on public.invoices (booking_id) where booking_id is not null;

alter table public.invoice_lines
  drop constraint invoice_lines_rate_paise_check,
  drop constraint invoice_lines_amount_paise_check,
  drop constraint invoice_lines_source_check,
  add check (source in ('rate_card', 'agent', 'dispute', 'extra', 'charge', 'deduction', 'credit')),
  add check ((amount_paise >= 0 and rate_paise >= 0) or source = 'deduction');
create index invoice_lines_invoice_idx on public.invoice_lines (invoice_id);

alter table public.receivables
  add column credited_paise bigint not null default 0 check (credited_paise >= 0),
  add column written_off_paise bigint not null default 0 check (written_off_paise >= 0),
  drop constraint receivables_status_check,
  add check (status in ('open', 'part_paid', 'paid', 'written_off', 'credited')),
  add constraint receivables_not_over check (received_paise + tds_paise + credited_paise + written_off_paise <= amount_paise);
alter table public.receivables add column outstanding_paise bigint
  generated always as (amount_paise - received_paise - tds_paise - credited_paise - written_off_paise) stored;
grant select (credited_paise, written_off_paise, outstanding_paise) on public.receivables to authenticated;
create unique index receivables_invoice_idx on public.receivables (invoice_id) where invoice_id is not null;
create index receivables_open_idx on public.receivables (client_account_id, shipper_id) where outstanding_paise > 0;

/** The status always follows the amounts. */
create or replace function app.receivables_status()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_left bigint := new.amount_paise - new.received_paise - new.tds_paise - new.credited_paise - new.written_off_paise;
begin
  new.status := case
    when v_left > 0 and new.received_paise + new.tds_paise > 0 then 'part_paid'
    when v_left > 0 then 'open'
    when new.credited_paise = new.amount_paise then 'credited'
    when new.written_off_paise > 0 then 'written_off'
    else 'paid' end;
  return new;
end;
$$;
create trigger receivables_status before insert or update on public.receivables
  for each row execute function app.receivables_status();

-- ---------------------------------------------------------------------------
-- 2. Issued documents are final.
-- ---------------------------------------------------------------------------
create or replace function app.invoices_are_final()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  -- total_paise is generated, so a BEFORE trigger sees it empty.
  v_free constant text[] := array['shipper_id', 'status', 'pdf_path', 'pdf_attachment_id', 'total_paise', 'updated_at', 'updated_by'];
begin
  if tg_op = 'DELETE' then
    if old.status = 'draft' then return old; end if;
  elsif old.status = 'draft' or (old.status <> 'cancelled' and new.status in ('issued', 'credit_noted')
        and (to_jsonb(new) - v_free) = (to_jsonb(old) - v_free)) then
    return new;
  end if;
  raise exception 'An issued invoice is never changed; raise a credit note' using errcode = '23514', hint = 'invoice_final';
end;
$$;

create or replace function app.invoice_lines_are_final()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Lines are written with the draft, before the same function issues it.
  if (select i.status from public.invoices i where i.id = case when tg_op = 'DELETE' then old.invoice_id else new.invoice_id end)
     is distinct from 'draft' then
    raise exception 'An issued invoice is never changed; raise a credit note' using errcode = '23514', hint = 'invoice_final';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Numbers and tax.
-- ---------------------------------------------------------------------------
/** '26-27' for any day from 1 April 2026 to 31 March 2027. */
create or replace function app.fin_year(p_on date)
returns text
language sql
stable
set search_path = ''
as $$
  select to_char(p_on - interval '3 months', 'YY') || '-' || to_char(p_on + interval '9 months', 'YY')
$$;

/** The next number in a series. The counter row stays locked until commit, so there are no gaps. */
create or replace function app.next_document_number(p_account uuid, p_kind text, p_on date)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prefix text := app.setting_json(p_account, 'invoice_series', '{"invoice": "TB", "credit_note": "TBC"}') ->> p_kind;
  v_year text := app.fin_year(p_on);
  v_value integer;
begin
  if v_prefix is null or v_prefix !~ '^[A-Z0-9]{1,4}$' then
    raise exception 'Invoice series prefix must be 1 to 4 capital letters or digits (Settings)' using errcode = '23514';
  end if;
  insert into app.document_counters as c (client_account_id, kind, fin_year, last_value) values (p_account, p_kind, v_year, 1)
  on conflict (client_account_id, kind, fin_year) do update set last_value = c.last_value + 1
  returning c.last_value into v_value;
  -- 16 characters at most, the GST limit: TBXX/26-27/99999.
  return v_prefix || '/' || v_year || '/' || lpad(v_value::text, 5, '0');
end;
$$;

/** Tax of one taxable amount. Each half is rounded to the paisa. */
create or replace function app.gst_split(p_amount bigint, p_rate numeric, p_intra boolean, p_mode text)
returns table (cgst bigint, sgst bigint, igst bigint)
language sql
immutable
set search_path = ''
as $$
  select (case when p_mode = 'forward' and p_intra then round(p_amount * p_rate / 200) else 0 end)::bigint,
    (case when p_mode = 'forward' and p_intra then round(p_amount * p_rate / 200) else 0 end)::bigint,
    (case when p_mode = 'forward' and not p_intra then round(p_amount * p_rate / 100) else 0 end)::bigint
$$;

/**
 * Works out an invoice without saving it. p_extras: [{"kind", "description", "amount_paise"}], where
 * kind is detention, loading, unloading, toll, other or deduction (a deduction is taken off).
 */
create or replace function app.build_invoice(p_booking uuid, p_extras jsonb, p_place text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_s public.shippers;
  v_r record;
  v_seller jsonb;
  v_rules jsonb;
  v_rate numeric;
  v_mode text;
  v_buyer jsonb;
  v_gstin text;
  v_place text;
  v_lines jsonb := '[]'::jsonb;
  v_first jsonb;
  v_x jsonb;
  v_amount bigint;
  v_sub bigint := 0; v_c bigint := 0; v_sg bigint := 0; v_i bigint := 0;
  v_t record;
  v_total bigint; v_round bigint;
  v_warn text[] := '{}';
begin
  select * into v_b from public.bookings where id = p_booking;
  select * into v_s from public.shippers where id = v_b.shipper_id;
  select * into v_r from app.booking_route(p_booking);
  v_seller := app.setting_json(v_b.client_account_id, 'gst_details', '{}');
  v_rules := app.setting_json(v_b.client_account_id, 'gst_rules', '{}');
  v_mode := v_rules ->> 'mode';
  v_rate := (v_rules ->> 'rate_pct')::numeric;
  if not coalesce(app.is_valid_gstin(v_seller ->> 'gstin'), false) or coalesce(v_mode, '') not in ('forward', 'reverse')
     or v_rate is null then
    raise exception 'Fill in GST details and GST rules first (Settings)' using errcode = '23514';
  end if;

  v_gstin := coalesce(nullif(v_b.billing_entity ->> 'gstin', ''), v_s.gstin);
  v_buyer := jsonb_build_object(
    'name', coalesce(nullif(v_b.billing_entity ->> 'name', ''), v_s.legal_name, v_s.name),
    'gstin', v_gstin,
    'address', coalesce(nullif(v_b.billing_entity ->> 'address', ''),
      case when jsonb_typeof(v_s.billing_address) = 'string' then v_s.billing_address #>> '{}'
        when jsonb_typeof(v_s.billing_address) = 'object' then
          (select string_agg(e.value, ', ') from jsonb_each_text(v_s.billing_address) e where e.value <> '') end));
  -- A registered buyer's state decides. Without a GSTIN, finance says where the goods were handed over.
  v_place := coalesce(left(v_gstin, 2), nullif(p_place, ''));
  if v_place is null then
    v_warn := v_warn || 'Pick the place of supply: this shipper has no GSTIN'::text;
  elsif not exists (select 1 from public.gst_states g where g.code = v_place) then
    raise exception 'Unknown state code %', v_place using errcode = '23514';
  end if;
  if v_buyer ->> 'address' is null then
    v_warn := v_warn || 'No billing address on file for this shipper'::text;
  end if;

  if v_b.status = 'cancelled' then
    v_first := jsonb_build_object('source', 'charge', 'amount_paise', coalesce(v_b.cancellation_charge_paise, 0),
      'description', 'Cancellation charge, booking ' || v_b.ref);
  else
    v_first := jsonb_build_object('source', 'rate_card', 'amount_paise', v_b.shipper_fare_paise,
      'description', 'Freight ' || coalesce(v_r.from_city, '?') || ' to ' || coalesce(v_r.to_city, '?') || ', booking ' || v_b.ref);
  end if;
  for v_x in
    select v_first
    union all
    select jsonb_build_object('source', case when e ->> 'kind' = 'deduction' then 'deduction' else 'extra' end,
      'kind', e ->> 'kind', 'amount_paise', e -> 'amount_paise', 'description', btrim(coalesce(e ->> 'description', '')))
    from jsonb_array_elements(coalesce(p_extras, '[]'::jsonb)) e
  loop
    v_amount := (v_x ->> 'amount_paise')::bigint;
    if v_x ? 'kind' and (coalesce(v_x ->> 'kind', '') not in ('detention', 'loading', 'unloading', 'toll', 'other', 'deduction')
       or char_length(v_x ->> 'description') < 5 or coalesce(v_amount, 0) <= 0) then
      raise exception 'Every extra and deduction needs an amount and a reason (at least 5 letters)' using errcode = '23514';
    end if;
    if v_x ->> 'source' = 'deduction' then v_amount := -v_amount; end if;
    select * into v_t from app.gst_split(v_amount, v_rate, v_place = left(v_seller ->> 'gstin', 2), v_mode);
    v_sub := v_sub + v_amount; v_c := v_c + v_t.cgst; v_sg := v_sg + v_t.sgst; v_i := v_i + v_t.igst;
    v_lines := v_lines || jsonb_build_object('source', v_x ->> 'source', 'description', v_x ->> 'description',
      'sac', v_rules ->> 'sac', 'amount_paise', v_amount, 'rate_pct', v_rate);
  end loop;
  if v_sub <= 0 then
    raise exception 'Nothing to invoice: the total would be zero or less' using errcode = '23514';
  end if;
  v_total := v_sub + v_c + v_sg + v_i;
  v_round := round(v_total::numeric / 100) * 100 - v_total;
  return jsonb_build_object(
    'booking_id', v_b.id, 'booking_ref', v_b.ref, 'shipper_id', v_b.shipper_id,
    'seller', v_seller, 'buyer', v_buyer, 'mode', v_mode, 'rate_pct', v_rate,
    'place_code', v_place, 'place_name', (select g.name from public.gst_states g where g.code = v_place),
    'lines', v_lines, 'subtotal_paise', v_sub, 'cgst_paise', v_c, 'sgst_paise', v_sg, 'igst_paise', v_i,
    'round_off_paise', v_round, 'total_paise', v_total + v_round,
    'due_on', app.today_ist() + coalesce(nullif(v_b.payment_terms_days, 0), v_s.credit_terms_days, 0),
    'detention_minutes', coalesce((select tr.detention_pickup_minutes + tr.detention_drop_minutes
      from public.trips tr where tr.booking_id = p_booking), 0),
    'warnings', to_jsonb(v_warn));
end;
$$;

create or replace function app.assert_invoiceable(p_booking uuid, p_permission text)
returns public.bookings
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
begin
  select * into v_b from public.bookings where id = p_booking;
  if not found or not app.has_permission(v_b.client_account_id, p_permission) then
    raise exception 'Booking not found or your role cannot invoice' using errcode = '42501';
  end if;
  if not (v_b.status in ('pod_verified', 'invoiced', 'paid', 'settled')
          or (v_b.status = 'cancelled' and coalesce(v_b.cancellation_charge_paise, 0) > 0)) then
    raise exception 'Invoice after the POD is verified' using errcode = '23514', hint = 'invalid_state';
  end if;
  if exists (select 1 from public.invoices i where i.booking_id = p_booking and i.kind = 'invoice' and i.status = 'issued') then
    raise exception 'This booking already has an invoice' using errcode = '23514', hint = 'already_invoiced';
  end if;
  return v_b;
end;
$$;

create or replace function public.ops_invoice_preview(p_booking uuid, p_extras jsonb default '[]', p_place text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_b public.bookings := app.assert_invoiceable(p_booking, 'finance.view');
begin
  return app.build_invoice(p_booking, p_extras, p_place) || jsonb_build_object('ready', app.finance_ready(v_b.client_account_id));
end;
$$;

/** Issues the invoice: number, journal, receivable and booking status in one transaction. */
create or replace function public.ops_issue_invoice(p_booking uuid, p_extras jsonb default '[]', p_place text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings := app.assert_invoiceable(p_booking, 'finance.create');
  v_d jsonb;
  v_id uuid;
  v_number text;
  v_today date := app.today_ist();
  v_sub bigint;
  v_other bigint;
  v_round bigint;
  v_shipper uuid;
begin
  perform 1 from public.bookings where id = p_booking for update;
  -- Again, now that nobody else can be issuing for this booking.
  perform app.assert_invoiceable(p_booking, 'finance.create');
  perform app.assert_finance_ready(v_b.client_account_id);
  perform app.assert_open_period(v_b.client_account_id, v_today);
  v_d := app.build_invoice(p_booking, p_extras, p_place);
  if v_d ->> 'place_code' is null then
    raise exception 'Pick the place of supply: this shipper has no GSTIN' using errcode = '23514';
  end if;
  v_shipper := (v_d ->> 'shipper_id')::uuid;
  v_sub := (v_d ->> 'subtotal_paise')::bigint;
  v_round := (v_d ->> 'round_off_paise')::bigint;
  perform set_config('app.reason', 'Invoice issued', true);
  insert into public.invoices (client_account_id, booking_id, shipper_id, invoice_date, place_of_supply, place_code, tax_mode,
    subtotal_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise, seller, buyer, status)
  values (v_b.client_account_id, p_booking, v_shipper, v_today, v_d ->> 'place_name', v_d ->> 'place_code', v_d ->> 'mode',
    v_sub, (v_d ->> 'cgst_paise')::bigint, (v_d ->> 'sgst_paise')::bigint, (v_d ->> 'igst_paise')::bigint, v_round,
    v_d -> 'seller', v_d -> 'buyer', 'draft')
  returning id into v_id;
  insert into public.invoice_lines (client_account_id, invoice_id, description, sac_code, rate_paise, amount_paise, tax_rate_pct, source)
  select v_b.client_account_id, v_id, l ->> 'description', l ->> 'sac', (l ->> 'amount_paise')::bigint,
    (l ->> 'amount_paise')::bigint, (l ->> 'rate_pct')::numeric, l ->> 'source'
  from jsonb_array_elements(v_d -> 'lines') l;
  v_number := app.next_document_number(v_b.client_account_id, 'invoice', v_today);
  update public.invoices set status = 'issued', invoice_number = v_number, issued_at = now(),
    issued_by = app.my_staff_id(v_b.client_account_id) where id = v_id;
  insert into public.receivables (client_account_id, shipper_id, invoice_id, amount_paise, due_on)
  values (v_b.client_account_id, v_shipper, v_id, (v_d ->> 'total_paise')::bigint, (v_d ->> 'due_on')::date);

  select coalesce(sum((l ->> 'amount_paise')::bigint), 0) into v_other
  from jsonb_array_elements(v_d -> 'lines') l where l ->> 'source' in ('extra', 'charge');
  perform app.post_journal(v_b.client_account_id, v_today, 'invoice', 'Invoice ' || v_number, 'invoice:' || v_id, p_booking,
    jsonb_build_array(
      jsonb_build_object('account', 'shipper_receivable', 'shipper', v_shipper, 'debit', v_d -> 'total_paise'),
      jsonb_build_object('account', 'freight_income', 'credit', greatest(v_sub - v_other, 0), 'debit', greatest(v_other - v_sub, 0)),
      jsonb_build_object('account', 'other_income', 'credit', v_other),
      jsonb_build_object('account', 'gst_output', 'credit',
        (v_d ->> 'cgst_paise')::bigint + (v_d ->> 'sgst_paise')::bigint + (v_d ->> 'igst_paise')::bigint),
      jsonb_build_object('account', 'round_off', 'debit', greatest(-v_round, 0), 'credit', greatest(v_round, 0))));
  perform app.sync_finance_state(p_booking);
  return jsonb_build_object('id', v_id, 'number', v_number);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Credit notes.
-- ---------------------------------------------------------------------------
/** p_amount_paise: value before tax to take off; null takes off everything that is left. */
create or replace function public.ops_request_credit_note(p_invoice uuid, p_amount_paise bigint, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i public.invoices;
  v_c record;
  v_amount bigint;
  v_tax record;
  v_rate numeric;
  v_total bigint;
  v_round bigint;
  v_id uuid;
begin
  select * into v_i from public.invoices where id = p_invoice for update;
  if not found or not app.has_permission(v_i.client_account_id, 'finance.create') then
    raise exception 'Invoice not found or your role cannot credit it' using errcode = '42501';
  end if;
  if v_i.kind <> 'invoice' or v_i.status <> 'issued' then
    raise exception 'Only an issued invoice can be credited' using errcode = '23514', hint = 'invalid_state';
  end if;
  if exists (select 1 from public.invoices c where c.original_id = p_invoice and c.status = 'draft') then
    raise exception 'A credit note for this invoice is already waiting for approval' using errcode = '23514';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  select coalesce(sum(c.subtotal_paise), 0) as sub, coalesce(sum(c.cgst_paise), 0) as cgst, coalesce(sum(c.sgst_paise), 0) as sgst,
    coalesce(sum(c.igst_paise), 0) as igst, coalesce(sum(c.round_off_paise), 0) as ro into v_c
  from public.invoices c where c.original_id = p_invoice and c.status = 'issued';
  v_amount := coalesce(p_amount_paise, v_i.subtotal_paise - v_c.sub);
  if v_amount <= 0 or v_amount > v_i.subtotal_paise - v_c.sub then
    raise exception 'The credit must be more than zero and at most what is left on the invoice' using errcode = '23514';
  end if;
  select max(l.tax_rate_pct) into v_rate from public.invoice_lines l where l.invoice_id = p_invoice;
  if v_amount = v_i.subtotal_paise - v_c.sub then
    -- Everything that is left, to the paisa.
    select (v_i.cgst_paise - v_c.cgst)::bigint as cgst, (v_i.sgst_paise - v_c.sgst)::bigint as sgst,
      (v_i.igst_paise - v_c.igst)::bigint as igst into v_tax;
    v_total := v_amount + v_tax.cgst + v_tax.sgst + v_tax.igst;
    v_round := v_i.round_off_paise - v_c.ro;
    if v_round not between -50 and 50 then v_round := round(v_total::numeric / 100) * 100 - v_total; end if;
  else
    select * into v_tax from app.gst_split(v_amount, coalesce(v_rate, 0), v_i.igst_paise = 0, coalesce(v_i.tax_mode, 'forward'));
    v_total := v_amount + v_tax.cgst + v_tax.sgst + v_tax.igst;
    v_round := round(v_total::numeric / 100) * 100 - v_total;
  end if;
  if v_total + v_round > (select r.outstanding_paise from public.receivables r where r.invoice_id = p_invoice) then
    raise exception 'The shipper has already paid part of this. Take the payment off the invoice first' using errcode = '23514';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  insert into public.invoices (client_account_id, kind, original_id, booking_id, shipper_id, place_of_supply, place_code, tax_mode,
    subtotal_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise, seller, buyer, reason, requested_by, status)
  values (v_i.client_account_id, 'credit_note', p_invoice, v_i.booking_id, v_i.shipper_id, v_i.place_of_supply, v_i.place_code,
    v_i.tax_mode, v_amount, v_tax.cgst, v_tax.sgst, v_tax.igst, v_round, v_i.seller, v_i.buyer, btrim(p_reason),
    app.my_staff_id(v_i.client_account_id), 'draft')
  returning id into v_id;
  insert into public.invoice_lines (client_account_id, invoice_id, description, sac_code, rate_paise, amount_paise, tax_rate_pct, source)
  values (v_i.client_account_id, v_id, 'Credit against ' || v_i.invoice_number || ': ' || btrim(p_reason),
    (select l.sac_code from public.invoice_lines l where l.invoice_id = p_invoice limit 1), v_amount, v_amount, coalesce(v_rate, 0), 'credit');
  return v_id;
end;
$$;

create or replace function public.ops_decide_credit_note(p_id uuid, p_approve boolean, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.invoices;
  v_i public.invoices;
  v_number text;
  v_other bigint;
  v_today date := app.today_ist();
begin
  select * into v_c from public.invoices where id = p_id and kind = 'credit_note' for update;
  if not found or not app.has_permission(v_c.client_account_id, 'finance.approve') then
    raise exception 'Credit note not found or you cannot approve it' using errcode = '42501';
  end if;
  if v_c.status <> 'draft' then
    raise exception 'Already %', v_c.status using errcode = '23514', hint = 'invalid_state';
  end if;
  if v_c.requested_by = app.my_staff_id(v_c.client_account_id) then
    raise exception 'Someone else must approve what you prepared' using errcode = '23514', hint = 'maker_checker';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  if not p_approve then
    update public.invoices set status = 'cancelled', decision_reason = btrim(p_reason) where id = p_id;
    return null;
  end if;
  perform app.assert_finance_ready(v_c.client_account_id);
  perform app.assert_open_period(v_c.client_account_id, v_today);
  select * into v_i from public.invoices where id = v_c.original_id for update;
  if v_c.total_paise > (select r.outstanding_paise from public.receivables r where r.invoice_id = v_i.id for update) then
    raise exception 'A payment came in since. Take it off the invoice first, or reject this credit note' using errcode = '23514';
  end if;
  v_number := app.next_document_number(v_c.client_account_id, 'credit_note', v_today);
  update public.invoices set status = 'issued', invoice_number = v_number, invoice_date = v_today, issued_at = now(),
    issued_by = app.my_staff_id(v_c.client_account_id), decision_reason = btrim(p_reason) where id = p_id;
  update public.receivables set credited_paise = credited_paise + v_c.total_paise where invoice_id = v_i.id;
  if (select sum(c.subtotal_paise) from public.invoices c where c.original_id = v_i.id and c.status = 'issued') >= v_i.subtotal_paise then
    update public.invoices set status = 'credit_noted' where id = v_i.id;
  end if;
  -- Taken off freight and other income in the proportion they were charged.
  select least(round(v_c.subtotal_paise * coalesce(sum(l.amount_paise) filter (where l.source in ('extra', 'charge')), 0)::numeric
    / v_i.subtotal_paise), v_c.subtotal_paise) into v_other from public.invoice_lines l where l.invoice_id = v_i.id;
  perform app.post_journal(v_c.client_account_id, v_today, 'credit_note', 'Credit note ' || v_number || ' for ' || v_i.invoice_number,
    'credit_note:' || p_id, v_c.booking_id, jsonb_build_array(
      jsonb_build_object('account', 'freight_income', 'debit', v_c.subtotal_paise - v_other),
      jsonb_build_object('account', 'other_income', 'debit', v_other),
      jsonb_build_object('account', 'gst_output', 'debit', v_c.cgst_paise + v_c.sgst_paise + v_c.igst_paise),
      jsonb_build_object('account', 'round_off', 'debit', greatest(v_c.round_off_paise, 0), 'credit', greatest(-v_c.round_off_paise, 0)),
      jsonb_build_object('account', 'shipper_receivable', 'shipper', v_c.shipper_id, 'credit', v_c.total_paise)));
  perform app.sync_finance_state(v_c.booking_id);
  return v_number;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Lists.
-- ---------------------------------------------------------------------------
/** Delivered (or charged cancelled) bookings without an invoice, longest waiting first. */
create or replace function public.ops_invoice_queue(p_account uuid)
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
  return coalesce((select jsonb_agg(to_jsonb(q) order by q.since) from (
    select b.id as booking_id, b.ref, b.status, s.name as shipper, s.gstin is not null as has_gstin, r.from_city, r.to_city,
      case when b.status = 'cancelled' then b.cancellation_charge_paise else b.shipper_fare_paise end as amount_paise,
      b.status_changed_at as since, b.status_changed_at + interval '24 hours' as due_at
    from public.bookings b
    join public.shippers s on s.id = b.shipper_id
    left join lateral app.booking_route(b.id) r on true
    where b.client_account_id = p_account
      and (b.status = 'pod_verified' or (b.status = 'cancelled' and b.cancellation_charge_paise > 0))
      and not exists (select 1 from public.invoices i where i.booking_id = b.id and i.kind = 'invoice'
                        and (i.status = 'issued' or (i.status = 'credit_noted' and b.status = 'cancelled')))
    order by b.status_changed_at limit 200) q), '[]'::jsonb);
end;
$$;

/** Issued invoices and credit notes, and credit notes waiting for approval; newest first. */
create or replace function public.ops_invoices(p_account uuid, p_scope text default 'all', p_text text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_like text := '%' || coalesce(btrim(p_text), '') || '%';
begin
  if not app.has_permission(p_account, 'finance.view') then
    raise exception 'Your role cannot see finance' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(q) order by q.created_at desc) from (
    select i.id, i.ref, i.kind, i.invoice_number as number, i.invoice_date, i.status, i.created_at, i.booking_id, b.ref as booking_ref,
      i.shipper_id, s.name as shipper, i.subtotal_paise, i.cgst_paise + i.sgst_paise + i.igst_paise as tax_paise, i.total_paise,
      i.reason, i.requested_by, st.full_name as requested_by_name, o.invoice_number as original_number,
      coalesce(r.outstanding_paise, 0) as outstanding_paise, r.due_on
    from public.invoices i
    join public.shippers s on s.id = i.shipper_id
    left join public.bookings b on b.id = i.booking_id
    left join public.invoices o on o.id = i.original_id
    left join public.staff st on st.id = i.requested_by
    left join public.receivables r on r.invoice_id = i.id
    where i.client_account_id = p_account
      and case p_scope when 'approval' then i.kind = 'credit_note' and i.status = 'draft'
        when 'unpaid' then i.kind = 'invoice' and i.status = 'issued' and r.outstanding_paise > 0
        when 'credit_notes' then i.kind = 'credit_note'
        else i.status <> 'cancelled' end
      and (i.invoice_number ilike v_like or s.name ilike v_like or b.ref ilike v_like)
    order by i.created_at desc limit 200) q), '[]'::jsonb);
end;
$$;

/**
 * Everything the PDF needs. Called with the caller's token by the invoice-pdf function, which then
 * stores the file at the returned path. p_send also queues it to the shipper.
 */
create or replace function public.ops_prepare_invoice_pdf(p_id uuid, p_send boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_i public.invoices;
  v_path text;
begin
  select * into v_i from public.invoices where id = p_id;
  if not found or not app.has_permission(v_i.client_account_id, case when p_send then 'finance.create' else 'finance.view' end) then
    raise exception 'Invoice not found or your role cannot open it' using errcode = '42501';
  end if;
  if v_i.status not in ('issued', 'credit_noted') or v_i.seller is null then
    raise exception 'Only an issued invoice has a PDF' using errcode = '23514', hint = 'invalid_state';
  end if;
  v_path := v_i.client_account_id || '/' || v_i.id || '.pdf';
  if v_i.pdf_path is distinct from v_path then
    perform set_config('app.reason', 'Invoice PDF stored', true);
    update public.invoices set pdf_path = v_path where id = p_id;
  end if;
  if p_send then
    if v_i.kind <> 'invoice' or v_i.status <> 'issued' or v_i.booking_id is null then
      raise exception 'Only an open invoice can be sent' using errcode = '23514';
    end if;
    perform app.queue_shipper_message(v_i.booking_id, 'invoice_sent', 'Invoice ' || v_i.invoice_number,
      app.my_staff_id(v_i.client_account_id));
  end if;
  return jsonb_build_object('path', v_path, 'number', v_i.invoice_number, 'kind', v_i.kind, 'date', v_i.invoice_date,
    'sandbox', (select a.is_sandbox from public.client_accounts a where a.id = v_i.client_account_id),
    'original_number', (select o.invoice_number from public.invoices o where o.id = v_i.original_id),
    'original_date', (select o.invoice_date from public.invoices o where o.id = v_i.original_id),
    'reason', v_i.reason, 'seller', v_i.seller, 'buyer', v_i.buyer, 'mode', v_i.tax_mode,
    'place', v_i.place_of_supply || coalesce(' (' || v_i.place_code || ')', ''),
    'booking_ref', (select b.ref from public.bookings b where b.id = v_i.booking_id),
    'vehicle', (select t.vehicle_number from public.bookings b join public.trucks t on t.id = b.truck_id where b.id = v_i.booking_id),
    'due_on', (select r.due_on from public.receivables r where r.invoice_id = v_i.id),
    'lines', (select jsonb_agg(jsonb_build_object('description', l.description, 'sac', l.sac_code, 'amount_paise', l.amount_paise,
      'rate_pct', l.tax_rate_pct) order by (l.source not in ('rate_card', 'charge', 'credit')), l.id)
      from public.invoice_lines l where l.invoice_id = v_i.id),
    'subtotal_paise', v_i.subtotal_paise, 'cgst_paise', v_i.cgst_paise, 'sgst_paise', v_i.sgst_paise,
    'igst_paise', v_i.igst_paise, 'round_off_paise', v_i.round_off_paise, 'total_paise', v_i.total_paise);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Storage, the message to the shipper, and F1 functions that now meet credit notes.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('invoice-pdfs', 'invoice-pdfs', false, 2097152, array['application/pdf'])
on conflict (id) do update set public = false;

insert into public.message_templates (client_account_id, key, channel, language, body, variables, status)
select a.id, 'invoice_sent', 'whatsapp', l.lang, l.body, array['name', 'number', 'ref', 'amount', 'due_on'], 'draft'
from public.client_accounts a
cross join (values
  ('en', 'Hello {{name}}, invoice {{number}} for booking {{ref}}: Rs {{amount}}, due {{due_on}}. The PDF is attached. Please quote the invoice number when you pay.'),
  ('hi', 'नमस्ते {{name}}, बुकिंग {{ref}} का इनवॉइस {{number}}: Rs {{amount}}, देय तिथि {{due_on}}। PDF संलग्न है। भुगतान करते समय कृपया इनवॉइस नंबर लिखें।'),
  ('ta', 'வணக்கம் {{name}}, முன்பதிவு {{ref}} க்கான இன்வாய்ஸ் {{number}}: Rs {{amount}}, செலுத்த வேண்டிய தேதி {{due_on}}. PDF இணைக்கப்பட்டுள்ளது. பணம் செலுத்தும்போது இன்வாய்ஸ் எண்ணைக் குறிப்பிடவும்.')
) as l (lang, body)
on conflict (client_account_id, key, channel, language) do nothing;

insert into public.notification_rules (client_account_id, template_key, party_type, channels, urgent)
select a.id, 'invoice_sent', 'shipper', 'whatsapp', false from public.client_accounts a;

/** Changes one passage of an existing function, and refuses if it is not there. */
create or replace function app.patch_function(p_function regprocedure, p_from text, p_to text)
returns void
language plpgsql
set search_path = ''
as $$
declare
  d text := pg_get_functiondef(p_function);
begin
  if position(p_from in d) = 0 then
    raise exception '% has changed: "%" not found', p_function, p_from;
  end if;
  execute replace(d, p_from, p_to);
end;
$$;
revoke all on function app.patch_function(regprocedure, text, text) from public, anon, authenticated;

select app.patch_function('app.message_variables(public.interactions)', '    when ''document_reupload'' then', $x$    when 'invoice_sent' then
      return (select jsonb_build_object('name', coalesce(i.buyer ->> 'name', 'there'), 'number', i.invoice_number,
          'ref', v_b.ref, 'amount', app.fmt_rupees(i.total_paise), 'due_on', to_char(r.due_on, 'DD Mon YYYY'))
        from public.invoices i left join public.receivables r on r.invoice_id = i.id
        where i.client_account_id = p_row.client_account_id and i.invoice_number = substring(v_text from 'Invoice (\S+)'));
    when 'document_reupload' then$x$);
select app.patch_function('app.message_media(public.interactions)', '    when ''trip_delivered_pod'' then', $x$    when 'invoice_sent' then
      (select 'invoice-pdfs/' || i.pdf_path from public.invoices i
       where i.client_account_id = p_row.client_account_id and i.pdf_path is not null
         and i.invoice_number = substring(coalesce(p_row.summary, '') from 'Invoice (\S+)'))
    when 'trip_delivered_pod' then$x$);
select app.patch_function('public.ops_booking_money(uuid)', 'select sum(r.amount_paise) from', 'select sum(r.amount_paise - r.credited_paise) from');
select app.patch_function('public.ops_booking_money(uuid)', '''ref'', i.ref, ''number''', '''ref'', i.ref, ''kind'', i.kind, ''number''');
select app.patch_function('app.sync_finance_state(uuid)', 'i.booking_id = p_booking and i.status = ''issued''',
  'i.booking_id = p_booking and i.kind = ''invoice'' and i.status = ''issued''');

-- ---------------------------------------------------------------------------
-- 7. Sample invoices from before the ledger: number them and post them.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  v_number text;
begin
  for r in select i.*, s.name as shipper, s.gstin, rc.received_paise from public.invoices i
           join public.shippers s on s.id = i.shipper_id left join public.receivables rc on rc.invoice_id = i.id
           where i.status = 'issued' and i.invoice_number is null order by i.created_at, i.ref loop
    v_number := app.next_document_number(r.client_account_id, 'invoice', app.today_ist());
    update public.invoices set invoice_number = v_number, invoice_date = app.today_ist(), tax_mode = 'forward',
      place_code = case when r.igst_paise = 0 then '33' end, issued_at = now(),
      seller = app.setting_json(r.client_account_id, 'gst_details', '{}'),
      buyer = jsonb_build_object('name', r.shipper, 'gstin', r.gstin, 'address', null)
    where id = r.id;
    perform app.post_journal(r.client_account_id, app.today_ist(), 'opening', 'Invoice ' || v_number || ' (before the ledger)',
      'invoice:' || r.id, r.booking_id, jsonb_build_array(
        jsonb_build_object('account', 'shipper_receivable', 'shipper', r.shipper_id, 'debit', r.total_paise),
        jsonb_build_object('account', 'freight_income', 'credit', r.subtotal_paise),
        jsonb_build_object('account', 'gst_output', 'credit', r.cgst_paise + r.sgst_paise + r.igst_paise)));
    perform app.post_journal(r.client_account_id, app.today_ist(), 'opening', 'Paid before the ledger: ' || v_number,
      'opening:receivable:' || r.id, r.booking_id, jsonb_build_array(
        jsonb_build_object('account', 'bank', 'debit', coalesce(r.received_paise, 0)),
        jsonb_build_object('account', 'shipper_receivable', 'shipper', r.shipper_id, 'credit', coalesce(r.received_paise, 0))));
  end loop;
end $$;

-- From here on, an issued invoice is final and always has its number.
alter table public.invoices add constraint invoices_issued_is_numbered
  check (status in ('draft', 'cancelled') or (invoice_number is not null and invoice_date is not null));
create unique index invoices_one_per_booking_idx on public.invoices (booking_id)
  where kind = 'invoice' and status = 'issued' and booking_id is not null;
create trigger invoices_final before update or delete on public.invoices
  for each row execute function app.invoices_are_final();
create trigger invoice_lines_final before insert or update or delete on public.invoice_lines
  for each row execute function app.invoice_lines_are_final();

-- ---------------------------------------------------------------------------
-- 8. Grants.
-- ---------------------------------------------------------------------------
revoke all on function app.receivables_status(), app.invoices_are_final(), app.invoice_lines_are_final(), app.fin_year(date),
  app.next_document_number(uuid, text, date), app.gst_split(bigint, numeric, boolean, text), app.build_invoice(uuid, jsonb, text),
  app.assert_invoiceable(uuid, text) from public, anon, authenticated;
revoke all on function public.ops_invoice_preview(uuid, jsonb, text), public.ops_issue_invoice(uuid, jsonb, text),
  public.ops_request_credit_note(uuid, bigint, text), public.ops_decide_credit_note(uuid, boolean, text),
  public.ops_invoice_queue(uuid), public.ops_invoices(uuid, text, text), public.ops_prepare_invoice_pdf(uuid, boolean)
  from public, anon;
grant execute on function public.ops_invoice_preview(uuid, jsonb, text), public.ops_issue_invoice(uuid, jsonb, text),
  public.ops_request_credit_note(uuid, bigint, text), public.ops_decide_credit_note(uuid, boolean, text),
  public.ops_invoice_queue(uuid), public.ops_invoices(uuid, text, text), public.ops_prepare_invoice_pdf(uuid, boolean)
  to authenticated;
