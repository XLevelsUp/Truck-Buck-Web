-- Phase 9 F1: the finance ledger.
--
-- 1. Finance tables are written only by functions; the console keeps reading.
-- 2. Journal: double entry, append-only. app.post_journal is the only writer
--    and every entry must balance (checked at commit). Months can be locked.
-- 3. Tax rules are settings. A real account cannot issue an invoice or
--    approve a payout until two people have recorded the CA's confirmation of
--    exactly those rules (app.assert_finance_ready).
-- 4. Transporter payables follow the trip: the advance when loaded, the
--    balance and detention when the POD is verified.
-- 5. invoiced, paid and settled follow the money: nobody sets them by hand.
-- Rollback: supabase/rollbacks/20261216090000_ops_finance_ledger.down.sql

select set_config('app.reason', 'Phase 9 finance ledger (migration)', true);

-- ---------------------------------------------------------------------------
-- 1. No direct writes.
-- ---------------------------------------------------------------------------
revoke insert, update on public.invoices, public.invoice_lines, public.receivables,
  public.payables, public.payouts, public.commissions from authenticated;

-- ---------------------------------------------------------------------------
-- 2. Accounts, journal, periods.
-- ---------------------------------------------------------------------------
create table public.finance_accounts (
  key         text primary key check (key ~ '^[a-z][a-z_]{2,40}$'),
  name        text not null,
  kind        text not null check (kind in ('asset', 'liability', 'income', 'expense')),
  seq         integer not null
);
insert into public.finance_accounts (key, name, kind, seq) values
  ('bank',                'Bank',                          'asset',     10),
  ('shipper_receivable',  'Shippers (receivable)',         'asset',     20),
  ('tds_receivable',      'TDS deducted by shippers',      'asset',     30),
  ('transporter_payable', 'Transporters (payable)',        'liability', 40),
  ('tds_payable',         'TDS payable',                   'liability', 50),
  ('gst_output',          'GST collected',                 'liability', 60),
  ('freight_income',      'Freight income',                'income',    70),
  ('other_income',        'Detention and other income',    'income',    80),
  ('freight_cost',        'Freight cost',                  'expense',   90),
  ('round_off',           'Round off',                     'expense',  100),
  ('bad_debts',           'Bad debts written off',         'expense',  110);
alter table public.finance_accounts enable row level security;
revoke all on public.finance_accounts from anon, authenticated;
grant select on public.finance_accounts to authenticated;
grant all on public.finance_accounts to service_role;
create policy "staff read finance accounts" on public.finance_accounts for select to authenticated using (true);

create table public.finance_periods (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  month               date not null check (extract(day from month) = 1),
  status              text not null default 'open' check (status in ('open', 'lock_requested', 'locked')),
  requested_by        uuid references public.staff (id),
  locked_by           uuid references public.staff (id),
  locked_at           timestamptz,
  note                text,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, month),
  check (status <> 'locked' or (locked_by is not null and locked_by is distinct from requested_by))
);

create table public.journal_entries (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  ref                 text not null,
  entry_date          date not null,
  kind                text not null check (kind in ('invoice', 'credit_note', 'receipt', 'receipt_reversed',
                        'write_off', 'cost', 'deduction', 'payout', 'payout_failed', 'opening')),
  memo                text not null,
  booking_id          uuid,
  -- Posting the same event twice is refused.
  dedupe_key          text not null,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, ref),
  unique (client_account_id, dedupe_key),
  unique (id, client_account_id),
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id)
);
create index journal_entries_date_idx on public.journal_entries (client_account_id, entry_date);
create index journal_entries_booking_idx on public.journal_entries (booking_id) where booking_id is not null;

create table public.journal_lines (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  entry_id            uuid not null,
  account             text not null references public.finance_accounts (key),
  debit_paise         bigint not null default 0 check (debit_paise >= 0),
  credit_paise        bigint not null default 0 check (credit_paise >= 0),
  booking_id          uuid,
  shipper_id          uuid,
  transporter_id      uuid,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  check ((debit_paise = 0) <> (credit_paise = 0)),
  foreign key (entry_id, client_account_id) references public.journal_entries (id, client_account_id),
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id),
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id),
  foreign key (transporter_id, client_account_id) references public.transporters (id, client_account_id)
);
create index journal_lines_entry_idx on public.journal_lines (entry_id);
create index journal_lines_booking_idx on public.journal_lines (booking_id) where booking_id is not null;

create trigger journal_entries_ref before insert on public.journal_entries
  for each row execute function app.assign_ref('JE');

select app.setup_ops_table('public.finance_periods', 'finance');
select app.setup_ops_table('public.journal_entries', 'finance');
select app.setup_ops_table('public.journal_lines', 'finance');
revoke insert, update on public.finance_periods, public.journal_entries, public.journal_lines from authenticated;

/** Append-only: mistakes are reversed by a new entry. Only a record merge may re-point a party. */
create or replace function app.journal_is_final()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_free constant text[] := array['shipper_id', 'transporter_id', 'updated_at', 'updated_by'];
begin
  if tg_op = 'UPDATE' and (to_jsonb(new) - v_free) = (to_jsonb(old) - v_free) then
    return new;
  end if;
  raise exception 'Journal entries are never changed; post a reversal' using errcode = '23514', hint = 'journal_final';
end;
$$;
create trigger journal_entries_final before update or delete on public.journal_entries
  for each row execute function app.journal_is_final();
create trigger journal_lines_final before update or delete on public.journal_lines
  for each row execute function app.journal_is_final();

create or replace function app.journal_balances()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := case tg_table_name when 'journal_entries' then new.id else (to_jsonb(new) ->> 'entry_id')::uuid end;
  v_diff bigint;
  v_lines integer;
begin
  select coalesce(sum(l.debit_paise) - sum(l.credit_paise), 0), count(*) into v_diff, v_lines
  from public.journal_lines l where l.entry_id = v_id;
  if v_lines < 2 or v_diff <> 0 then
    raise exception 'Journal entry does not balance (% lines, off by % paise)', v_lines, v_diff
      using errcode = '23514', hint = 'unbalanced';
  end if;
  return null;
end;
$$;
create constraint trigger journal_entries_balance after insert on public.journal_entries
  deferrable initially deferred for each row execute function app.journal_balances();
create constraint trigger journal_lines_balance after insert on public.journal_lines
  deferrable initially deferred for each row execute function app.journal_balances();

create or replace function app.today_ist()
returns date
language sql
stable
set search_path = ''
as $$ select (now() at time zone 'Asia/Kolkata')::date $$;

/** Refuses a date in a locked month or in the future. */
create or replace function app.assert_open_period(p_account uuid, p_on date)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_on is null or p_on > app.today_ist() then
    raise exception 'The date cannot be in the future' using errcode = '23514', hint = 'invalid_date';
  end if;
  if exists (select 1 from public.finance_periods p where p.client_account_id = p_account
               and p.month = date_trunc('month', p_on)::date and p.status = 'locked') then
    raise exception '% is locked. Use a date in an open month', to_char(p_on, 'FMMonth YYYY')
      using errcode = '23514', hint = 'period_locked';
  end if;
end;
$$;

/**
 * Posts one balanced entry. p_lines: [{"account", "debit" | "credit", "booking", "shipper", "transporter"}].
 * Zero lines are dropped. Returns null when nothing is left to post.
 */
create or replace function app.post_journal(
  p_account uuid, p_on date, p_kind text, p_memo text, p_dedupe text, p_booking uuid, p_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not exists (select 1 from jsonb_array_elements(p_lines) l
                 where coalesce((l ->> 'debit')::bigint, 0) <> 0 or coalesce((l ->> 'credit')::bigint, 0) <> 0) then
    return null;
  end if;
  perform app.assert_open_period(p_account, p_on);
  insert into public.journal_entries (client_account_id, entry_date, kind, memo, dedupe_key, booking_id)
  values (p_account, p_on, p_kind, p_memo, p_dedupe, p_booking) returning id into v_id;
  insert into public.journal_lines (client_account_id, entry_id, account, debit_paise, credit_paise,
    booking_id, shipper_id, transporter_id)
  select p_account, v_id, l ->> 'account', coalesce((l ->> 'debit')::bigint, 0), coalesce((l ->> 'credit')::bigint, 0),
    coalesce((l ->> 'booking')::uuid, p_booking), (l ->> 'shipper')::uuid, (l ->> 'transporter')::uuid
  from jsonb_array_elements(p_lines) l
  where coalesce((l ->> 'debit')::bigint, 0) <> 0 or coalesce((l ->> 'credit')::bigint, 0) <> 0;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Tax rules and the CA's confirmation.
-- ---------------------------------------------------------------------------
insert into public.settings (client_account_id, key, value, description)
select a.id, d.key, d.value, d.description
from public.client_accounts a
cross join (values
  ('gst_rules', '{"mode": "forward", "rate_pct": 5, "sac": "996511"}'::jsonb,
   'PROVISIONAL, confirm with the CA. mode: forward (we charge GST) or reverse (the shipper pays it).'),
  ('tds_rules', '{"section": "TDS on transport contractors", "individual_pct": 1, "other_pct": 2, "no_pan_pct": 20, "single_limit_paise": 3000000, "yearly_limit_paise": 10000000, "small_fleet_max": 10}'::jsonb,
   'PROVISIONAL, confirm with the CA. Deducted when paying transporters.'),
  ('invoice_series', '{"invoice": "TB", "credit_note": "TBC"}'::jsonb,
   'Prefix of invoice and credit note numbers, e.g. TB/26-27/00001. At most 4 letters.'),
  ('balance_due_days', '0'::jsonb, 'Days after POD verification when the transporter balance falls due.')
) as d (key, value, description)
on conflict (client_account_id, key) do nothing;

-- A made-up seller so the sandbox can be tested end to end. 33 = Tamil Nadu.
update public.settings s
set value = jsonb_build_object('legal_name', 'TruckBuck Sandbox (test only)', 'address', '1 Test Street, Chennai 600001',
    'state_code', '33', 'gstin', (select '33AAAAA0000A1Z' || c
      from regexp_split_to_table('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', '') c
      where app.is_valid_gstin('33AAAAA0000A1Z' || c) limit 1))
from public.client_accounts a
where a.id = s.client_account_id and a.is_sandbox and s.key = 'gst_details' and s.value = '{}'::jsonb;

/** Changes whenever any rule the CA confirmed changes. */
create or replace function app.finance_rules_fingerprint(p_account uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select md5(jsonb_build_object(
    'gst_details', app.setting_json(p_account, 'gst_details', '{}'),
    'gst_rules', app.setting_json(p_account, 'gst_rules', '{}'),
    'tds_rules', app.setting_json(p_account, 'tds_rules', '{}'))::text)
$$;

create table public.finance_rule_confirmations (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  fingerprint         text not null,
  rules               jsonb not null,
  ca_name             text not null check (char_length(ca_name) between 3 and 120),
  confirmed_on        date not null,
  note                text,
  status              text not null default 'requested' check (status in ('requested', 'approved', 'rejected')),
  requested_by        uuid not null references public.staff (id),
  decided_by          uuid references public.staff (id),
  decided_at          timestamptz,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  check (decided_by is null or decided_by <> requested_by),
  check (status = 'requested' or decided_by is not null)
);
select app.setup_ops_table('public.finance_rule_confirmations', 'finance');
revoke insert, update on public.finance_rule_confirmations from authenticated;

create or replace function app.finance_ready(p_account uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select a.is_sandbox from public.client_accounts a where a.id = p_account), false)
    or exists (select 1 from public.finance_rule_confirmations c
               where c.client_account_id = p_account and c.status = 'approved'
                 and c.fingerprint = app.finance_rules_fingerprint(p_account))
$$;

create or replace function app.assert_finance_ready(p_account uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.finance_ready(p_account) then
    raise exception 'The CA has not confirmed the current GST and TDS rules yet (Finance > Tax rules)'
      using errcode = '23514', hint = 'rules_not_confirmed';
  end if;
end;
$$;

create or replace function public.ops_request_rule_confirmation(
  p_account uuid, p_ca_name text, p_confirmed_on date, p_note text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_seller jsonb := app.setting_json(p_account, 'gst_details', '{}');
  v_gst jsonb := app.setting_json(p_account, 'gst_rules', '{}');
  v_tds jsonb := app.setting_json(p_account, 'tds_rules', '{}');
begin
  if not app.has_permission(p_account, 'finance.create') then
    raise exception 'Your role cannot record this' using errcode = '42501';
  end if;
  if not coalesce(app.is_valid_gstin(v_seller ->> 'gstin'), false) or coalesce(v_seller ->> 'legal_name', '') = ''
     or coalesce(v_seller ->> 'address', '') = ''
     or v_seller ->> 'state_code' is distinct from left(v_seller ->> 'gstin', 2) then
    raise exception 'Fill in GST details first: legal name, address, GSTIN and its state code' using errcode = '23514';
  end if;
  if coalesce(v_gst ->> 'mode', '') not in ('forward', 'reverse') or coalesce(v_gst ->> 'sac', '') = ''
     or jsonb_typeof(v_gst -> 'rate_pct') is distinct from 'number'
     or jsonb_typeof(v_tds -> 'individual_pct') is distinct from 'number'
     or jsonb_typeof(v_tds -> 'other_pct') is distinct from 'number'
     or jsonb_typeof(v_tds -> 'no_pan_pct') is distinct from 'number' then
    raise exception 'Fill in the GST and TDS rules first: mode, rate, SAC and the TDS rates' using errcode = '23514';
  end if;
  if p_confirmed_on is null or p_confirmed_on > app.today_ist() then
    raise exception 'The date cannot be in the future' using errcode = '23514';
  end if;
  perform set_config('app.reason', 'CA confirmation recorded', true);
  insert into public.finance_rule_confirmations (client_account_id, fingerprint, rules, ca_name, confirmed_on, note, requested_by)
  values (p_account, app.finance_rules_fingerprint(p_account), jsonb_build_object(
      'gst_details', v_seller, 'gst_rules', v_gst, 'tds_rules', v_tds),
    btrim(p_ca_name), p_confirmed_on, nullif(btrim(p_note), ''), app.my_staff_id(p_account))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.ops_decide_rule_confirmation(p_id uuid, p_approve boolean, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.finance_rule_confirmations;
begin
  select * into v from public.finance_rule_confirmations where id = p_id for update;
  if not found or not app.has_permission(v.client_account_id, 'finance.approve') then
    raise exception 'Not found or you cannot approve this' using errcode = '42501';
  end if;
  if v.status <> 'requested' then
    raise exception 'Already %', v.status using errcode = '23514', hint = 'invalid_state';
  end if;
  if v.requested_by = app.my_staff_id(v.client_account_id) then
    raise exception 'Someone else must approve what you recorded' using errcode = '23514', hint = 'maker_checker';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  if p_approve and v.fingerprint <> app.finance_rules_fingerprint(v.client_account_id) then
    raise exception 'The rules changed after this was recorded. Record the confirmation again' using errcode = '23514';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  update public.finance_rule_confirmations set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = app.my_staff_id(v.client_account_id), decided_at = now() where id = p_id;
end;
$$;

/** What the tax rules are, and whether they may be used. */
create or replace function public.ops_finance_rules(p_account uuid)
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
    'sandbox', (select is_sandbox from public.client_accounts where id = p_account),
    'ready', app.finance_ready(p_account),
    'gst_details', app.setting_json(p_account, 'gst_details', '{}'),
    'gst_rules', app.setting_json(p_account, 'gst_rules', '{}'),
    'tds_rules', app.setting_json(p_account, 'tds_rules', '{}'),
    'confirmation', (select jsonb_build_object('id', c.id, 'ca_name', c.ca_name, 'confirmed_on', c.confirmed_on,
        'status', c.status, 'note', c.note, 'requested_by', c.requested_by, 'requested_by_name', r.full_name,
        'decided_by_name', d.full_name, 'current', c.fingerprint = app.finance_rules_fingerprint(p_account))
      from public.finance_rule_confirmations c
      join public.staff r on r.id = c.requested_by left join public.staff d on d.id = c.decided_by
      where c.client_account_id = p_account order by c.created_at desc limit 1));
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Payables follow the trip.
-- ---------------------------------------------------------------------------
create unique index payables_one_per_kind_idx on public.payables (booking_id, transporter_id, kind)
  where kind in ('advance', 'balance', 'detention') and status <> 'cancelled';
create index payables_open_idx on public.payables (client_account_id, transporter_id) where status = 'open';

/**
 * Creates or corrects the payables of one booking, and books its cost.
 * Amounts already in a payout are left alone: the balance takes up the
 * difference, and can go below zero when the advance was more than the cost.
 */
create or replace function app.sync_payables(p_booking uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_state text;
  v_seq integer;
  v_advance bigint;
  v_advanced bigint;
  v_detention bigint := 0;
  v_want bigint;
  v_kind text;
  v_kinds text[];
  v_due date;
  v_row public.payables;
  v_booked bigint;
  v_reason text := current_setting('app.reason', true);
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if not found then return; end if;
  perform set_config('app.reason', 'Automatic: follows booking ' || v_b.ref, true);
  v_state := case when v_b.status = 'exception' then v_b.exception_from_state else v_b.status end;
  select seq into v_seq from public.booking_states where key = v_state;

  if v_state = 'cancelled' then
    update public.payables set status = 'cancelled' where booking_id = p_booking and status = 'open';
  elsif v_b.transporter_id is not null and v_b.transporter_cost_paise is not null and v_seq >= 60 then
    -- A load moved to another transporter: what the first one was not paid yet is off.
    update public.payables set status = 'cancelled' where booking_id = p_booking and status = 'open'
      and transporter_id <> v_b.transporter_id and kind in ('advance', 'balance', 'detention');
    v_advance := round(v_b.transporter_cost_paise
      * least(100, greatest(0, app.setting_num(v_b.client_account_id, 'advance_pct', 70))) / 100);
    v_kinds := case when v_seq >= 110 then array['advance', 'detention', 'balance'] else array['advance'] end;
    foreach v_kind in array v_kinds loop
      v_due := app.today_ist();
      if v_kind = 'advance' then
        v_want := v_advance;
      elsif v_kind = 'detention' then
        v_detention := coalesce((select round((tr.detention_pickup_minutes + tr.detention_drop_minutes)
            * app.setting_num(v_b.client_account_id, 'detention_rate_paise_per_hour', 0) / 60)
          from public.trips tr where tr.booking_id = p_booking), 0);
        v_want := v_detention;
      else
        select coalesce(sum(p.amount_paise), 0) into v_advanced from public.payables p
        where p.booking_id = p_booking and p.transporter_id = v_b.transporter_id and p.kind = 'advance'
          and p.status <> 'cancelled';
        v_want := v_b.transporter_cost_paise - v_advanced;
        v_due := v_due + app.setting_num(v_b.client_account_id, 'balance_due_days', 0)::int;
      end if;
      select * into v_row from public.payables p where p.booking_id = p_booking
        and p.transporter_id = v_b.transporter_id and p.kind = v_kind and p.status <> 'cancelled';
      if not found then
        if v_want <> 0 then
          insert into public.payables (client_account_id, transporter_id, booking_id, kind, amount_paise, due_on)
          values (v_b.client_account_id, v_b.transporter_id, p_booking, v_kind, v_want, v_due);
        end if;
      elsif v_row.status = 'open' and v_row.amount_paise <> v_want then
        if v_want = 0 then
          update public.payables set status = 'cancelled' where id = v_row.id;
        else
          update public.payables set amount_paise = v_want where id = v_row.id;
        end if;
      end if;
    end loop;

    if v_seq >= 110 then
      select coalesce(sum(l.debit_paise - l.credit_paise), 0) into v_booked
      from public.journal_lines l join public.journal_entries e on e.id = l.entry_id
      where e.booking_id = p_booking and e.kind = 'cost' and l.account = 'freight_cost';
      v_want := v_b.transporter_cost_paise + v_detention - v_booked;
      perform app.post_journal(v_b.client_account_id, app.today_ist(), 'cost', 'Transport cost ' || v_b.ref,
        'cost:' || p_booking || ':' || (select count(*) from public.journal_entries e
                                        where e.booking_id = p_booking and e.kind = 'cost'),
        p_booking, jsonb_build_array(
          jsonb_build_object('account', 'freight_cost', 'transporter', v_b.transporter_id,
            'debit', greatest(v_want, 0), 'credit', greatest(-v_want, 0)),
          jsonb_build_object('account', 'transporter_payable', 'transporter', v_b.transporter_id,
            'debit', greatest(-v_want, 0), 'credit', greatest(v_want, 0))));
    end if;
  end if;
  perform set_config('app.reason', coalesce(v_reason, ''), true);
end;
$$;

create or replace function app.bookings_follow_money()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status or new.transporter_cost_paise is distinct from old.transporter_cost_paise
     or new.transporter_id is distinct from old.transporter_id then
    perform app.sync_payables(new.id);
  end if;
  return new;
end;
$$;
-- Named to run after bookings_trip_milestones, which works out the detention minutes.
create trigger bookings_zz_finance after update on public.bookings
  for each row execute function app.bookings_follow_money();

-- ---------------------------------------------------------------------------
-- 5. invoiced, paid and settled follow the money.
-- ---------------------------------------------------------------------------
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
  elsif new.status is distinct from old.status then
    if coalesce(current_setting('app.booking_transition', true), '') <> 'on' then
      raise exception 'Booking status changes only through ops_transition_booking'
        using errcode = '42501';
    end if;
    if new.status in ('invoiced', 'paid', 'settled')
       and coalesce(current_setting('app.finance_move', true), '') <> 'on' then
      raise exception 'This step follows the invoice, the payment and the payout (Finance)'
        using errcode = '23514', hint = 'finance_only';
    end if;
  end if;
  return new;
end;
$$;

/** Moves a delivered booking to the state its invoices, receipts and payouts say it is in. */
create or replace function app.sync_finance_state(p_booking uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_to text;
  v_reason text := current_setting('app.reason', true);
begin
  select * into v_b from public.bookings where id = p_booking for update;
  if not found or v_b.status not in ('pod_verified', 'invoiced', 'paid', 'settled') then
    return v_b.status;
  end if;
  v_to := case
    when not exists (select 1 from public.invoices i where i.booking_id = p_booking and i.status = 'issued')
      then 'pod_verified'
    when exists (select 1 from public.receivables r join public.invoices i on i.id = r.invoice_id
                 where i.booking_id = p_booking and i.status = 'issued' and r.status in ('open', 'part_paid'))
      then 'invoiced'
    when exists (select 1 from public.payables p where p.booking_id = p_booking and p.status in ('open', 'in_payout'))
      or not exists (select 1 from public.payables p where p.booking_id = p_booking and p.status = 'paid')
      then 'paid'
    else 'settled' end;
  if v_to <> v_b.status then
    perform set_config('app.booking_transition', 'on', true);
    perform set_config('app.finance_move', 'on', true);
    perform set_config('app.reason', 'Automatic: follows the money', true);
    update public.bookings set status = v_to, status_changed_at = now(), status_reason = null,
      sla_due_at = now() + make_interval(mins => (select sla_minutes from public.booking_states where key = v_to))
    where id = p_booking;
    perform set_config('app.finance_move', 'off', true);
    perform set_config('app.booking_transition', 'off', true);
    perform set_config('app.reason', coalesce(v_reason, ''), true);
  end if;
  return v_to;
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. The Money panel on a booking.
-- ---------------------------------------------------------------------------
create or replace function public.ops_booking_money(p_booking uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
begin
  select * into v_b from public.bookings where id = p_booking;
  if not found or not app.has_permission(v_b.client_account_id, 'finance.view') then
    raise exception 'Booking not found or your role cannot see finance' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'status', v_b.status,
    'fare_paise', v_b.shipper_fare_paise,
    'cost_paise', v_b.transporter_cost_paise,
    'cancellation_charge_paise', v_b.cancellation_charge_paise,
    'invoices', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'ref', i.ref, 'number', i.invoice_number,
        'status', i.status, 'subtotal_paise', i.subtotal_paise,
        'tax_paise', i.cgst_paise + i.sgst_paise + i.igst_paise, 'total_paise', i.total_paise) order by i.created_at)
      from public.invoices i where i.booking_id = p_booking), '[]'::jsonb),
    'receivable_paise', coalesce((select sum(r.amount_paise) from public.receivables r
      join public.invoices i on i.id = r.invoice_id where i.booking_id = p_booking and i.status = 'issued'), 0),
    'received_paise', coalesce((select sum(r.received_paise + r.tds_paise) from public.receivables r
      join public.invoices i on i.id = r.invoice_id where i.booking_id = p_booking and i.status = 'issued'), 0),
    'payables', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'kind', p.kind, 'amount_paise', p.amount_paise,
        'deductions_paise', p.deductions_paise, 'status', p.status, 'due_on', p.due_on,
        'transporter', t.name) order by p.created_at, p.kind)
      from public.payables p join public.transporters t on t.id = p.transporter_id
      where p.booking_id = p_booking and p.status <> 'cancelled'), '[]'::jsonb),
    'income_paise', coalesce((select sum(l.credit_paise - l.debit_paise) from public.journal_lines l
      where l.booking_id = p_booking and l.account in ('freight_income', 'other_income')), 0),
    'booked_cost_paise', coalesce((select sum(l.debit_paise - l.credit_paise) from public.journal_lines l
      where l.booking_id = p_booking and l.account = 'freight_cost'), 0));
end;
$$;

-- Record history for the new tables.
do $do$
declare
  d text := pg_get_functiondef('app.table_module(text)'::regprocedure);
  a constant text := '''payouts'', ''commissions'')';
begin
  if position(a in d) = 0 then raise exception 'app.table_module has changed'; end if;
  execute replace(d, a, '''payouts'', ''commissions'', ''journal_entries'', ''journal_lines'', ''finance_periods'', ''finance_rule_confirmations'')');
end;
$do$;

-- ---------------------------------------------------------------------------
-- 7. Grants.
-- ---------------------------------------------------------------------------
revoke all on function app.journal_is_final(), app.journal_balances(), app.today_ist(), app.assert_open_period(uuid, date),
  app.post_journal(uuid, date, text, text, text, uuid, jsonb), app.finance_rules_fingerprint(uuid), app.finance_ready(uuid),
  app.assert_finance_ready(uuid), app.sync_payables(uuid), app.bookings_follow_money(), app.sync_finance_state(uuid)
  from public, anon, authenticated;
revoke all on function public.ops_request_rule_confirmation(uuid, text, date, text),
  public.ops_decide_rule_confirmation(uuid, boolean, text), public.ops_finance_rules(uuid),
  public.ops_booking_money(uuid) from public, anon;
grant execute on function public.ops_request_rule_confirmation(uuid, text, date, text),
  public.ops_decide_rule_confirmation(uuid, boolean, text), public.ops_finance_rules(uuid),
  public.ops_booking_money(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Trips already under way.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in select b.id from public.bookings b join public.booking_states s on s.key = b.status
           where s.seq between 60 and 150 or b.status = 'exception' loop
    perform app.sync_payables(r.id);
  end loop;
  -- Sample bookings already settled or closed count as fully paid.
  update public.payables p set status = 'paid' from public.bookings b
  where b.id = p.booking_id and b.status in ('settled', 'closed') and p.status = 'open';
  for r in select p.*, b.ref as booking_ref from public.payables p join public.bookings b on b.id = p.booking_id
           where p.status = 'paid' loop
    perform app.post_journal(r.client_account_id, app.today_ist(), 'opening', 'Paid before the ledger: ' || r.booking_ref,
      'opening:payable:' || r.id, r.booking_id, jsonb_build_array(
        jsonb_build_object('account', 'transporter_payable', 'transporter', r.transporter_id, 'debit', r.amount_paise),
        jsonb_build_object('account', 'bank', 'credit', r.amount_paise)));
  end loop;
end $$;
