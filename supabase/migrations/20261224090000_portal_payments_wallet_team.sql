-- FR8 parity phase 5: payments, wallet, refunds and team users in the customer portal.
--
-- Builds on the finance ledger (journal, invoices, payments, receivables, month end).
--   * Wallet: not a new balance. It is the company's money on account, that is,
--     received payments not yet set against invoices and not held for a refund.
--     Every movement is an ordinary balanced journal entry.
--   * Online payment: payment orders whose amount is always worked out here.
--     A provider reports the result through svc_payment_result (service role
--     only). No provider is chosen yet: setting portal_payments.provider stays
--     null, so nothing can be paid online until it is set. Staging sets 'test'.
--   * Bank transfers: each company gets a virtual account number; svc_bank_credit
--     records a credit to it as that company's payment and applies it to the
--     oldest open invoices. A credit that matches no company is held in
--     'Bank credits not yet matched' until finance assigns or returns it.
--   * Advances: a payment for a booking is held for it and applied when its
--     invoice is issued.
--   * Refunds: the owner or accounts user asks; the money is held so it cannot
--     be spent twice; finance approves; another person records the UTR.
--   * Team: owner, booker and accounts users, invited by mobile number.
-- Every payment term here is SAMPLE (FR8's published terms as a starting point)
-- until the client confirms its own.
-- Rollback: supabase/rollbacks/20261224090000_portal_payments_wallet_team.down.sql

select set_config('app.reason', 'FR8 parity phase 5 (migration)', true);

-- ---------------------------------------------------------------------------
-- 1. Settings and ledger account.
-- ---------------------------------------------------------------------------
insert into public.settings (client_account_id, key, value, description)
select a.id, 'portal_payments',
  '{"provider": null, "advance_pct": 90, "refund_days": 7, "order_minutes": 30, "topup_min_paise": 10000, "topup_max_paise": 100000000, "sample": true}'::jsonb,
  'SAMPLE until the client confirms. provider: null (online payment off), ''test'' (staging only) or the gateway''s name. advance_pct: share of the fare with GST asked after loading when the customer chose to pay after loading. refund_days: promised refund time.'
from public.client_accounts a
on conflict (client_account_id, key) do nothing;

insert into public.finance_accounts (key, name, kind, seq)
values ('unapplied_receipts', 'Bank credits not yet matched', 'liability', 15)
on conflict (key) do nothing;

alter table public.journal_entries drop constraint journal_entries_kind_check,
  add constraint journal_entries_kind_check check (kind in ('invoice', 'credit_note', 'receipt', 'receipt_reversed', 'write_off',
    'cost', 'deduction', 'payout', 'payout_failed', 'opening', 'refund'));

create or replace function app.payments_setting(p_account uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.value from public.settings s where s.client_account_id = p_account and s.key = 'portal_payments'),
    '{"provider": null, "advance_pct": 90, "refund_days": 7, "order_minutes": 30, "topup_min_paise": 10000, "topup_max_paise": 100000000, "sample": true}'::jsonb)
$$;
revoke all on function app.payments_setting(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Payments: where they came from, the booking they are for, refund holds.
-- ---------------------------------------------------------------------------
alter table public.payments
  add column source text not null default 'console' check (source in ('console', 'portal', 'bank')),
  add column booking_id uuid,
  add column refunded_paise bigint not null default 0 check (refunded_paise >= 0),
  add foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id),
  drop constraint payments_mode_check,
  add constraint payments_mode_check check (mode in ('neft', 'rtgs', 'imps', 'upi', 'cheque', 'cash', 'online')),
  drop constraint payments_not_over_allocated,
  add constraint payments_not_over_allocated check (allocated_paise >= 0 and allocated_paise + refunded_paise <= amount_paise);
alter table public.payments alter column unallocated_paise
  set expression as (amount_paise - allocated_paise - refunded_paise);
grant select (source, booking_id, refunded_paise) on public.payments to authenticated;
create index payments_booking_idx on public.payments (booking_id) where booking_id is not null;
create index payments_open_idx on public.payments (shipper_id, received_on) where status = 'received' and unallocated_paise > 0;

-- Refund holds count as used when setting money against invoices.
select app.patch_function('app.allocate_payment(uuid,jsonb,date)',
  'if v_p.allocated_paise + v_amount > v_p.amount_paise then',
  'if v_p.allocated_paise + v_p.refunded_paise + v_amount > v_p.amount_paise then');
-- A payment that is paying a refund cannot bounce.
select app.patch_function('public.ops_bounce_payment(uuid,text)',
  '  if v_p.status <> ''received'' then',
  '  if v_p.refunded_paise > 0 then
    raise exception ''A refund is being paid from this payment. Reject or finish the refund first.'' using errcode = ''23514'', hint = ''refund_held'';
  end if;
  if v_p.status <> ''received'' then');

/**
 * Records money received and posts it: debit p_debit (bank, or the unmatched
 * bank credits account), credit the company. Does not set it against invoices.
 */
create or replace function app.record_receipt(p_account uuid, p_shipper uuid, p_on date, p_mode text, p_reference text,
  p_amount bigint, p_note text, p_source text, p_booking uuid, p_debit text default 'bank')
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_p public.payments;
begin
  perform app.assert_open_period(p_account, p_on);
  insert into public.payments (client_account_id, shipper_id, received_on, mode, reference, amount_paise, note, source, booking_id)
  values (p_account, p_shipper, p_on, p_mode, p_reference, p_amount, p_note, p_source, p_booking)
  returning * into v_p;
  perform app.post_journal(p_account, p_on, 'receipt', v_p.ref || ' ' || p_mode || coalesce(' ' || p_reference, ''), 'payment:' || v_p.id, null,
    jsonb_build_array(jsonb_build_object('account', p_debit, 'debit', p_amount),
      jsonb_build_object('account', 'shipper_receivable', 'shipper', p_shipper, 'credit', p_amount)));
  return v_p;
end;
$$;
revoke all on function app.record_receipt(uuid, uuid, date, text, text, bigint, text, text, uuid, text) from public, anon, authenticated;

/** Money of this company that is free to use: on account, not held for a booking still running. */
create or replace function app.payment_is_free(p public.payments)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p.status = 'received' and p.unallocated_paise > 0 and (p.booking_id is null or exists (
    select 1 from public.bookings b where b.id = p.booking_id
      and b.status in ('cancelled', 'invoiced', 'paid', 'settled', 'closed')))
$$;
revoke all on function app.payment_is_free(public.payments) from public, anon, authenticated;

/**
 * Sets this company's free money (oldest first) against the given invoices,
 * in the given order, up to p_limit. Returns the amount set.
 */
create or replace function app.apply_wallet(p_shipper uuid, p_invoices uuid[], p_limit bigint default null, p_only_payment uuid default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv record;
  v_pay public.payments;
  v_need bigint;
  v_take bigint;
  v_done bigint := 0;
begin
  for v_inv in
    select i.id, r.outstanding_paise from unnest(p_invoices) with ordinality u (id, n)
    join public.invoices i on i.id = u.id and i.shipper_id = p_shipper and i.kind = 'invoice' and i.status = 'issued'
    join public.receivables r on r.invoice_id = i.id
    where r.outstanding_paise > 0 order by u.n
  loop
    v_need := v_inv.outstanding_paise;
    for v_pay in
      select p.* from public.payments p
      where p.shipper_id = p_shipper and (p_only_payment is null or p.id = p_only_payment)
        and (p_only_payment is not null or app.payment_is_free(p)) and p.status = 'received' and p.unallocated_paise > 0
      order by p.received_on, p.created_at for update
    loop
      exit when v_need <= 0 or (p_limit is not null and v_done >= p_limit);
      v_take := least(v_need, v_pay.unallocated_paise, coalesce(p_limit - v_done, v_need));
      perform app.allocate_payment(v_pay.id, jsonb_build_array(jsonb_build_object('invoice_id', v_inv.id, 'amount_paise', v_take)), app.today_ist());
      v_need := v_need - v_take;
      v_done := v_done + v_take;
    end loop;
  end loop;
  return v_done;
end;
$$;
revoke all on function app.apply_wallet(uuid, uuid[], bigint, uuid) from public, anon, authenticated;

/** Open invoices of a company, oldest due first. */
create or replace function app.open_invoices(p_shipper uuid, p_booking uuid default null)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(i.id order by r.due_on, i.invoice_date, i.invoice_number), '{}')
  from public.invoices i join public.receivables r on r.invoice_id = i.id
  where i.shipper_id = p_shipper and i.kind = 'invoice' and i.status = 'issued' and r.outstanding_paise > 0
    and (p_booking is null or i.booking_id = p_booking)
$$;
revoke all on function app.open_invoices(uuid, uuid) from public, anon, authenticated;

/** An advance paid for a booking is set against its invoice as soon as the invoice is issued. */
create or replace function app.apply_booking_advances()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inv public.invoices;
  v_pay uuid;
begin
  select * into v_inv from public.invoices where id = new.invoice_id;
  if v_inv.booking_id is null or v_inv.kind <> 'invoice' then
    return null;
  end if;
  for v_pay in select p.id from public.payments p
      where p.booking_id = v_inv.booking_id and p.status = 'received' and p.unallocated_paise > 0
      order by p.received_on, p.created_at loop
    perform app.apply_wallet(v_inv.shipper_id, array[v_inv.id], null, v_pay);
  end loop;
  return null;
end;
$$;
revoke all on function app.apply_booking_advances() from public, anon, authenticated;
create trigger receivables_apply_advances after insert on public.receivables
  for each row when (new.invoice_id is not null) execute function app.apply_booking_advances();

-- ---------------------------------------------------------------------------
-- 3. Booking money: the advance (sample terms), what has been paid, the balance.
-- ---------------------------------------------------------------------------
create or replace function app.booking_money(p_booking public.bookings)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with s as (select app.payments_setting(p_booking.client_account_id) as v),
  g as (select coalesce((select q.gst_pct from public.quotes q where q.id = p_booking.quote_id),
      (select (x.value ->> 'rate_pct')::numeric from public.settings x
       where x.client_account_id = p_booking.client_account_id and x.key = 'gst_rules'), 0) as pct),
  f as (select round(coalesce(p_booking.shipper_fare_paise, 0) * (100 + g.pct) / 100)::bigint as with_gst from g),
  adv as (select coalesce(sum(p.amount_paise), 0)::bigint as paid,
      coalesce(sum(p.unallocated_paise), 0)::bigint as held
    from public.payments p where p.booking_id = p_booking.id and p.status = 'received'),
  inv as (select coalesce(sum(i.total_paise), 0)::bigint as billed, coalesce(sum(r.outstanding_paise), 0)::bigint as outstanding,
      jsonb_agg(jsonb_build_object('id', i.id, 'number', i.invoice_number, 'date', i.invoice_date, 'total_paise', i.total_paise,
        'outstanding_paise', r.outstanding_paise, 'due_on', r.due_on) order by i.invoice_date) as list
    from public.invoices i join public.receivables r on r.invoice_id = i.id
    where i.booking_id = p_booking.id and i.kind = 'invoice' and i.status in ('issued', 'credit_noted'))
  select jsonb_build_object(
    'fare_with_gst_paise', f.with_gst,
    'gst_pct', (select pct from g),
    'payment_option', coalesce(p_booking.payment_option, 'after_loading'),
    'advance_pct', case when coalesce(p_booking.payment_option, 'after_loading') = 'after_loading'
      then (s.v ->> 'advance_pct')::int else 0 end,
    'advance_due_paise', case when p_booking.status in ('cancelled', 'requested') or inv.billed > 0 then 0
      when coalesce(p_booking.payment_option, 'after_loading') <> 'after_loading' then 0
      else greatest(0, round(f.with_gst * (s.v ->> 'advance_pct')::numeric / 100)::bigint - adv.paid) end,
    'advance_payable', p_booking.status not in ('requested', 'cancelled', 'exception') and inv.billed = 0
      and coalesce(p_booking.payment_option, 'after_loading') = 'after_loading',
    'advance_paid_paise', adv.paid,
    'advance_held_paise', adv.held,
    'billed_paise', inv.billed,
    'balance_due_paise', inv.outstanding,
    'invoices', coalesce(inv.list, '[]'::jsonb),
    'terms_are_sample', coalesce((s.v ->> 'sample')::boolean, true))
  from s, f, adv, inv
$$;
revoke all on function app.booking_money(public.bookings) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Team users: roles and invitations.
-- ---------------------------------------------------------------------------
/** The caller's membership, refused unless it has one of the given roles. */
create or replace function app.portal_member_as(p_roles text[])
returns public.portal_memberships
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.portal_memberships := app.portal_member();
begin
  if not (v.role = any (p_roles)) then
    raise exception 'Your role in this company cannot do this. Ask the owner.' using errcode = '42501', hint = 'role';
  end if;
  return v;
end;
$$;
revoke all on function app.portal_member_as(text[]) from public, anon, authenticated;

create table public.portal_team_invites (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  shipper_id         uuid not null,
  phone_e164         text not null check (phone_e164 ~ '^\+91[6-9][0-9]{9}$'),
  role               text not null check (role in ('owner', 'booker', 'accounts')),
  status             text not null default 'invited' check (status in ('invited', 'accepted', 'declined', 'revoked')),
  invited_by         uuid references auth.users (id) on delete set null,
  accepted_by        uuid references auth.users (id) on delete set null,
  expires_at         timestamptz not null default now() + interval '14 days',
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id)
);
create unique index portal_team_invites_open_idx on public.portal_team_invites (shipper_id, phone_e164) where status = 'invited';
create index portal_team_invites_phone_idx on public.portal_team_invites (phone_e164) where status = 'invited';
create trigger portal_team_invites_stamp before insert or update on public.portal_team_invites
  for each row execute function app.stamp();
alter table public.portal_team_invites enable row level security;
revoke all on public.portal_team_invites from anon, authenticated;
grant all on public.portal_team_invites to service_role;
comment on table public.portal_team_invites is 'Invitations to a customer company. Written only by the portal_* team functions.';

/** 98765 43210, 098765 43210 or +91 98765 43210 -> +919876543210, else null. */
create or replace function app.india_mobile(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when d ~ '^[6-9][0-9]{9}$' then '+91' || d end
  from (select regexp_replace(regexp_replace(coalesce(p, ''), '\D', '', 'g'), '^(91|0)(?=[6-9][0-9]{9}$)', '') as d) x
$$;

create or replace function public.portal_team()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.portal_memberships := app.portal_member_as(array['owner']);
begin
  return jsonb_build_object(
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'name', coalesce(p.full_name, 'Not signed up yet'),
        'phone_masked', app.mask_phone(p.phone_e164), 'role', m.role, 'is_me', m.user_id = (select auth.uid()),
        'since', m.created_at) order by m.role <> 'owner', m.created_at), '[]'::jsonb)
      from public.portal_memberships m left join public.mobile_profiles p on p.user_id = m.user_id
      where m.shipper_id = v.shipper_id and m.active),
    'invites', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'phone_masked', app.mask_phone(i.phone_e164),
        'role', i.role, 'expires_at', i.expires_at) order by i.created_at), '[]'::jsonb)
      from public.portal_team_invites i where i.shipper_id = v.shipper_id and i.status = 'invited' and i.expires_at > now()),
    'max_members', app.portal_setting('max_team_members', 20));
end;
$$;

create or replace function public.portal_invite_member(p_phone text, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.portal_memberships := app.portal_member_as(array['owner']);
  v_phone text := app.india_mobile(p_phone);
  v_id uuid;
begin
  if v_phone is null then
    raise exception 'Enter a 10-digit Indian mobile number' using errcode = '22023', hint = 'bad_phone';
  end if;
  if p_role is null or p_role not in ('owner', 'booker', 'accounts') then
    raise exception 'Pick a role' using errcode = '22023', hint = 'bad_role';
  end if;
  if exists (select 1 from public.portal_memberships m join public.mobile_profiles p on p.user_id = m.user_id
             where m.shipper_id = v.shipper_id and m.active and p.phone_e164 = v_phone) then
    raise exception 'This number is already in your team' using errcode = '23514', hint = 'already_member';
  end if;
  if (select count(*) from public.portal_memberships m where m.shipper_id = v.shipper_id and m.active)
     + (select count(*) from public.portal_team_invites i where i.shipper_id = v.shipper_id and i.status = 'invited' and i.expires_at > now())
     >= app.portal_setting('max_team_members', 20) then
    raise exception 'Your team is full. Remove someone first.' using errcode = '54000', hint = 'team_full';
  end if;
  -- A new invitation to the same number replaces the old one.
  update public.portal_team_invites set status = 'revoked'
  where shipper_id = v.shipper_id and phone_e164 = v_phone and status = 'invited';
  insert into public.portal_team_invites (client_account_id, shipper_id, phone_e164, role, invited_by)
  values (v.client_account_id, v.shipper_id, v_phone, p_role, (select auth.uid()))
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'phone_masked', app.mask_phone(v_phone), 'role', p_role);
end;
$$;

create or replace function public.portal_revoke_invite(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.portal_memberships := app.portal_member_as(array['owner']);
begin
  update public.portal_team_invites set status = 'revoked'
  where id = p_id and shipper_id = v.shipper_id and status = 'invited';
  if not found then
    raise exception 'Invitation not found' using errcode = 'P0002', hint = 'not_found';
  end if;
end;
$$;

/** Changes a member's role, or removes them (p_role null). The last owner stays. */
create or replace function public.portal_set_member_role(p_member uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.portal_memberships := app.portal_member_as(array['owner']);
  v_m public.portal_memberships;
begin
  select * into v_m from public.portal_memberships m where m.id = p_member and m.shipper_id = v.shipper_id and m.active for update;
  if not found then
    raise exception 'Team member not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  if p_role is not null and p_role not in ('owner', 'booker', 'accounts') then
    raise exception 'Pick a role' using errcode = '22023', hint = 'bad_role';
  end if;
  perform 1 from public.portal_memberships m where m.shipper_id = v.shipper_id and m.active and m.role = 'owner' for update;
  if v_m.role = 'owner' and p_role is distinct from 'owner'
     and (select count(*) from public.portal_memberships m where m.shipper_id = v.shipper_id and m.active and m.role = 'owner') <= 1 then
    raise exception 'The company needs at least one owner. Make someone else owner first.' using errcode = '23514', hint = 'last_owner';
  end if;
  if p_role is null then
    update public.portal_memberships set active = false where id = v_m.id;
  else
    update public.portal_memberships set role = p_role where id = v_m.id;
  end if;
end;
$$;

/** Invitations waiting for the signed-in number. */
create or replace function public.portal_my_invites()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or app.is_any_staff() then
    return '[]'::jsonb;
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'company', s.name, 'city', s.billing_address ->> 'city',
      'role', i.role, 'invited_by', coalesce(p.full_name, 'The owner'), 'expires_at', i.expires_at) order by i.created_at desc), '[]'::jsonb)
    from public.portal_team_invites i join public.shippers s on s.id = i.shipper_id
    left join public.mobile_profiles p on p.user_id = i.invited_by
    where i.phone_e164 = app.portal_phone() and i.status = 'invited' and i.expires_at > now());
end;
$$;

create or replace function public.portal_answer_invite(p_id uuid, p_accept boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_i public.portal_team_invites;
  v_profile public.mobile_profiles;
begin
  if v_uid is null then
    raise exception 'Sign in first' using errcode = '42501', hint = 'not_signed_in';
  end if;
  if app.is_any_staff() then
    raise exception 'Staff accounts cannot use the customer portal' using errcode = '42501', hint = 'staff_account';
  end if;
  select * into v_i from public.portal_team_invites i
  where i.id = p_id and i.phone_e164 = app.portal_phone() and i.status = 'invited' and i.expires_at > now() for update;
  if not found then
    raise exception 'This invitation is no longer open' using errcode = 'P0002', hint = 'not_found';
  end if;
  if not p_accept then
    update public.portal_team_invites set status = 'declined' where id = v_i.id;
    return jsonb_build_object('status', 'declined');
  end if;
  select * into v_profile from public.mobile_profiles where user_id = v_uid;
  if not found or v_profile.status <> 'active' then
    raise exception 'Finish signing up first' using errcode = '42501', hint = 'not_registered';
  end if;
  if exists (select 1 from public.portal_memberships m where m.user_id = v_uid and m.active) then
    raise exception 'This number already belongs to a company here. Ask that company''s owner to remove you first.'
      using errcode = '23514', hint = 'has_company';
  end if;
  insert into public.portal_memberships (client_account_id, user_id, shipper_id, role)
  values (v_i.client_account_id, v_uid, v_i.shipper_id, v_i.role)
  on conflict (user_id, shipper_id) do update set active = true, role = excluded.role;
  update public.portal_team_invites set status = 'accepted', accepted_by = v_uid where id = v_i.id;
  return jsonb_build_object('status', 'accepted', 'role', v_i.role);
end;
$$;

-- portal_me: an invited number goes to its invitation before company sign-up.
select app.patch_function('public.portal_me()',
  '      when v_company is not null then ''ready''',
  '      when v_company is not null then ''ready''
      when exists (select 1 from public.portal_team_invites i where i.phone_e164 = app.portal_phone()
                   and i.status = ''invited'' and i.expires_at > now()) then ''invite''');
-- Accounts users see bookings but do not book or cancel.
select app.patch_function('public.portal_create_booking_as(uuid,jsonb)',
  '  v_member := app.portal_member();',
  '  v_member := app.portal_member_as(array[''owner'', ''booker'']);');
select app.patch_function('public.portal_cancel_booking(text,text,bigint)',
  '  v public.bookings := app.portal_own_booking(p_ref, true);',
  '  v_role public.portal_memberships := app.portal_member_as(array[''owner'', ''booker'']);
  v public.bookings := app.portal_own_booking(p_ref, true);');

-- ---------------------------------------------------------------------------
-- 5. Online payment orders.
-- ---------------------------------------------------------------------------
create table public.payment_orders (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  ref                 text not null,
  shipper_id          uuid not null,
  purpose             text not null check (purpose in ('advance', 'balance', 'invoices', 'wallet')),
  booking_id          uuid,
  invoice_ids         uuid[] not null default '{}',
  amount_paise        bigint not null check (amount_paise > 0),
  provider            text not null,
  status              text not null default 'created' check (status in ('created', 'paid', 'failed', 'expired')),
  provider_order_id   text,
  provider_payment_id text,
  method              text,
  failure_reason      text,
  payment_id          uuid,
  requested_by        uuid references auth.users (id) on delete set null,
  expires_at          timestamptz not null,
  paid_at             timestamptz,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, ref),
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id),
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id),
  foreign key (payment_id, client_account_id) references public.payments (id, client_account_id),
  check (status <> 'paid' or payment_id is not null)
);
create unique index payment_orders_provider_payment_idx on public.payment_orders (provider, provider_payment_id)
  where provider_payment_id is not null;
create index payment_orders_shipper_idx on public.payment_orders (shipper_id, created_at desc);
create trigger payment_orders_ref before insert on public.payment_orders for each row execute function app.assign_ref('OP');
select app.setup_ops_table('public.payment_orders', 'finance');
revoke insert, update on public.payment_orders from authenticated;

/** What the company owes on a booking now, for a 'balance' order: its open invoices less money held for it. */
create or replace function public.portal_create_payment_order(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.portal_memberships := app.portal_member_as(array['owner', 'accounts']);
  v_set jsonb := app.payments_setting(v.client_account_id);
  v_purpose text := p ->> 'purpose';
  v_b public.bookings;
  v_money jsonb;
  v_invoices uuid[] := '{}';
  v_amount bigint;
  v_o public.payment_orders;
begin
  if v_set ->> 'provider' is null then
    raise exception 'Online payment is not switched on yet. Pay by bank transfer to your account number on the Payments page.'
      using errcode = '23514', hint = 'payments_off';
  end if;
  if v_purpose in ('advance', 'balance') then
    v_b := app.portal_own_booking(p ->> 'booking_ref');
    v_money := app.booking_money(v_b);
    if v_purpose = 'advance' then
      if not (v_money ->> 'advance_payable')::boolean then
        raise exception 'No advance is asked for on this booking' using errcode = '23514', hint = 'nothing_due';
      end if;
      v_amount := (v_money ->> 'advance_due_paise')::bigint;
    else
      v_invoices := app.open_invoices(v.shipper_id, v_b.id);
      v_amount := (v_money ->> 'balance_due_paise')::bigint;
    end if;
  elsif v_purpose = 'invoices' then
    select coalesce(array_agg(i.id order by r.due_on, i.invoice_number), '{}'), coalesce(sum(r.outstanding_paise), 0)
      into v_invoices, v_amount
    from public.invoices i join public.receivables r on r.invoice_id = i.id
    where i.id in (select (jsonb_array_elements_text(coalesce(p -> 'invoice_ids', '[]'::jsonb)))::uuid)
      and i.shipper_id = v.shipper_id and i.kind = 'invoice' and i.status = 'issued' and r.outstanding_paise > 0;
    if cardinality(v_invoices) <> jsonb_array_length(coalesce(p -> 'invoice_ids', '[]'::jsonb)) then
      raise exception 'Pick open invoices of your company' using errcode = '23514', hint = 'bad_invoices';
    end if;
  elsif v_purpose = 'wallet' then
    v_amount := (p ->> 'amount_paise')::bigint;
    if v_amount is null or v_amount < (v_set ->> 'topup_min_paise')::bigint or v_amount > (v_set ->> 'topup_max_paise')::bigint then
      raise exception 'Enter between % and %', app.fmt_rupees((v_set ->> 'topup_min_paise')::bigint),
        app.fmt_rupees((v_set ->> 'topup_max_paise')::bigint) using errcode = '22023', hint = 'bad_amount';
    end if;
  else
    raise exception 'Pick what to pay for' using errcode = '22023', hint = 'bad_purpose';
  end if;
  if coalesce(v_amount, 0) <= 0 then
    raise exception 'Nothing is due' using errcode = '23514', hint = 'nothing_due';
  end if;
  perform set_config('app.reason', 'Customer started an online payment', true);
  insert into public.payment_orders (client_account_id, shipper_id, purpose, booking_id, invoice_ids, amount_paise, provider,
    requested_by, expires_at)
  values (v.client_account_id, v.shipper_id, v_purpose, v_b.id, v_invoices, v_amount, v_set ->> 'provider',
    (select auth.uid()), now() + make_interval(mins => coalesce((v_set ->> 'order_minutes')::int, 30)))
  returning * into v_o;
  return jsonb_build_object('ref', v_o.ref, 'amount_paise', v_o.amount_paise, 'purpose', v_o.purpose,
    'provider', v_o.provider, 'test_mode', v_o.provider = 'test', 'expires_at', v_o.expires_at,
    'company', (select s.name from public.shippers s where s.id = v.shipper_id));
end;
$$;

/** The caller's own order, for the payment page to show or test. */
create or replace function public.portal_payment_order(p_ref text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.portal_memberships := app.portal_member_as(array['owner', 'accounts']);
  v_o public.payment_orders;
begin
  select * into v_o from public.payment_orders o where o.ref = upper(btrim(p_ref)) and o.shipper_id = v.shipper_id;
  if not found then
    raise exception 'Payment not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  return jsonb_build_object('ref', v_o.ref, 'amount_paise', v_o.amount_paise, 'purpose', v_o.purpose,
    'provider', v_o.provider, 'test_mode', v_o.provider = 'test', 'status',
    case when v_o.status = 'created' and v_o.expires_at <= now() then 'expired' else v_o.status end,
    'failure_reason', v_o.failure_reason, 'expires_at', v_o.expires_at,
    'receipt', (select p.ref from public.payments p where p.id = v_o.payment_id));
end;
$$;

/**
 * What the payment provider reported. Service role only. Repeats are
 * harmless: the same provider payment is recorded once. The money is set
 * against what the order was for, as far as it is still owed; the rest stays
 * in the wallet. The amount recorded is what the provider took, never the
 * browser's figure.
 */
create or replace function public.svc_payment_result(p_order_ref text, p_provider text, p_status text,
  p_provider_payment_id text default null, p_amount_paise bigint default null, p_method text default null,
  p_failure text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_o public.payment_orders;
  v_p public.payments;
  v_note text;
begin
  select * into v_o from public.payment_orders o where o.ref = upper(btrim(p_order_ref)) and o.provider = p_provider for update;
  if not found then
    raise exception 'Unknown payment order' using errcode = 'P0002', hint = 'not_found';
  end if;
  perform set_config('app.reason', 'Payment provider: ' || coalesce(p_status, ''), true);
  if v_o.status = 'paid' then
    if v_o.provider_payment_id = p_provider_payment_id then
      return jsonb_build_object('status', 'paid', 'repeat', true, 'payment_id', v_o.payment_id);
    end if;
    raise exception 'This order is already paid by another payment' using errcode = '23514', hint = 'already_paid';
  end if;
  if p_status = 'failed' then
    update public.payment_orders set status = 'failed', failure_reason = left(coalesce(p_failure, 'Payment failed'), 200)
    where id = v_o.id;
    return jsonb_build_object('status', 'failed');
  end if;
  if coalesce(p_status, '') <> 'captured' or char_length(coalesce(p_provider_payment_id, '')) < 4 or coalesce(p_amount_paise, 0) <= 0 then
    raise exception 'A captured payment needs its id and amount' using errcode = '22023';
  end if;
  v_note := 'Paid online for ' || v_o.ref || case when p_amount_paise <> v_o.amount_paise
    then ' (asked ' || app.fmt_rupees(v_o.amount_paise) || ')' else '' end;
  v_p := app.record_receipt(v_o.client_account_id, v_o.shipper_id, app.today_ist(), 'online', p_provider_payment_id,
    p_amount_paise, v_note, 'portal', case when v_o.purpose = 'advance' then v_o.booking_id end);
  update public.payment_orders set status = 'paid', provider_payment_id = p_provider_payment_id, method = left(p_method, 40),
    payment_id = v_p.id, paid_at = now(), failure_reason = null
  where id = v_o.id;
  if v_o.purpose = 'balance' then
    perform app.apply_wallet(v_o.shipper_id, app.open_invoices(v_o.shipper_id, v_o.booking_id), null, v_p.id);
  elsif v_o.purpose = 'invoices' then
    perform app.apply_wallet(v_o.shipper_id, v_o.invoice_ids, null, v_p.id);
  end if;
  if p_amount_paise <> v_o.amount_paise then
    perform app.notify_role(v_o.client_account_id, 'finance.edit', 'system', 'Online payment amount differs',
      v_p.ref || ': ' || v_note, '/finance/receivables');
  end if;
  return jsonb_build_object('status', 'paid', 'payment_id', v_p.id, 'receipt', v_p.ref);
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. Virtual account numbers and bank credits.
-- ---------------------------------------------------------------------------
create table public.shipper_virtual_accounts (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  shipper_id         uuid not null,
  provider           text not null,
  account_number     text not null check (account_number ~ '^[A-Z0-9]{8,20}$'),
  ifsc               text not null check (ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  beneficiary        text not null,
  is_sample          boolean not null default false,
  active             boolean not null default true,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id)
);
create unique index shipper_virtual_accounts_number_idx on public.shipper_virtual_accounts (account_number);
create unique index shipper_virtual_accounts_active_idx on public.shipper_virtual_accounts (shipper_id) where active;
select app.setup_ops_table('public.shipper_virtual_accounts', 'finance');
revoke insert, update on public.shipper_virtual_accounts from authenticated;

create table public.bank_credits (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  ref                text not null,
  provider           text not null,
  utr                text not null check (char_length(utr) >= 4),
  account_number     text,
  mode               text not null check (mode in ('neft', 'rtgs', 'imps', 'upi')),
  amount_paise       bigint not null check (amount_paise > 0),
  received_on        date not null,
  payer_name         text,
  status             text not null default 'unmatched' check (status in ('matched', 'unmatched', 'returned', 'duplicate')),
  shipper_id         uuid,
  payment_id         uuid,
  note               text,
  decided_by         uuid references public.staff (id),
  return_utr         text,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  unique (client_account_id, ref),
  unique (provider, utr),
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id),
  foreign key (payment_id, client_account_id) references public.payments (id, client_account_id),
  check (status <> 'matched' or payment_id is not null)
);
create index bank_credits_open_idx on public.bank_credits (client_account_id, received_on) where status = 'unmatched';
create trigger bank_credits_ref before insert on public.bank_credits for each row execute function app.assign_ref('BC');
select app.setup_ops_table('public.bank_credits', 'finance');
revoke insert, update on public.bank_credits from authenticated;

/** The company's account number for bank transfers, made the first time it is asked for. */
create or replace function public.portal_virtual_account()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.portal_memberships := app.portal_member_as(array['owner', 'accounts']);
  v_set jsonb := app.payments_setting(v.client_account_id);
  v_va public.shipper_virtual_accounts;
  v_seller jsonb;
begin
  select * into v_va from public.shipper_virtual_accounts a where a.shipper_id = v.shipper_id and a.active;
  if not found then
    if v_set ->> 'provider' is distinct from 'test' then
      -- A real number needs the bank or provider: not chosen yet.
      return jsonb_build_object('available', false);
    end if;
    select s.value into v_seller from public.settings s where s.client_account_id = v.client_account_id and s.key = 'gst_details';
    perform set_config('app.reason', 'Test account number for bank transfers', true);
    insert into public.shipper_virtual_accounts (client_account_id, shipper_id, provider, account_number, ifsc, beneficiary, is_sample)
    values (v.client_account_id, v.shipper_id, 'test',
      'TBSAMPLE' || lpad(substring(app.next_ref(v.client_account_id, 'VA') from '\d+$'), 8, '0'),
      'SMPL0000001', coalesce(nullif(v_seller ->> 'legal_name', ''), 'TruckBuck') || ' (sample)', true)
    returning * into v_va;
  end if;
  return jsonb_build_object('available', true, 'account_number', v_va.account_number, 'ifsc', v_va.ifsc,
    'beneficiary', v_va.beneficiary, 'is_sample', v_va.is_sample);
end;
$$;

/**
 * A credit to one of our virtual accounts, as the bank or provider reported it.
 * Service role only. Repeats are harmless. A credit to a known number becomes
 * that company's payment and is set against its oldest open invoices; the rest
 * stays in its wallet. A UTR finance already recorded by hand is not counted twice.
 */
create or replace function public.svc_bank_credit(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_provider text := p ->> 'provider';
  v_utr text := nullif(upper(regexp_replace(coalesce(p ->> 'utr', ''), '\s', '', 'g')), '');
  v_number text := upper(btrim(coalesce(p ->> 'account_number', '')));
  v_amount bigint := (p ->> 'amount_paise')::bigint;
  v_on date := coalesce((p ->> 'received_on')::date, app.today_ist());
  v_mode text := coalesce(p ->> 'mode', 'neft');
  v_va public.shipper_virtual_accounts;
  v_c public.bank_credits;
  v_p public.payments;
  v_same text;
begin
  if v_provider is null or char_length(coalesce(v_utr, '')) < 4 or coalesce(v_amount, 0) <= 0 then
    raise exception 'A bank credit needs the provider, UTR and amount' using errcode = '22023';
  end if;
  select * into v_c from public.bank_credits c where c.provider = v_provider and c.utr = v_utr;
  if found then
    return jsonb_build_object('ref', v_c.ref, 'status', v_c.status, 'repeat', true);
  end if;
  perform set_config('app.reason', 'Bank credit reported by ' || v_provider, true);
  select * into v_va from public.shipper_virtual_accounts a where a.account_number = v_number and a.active;
  if found then
    select x.ref into v_same from public.payments x
    where x.client_account_id = v_va.client_account_id and x.status = 'received' and lower(x.reference) = lower(v_utr);
    if v_same is not null then
      insert into public.bank_credits (client_account_id, provider, utr, account_number, mode, amount_paise, received_on, payer_name,
        status, shipper_id, note)
      values (v_va.client_account_id, v_provider, v_utr, v_number, v_mode, v_amount, v_on, left(p ->> 'payer_name', 120),
        'duplicate', v_va.shipper_id, 'Already recorded as ' || v_same)
      returning * into v_c;
      return jsonb_build_object('ref', v_c.ref, 'status', v_c.status);
    end if;
    v_p := app.record_receipt(v_va.client_account_id, v_va.shipper_id, v_on, v_mode, v_utr, v_amount,
      'Bank transfer to ' || v_number, 'bank', null);
    insert into public.bank_credits (client_account_id, provider, utr, account_number, mode, amount_paise, received_on, payer_name,
      status, shipper_id, payment_id)
    values (v_va.client_account_id, v_provider, v_utr, v_number, v_mode, v_amount, v_on, left(p ->> 'payer_name', 120),
      'matched', v_va.shipper_id, v_p.id)
    returning * into v_c;
    perform app.apply_wallet(v_va.shipper_id, app.open_invoices(v_va.shipper_id), null, v_p.id);
    return jsonb_build_object('ref', v_c.ref, 'status', v_c.status, 'receipt', v_p.ref);
  end if;
  -- No company: hold it until finance decides. Credits to no known number go to the default account.
  insert into public.bank_credits (client_account_id, provider, utr, account_number, mode, amount_paise, received_on, payer_name)
  values (coalesce((p ->> 'client_account_id')::uuid, app.default_client_account_id()), v_provider, v_utr, nullif(v_number, ''),
    v_mode, v_amount, v_on, left(p ->> 'payer_name', 120))
  returning * into v_c;
  perform app.post_journal(v_c.client_account_id, v_on, 'receipt', v_c.ref || ' bank credit not matched ' || v_utr,
    'bank_credit:' || v_c.id, null, jsonb_build_array(
      jsonb_build_object('account', 'bank', 'debit', v_amount),
      jsonb_build_object('account', 'unapplied_receipts', 'credit', v_amount)));
  perform app.notify_role(v_c.client_account_id, 'finance.edit', 'system', 'Bank credit to match',
    v_c.ref || ': ' || app.fmt_rupees(v_amount) || ' from ' || coalesce(v_c.payer_name, 'an unknown payer'), '/finance/receivables');
  return jsonb_build_object('ref', v_c.ref, 'status', v_c.status);
end;
$$;

create or replace function public.ops_bank_credits(p_account uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not app.has_permission(p_account, 'finance.view') then
    raise exception 'Your role cannot see bank credits' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'ref', c.ref, 'utr', c.utr, 'account_number', c.account_number,
      'mode', c.mode, 'amount_paise', c.amount_paise, 'received_on', c.received_on, 'payer_name', c.payer_name,
      'status', c.status, 'shipper', s.name, 'receipt', p.ref, 'note', c.note) order by c.status <> 'unmatched', c.received_on desc), '[]'::jsonb)
    from public.bank_credits c left join public.shippers s on s.id = c.shipper_id left join public.payments p on p.id = c.payment_id
    where c.client_account_id = p_account and (c.status = 'unmatched' or c.received_on > app.today_ist() - 60));
end;
$$;

/** Assigns an unmatched credit to a company: it becomes their payment, set against their oldest invoices. */
create or replace function public.ops_assign_bank_credit(p_id uuid, p_shipper uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.bank_credits;
  v_p public.payments;
  v_on date := app.today_ist();
begin
  select * into v_c from public.bank_credits where id = p_id for update;
  if not found or not app.has_permission(v_c.client_account_id, 'finance.create') then
    raise exception 'Bank credit not found or your role cannot assign it' using errcode = '42501';
  end if;
  if v_c.status <> 'unmatched' then
    raise exception 'This credit is already dealt with' using errcode = '23514', hint = 'invalid_state';
  end if;
  if not exists (select 1 from public.shippers s where s.id = p_shipper and s.client_account_id = v_c.client_account_id) then
    raise exception 'Pick the shipper who paid' using errcode = '23514';
  end if;
  if exists (select 1 from public.payments x where x.client_account_id = v_c.client_account_id and x.status = 'received'
             and lower(x.reference) = lower(v_c.utr)) then
    raise exception 'This UTR is already recorded as a payment. Return the credit or ask finance to check.' using errcode = '23514', hint = 'duplicate_reference';
  end if;
  perform set_config('app.reason', 'Bank credit assigned to a shipper', true);
  v_p := app.record_receipt(v_c.client_account_id, p_shipper, v_on, v_c.mode, v_c.utr, v_c.amount_paise,
    'Bank credit ' || v_c.ref, 'bank', null, 'unapplied_receipts');
  update public.bank_credits set status = 'matched', shipper_id = p_shipper, payment_id = v_p.id,
    decided_by = app.my_staff_id(v_c.client_account_id) where id = p_id;
  perform app.apply_wallet(p_shipper, app.open_invoices(p_shipper), null, v_p.id);
  return jsonb_build_object('receipt', v_p.ref);
end;
$$;

create or replace function public.ops_return_bank_credit(p_id uuid, p_utr text, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.bank_credits;
  v_utr text := nullif(upper(regexp_replace(coalesce(p_utr, ''), '\s', '', 'g')), '');
begin
  select * into v_c from public.bank_credits where id = p_id for update;
  if not found or not app.has_permission(v_c.client_account_id, 'finance.approve') then
    raise exception 'Bank credit not found or your role cannot return it' using errcode = '42501';
  end if;
  if v_c.status <> 'unmatched' then
    raise exception 'This credit is already dealt with' using errcode = '23514', hint = 'invalid_state';
  end if;
  if char_length(coalesce(v_utr, '')) < 4 then
    raise exception 'Enter the UTR of the money sent back' using errcode = '23514';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  update public.bank_credits set status = 'returned', return_utr = v_utr, note = btrim(p_reason),
    decided_by = app.my_staff_id(v_c.client_account_id) where id = p_id;
  perform app.post_journal(v_c.client_account_id, app.today_ist(), 'receipt_reversed', v_c.ref || ' returned ' || v_utr,
    'bank_credit_returned:' || v_c.id, null, jsonb_build_array(
      jsonb_build_object('account', 'unapplied_receipts', 'debit', v_c.amount_paise),
      jsonb_build_object('account', 'bank', 'credit', v_c.amount_paise)));
end;
$$;

-- ---------------------------------------------------------------------------
-- 7. Wallet refunds.
-- ---------------------------------------------------------------------------
create table public.wallet_refunds (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  ref                text not null,
  shipper_id         uuid not null,
  amount_paise       bigint not null check (amount_paise > 0),
  holder_name        text not null check (char_length(holder_name) between 2 and 120),
  account_number     text not null check (account_number ~ '^[0-9]{9,18}$'),
  ifsc               text not null check (ifsc ~ '^[A-Z]{4}0[A-Z0-9]{6}$'),
  status             text not null default 'requested' check (status in ('requested', 'approved', 'paid', 'rejected', 'cancelled')),
  requested_by       uuid references auth.users (id) on delete set null,
  due_by             date not null,
  decided_by         uuid references public.staff (id),
  decided_at         timestamptz,
  decision_reason    text,
  paid_by            uuid references public.staff (id),
  paid_on            date,
  utr                text,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  unique (client_account_id, ref),
  foreign key (shipper_id, client_account_id) references public.shippers (id, client_account_id),
  -- The person who records the money sent is not the one who approved it.
  check (status <> 'paid' or (utr is not null and paid_by is distinct from decided_by))
);
create index wallet_refunds_open_idx on public.wallet_refunds (client_account_id, status) where status in ('requested', 'approved');
create index wallet_refunds_shipper_idx on public.wallet_refunds (shipper_id, created_at desc);
create trigger wallet_refunds_ref before insert on public.wallet_refunds for each row execute function app.assign_ref('RF');
select app.setup_ops_table('public.wallet_refunds', 'finance', array['account_number']);
revoke insert, update on public.wallet_refunds from authenticated;

create table public.wallet_refund_parts (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  refund_id          uuid not null references public.wallet_refunds (id),
  payment_id         uuid not null,
  amount_paise       bigint not null check (amount_paise > 0),
  released_at        timestamptz,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid,
  foreign key (payment_id, client_account_id) references public.payments (id, client_account_id)
);
create index wallet_refund_parts_refund_idx on public.wallet_refund_parts (refund_id);
create index wallet_refund_parts_payment_idx on public.wallet_refund_parts (payment_id);
select app.setup_ops_table('public.wallet_refund_parts', 'finance');
revoke insert, update on public.wallet_refund_parts from authenticated;

/** Gives held money back to the wallet when a refund is rejected or cancelled. */
create or replace function app.release_refund(p_refund uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in select x.id, x.payment_id, x.amount_paise from public.wallet_refund_parts x
      where x.refund_id = p_refund and x.released_at is null loop
    update public.payments set refunded_paise = refunded_paise - r.amount_paise where id = r.payment_id;
    update public.wallet_refund_parts set released_at = now() where id = r.id;
  end loop;
end;
$$;
revoke all on function app.release_refund(uuid) from public, anon, authenticated;

create or replace function public.portal_request_refund(p_amount_paise bigint, p_holder text, p_account_number text, p_ifsc text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.portal_memberships := app.portal_member_as(array['owner', 'accounts']);
  v_set jsonb := app.payments_setting(v.client_account_id);
  v_number text := regexp_replace(coalesce(p_account_number, ''), '\s', '', 'g');
  v_ifsc text := upper(btrim(coalesce(p_ifsc, '')));
  v_holder text := btrim(coalesce(p_holder, ''));
  v_free bigint;
  v_left bigint := p_amount_paise;
  v_take bigint;
  v_r public.wallet_refunds;
  v_pay public.payments;
begin
  if v_number !~ '^[0-9]{9,18}$' then
    raise exception 'Enter the bank account number (9 to 18 digits)' using errcode = '22023', hint = 'bad_account';
  end if;
  if v_ifsc !~ '^[A-Z]{4}0[A-Z0-9]{6}$' then
    raise exception 'Enter the 11-character IFSC' using errcode = '22023', hint = 'bad_ifsc';
  end if;
  if char_length(v_holder) < 2 then
    raise exception 'Enter the account holder''s name' using errcode = '22023', hint = 'bad_holder';
  end if;
  perform 1 from public.payments p where p.shipper_id = v.shipper_id and p.status = 'received' for update;
  select coalesce(sum(p.unallocated_paise), 0) into v_free from public.payments p
  where p.shipper_id = v.shipper_id and app.payment_is_free(p);
  if coalesce(p_amount_paise, 0) <= 0 or p_amount_paise > v_free then
    raise exception 'You can ask for up to %', app.fmt_rupees(v_free) using errcode = '22023', hint = 'bad_amount';
  end if;
  perform set_config('app.reason', 'Customer asked for a wallet refund', true);
  insert into public.wallet_refunds (client_account_id, shipper_id, amount_paise, holder_name, account_number, ifsc,
    requested_by, due_by)
  values (v.client_account_id, v.shipper_id, p_amount_paise, v_holder, v_number, v_ifsc, (select auth.uid()),
    app.today_ist() + coalesce((v_set ->> 'refund_days')::int, 7))
  returning * into v_r;
  -- Hold the money, newest first, so older money keeps paying invoices.
  for v_pay in select p.* from public.payments p where p.shipper_id = v.shipper_id and app.payment_is_free(p)
      order by p.received_on desc, p.created_at desc loop
    exit when v_left <= 0;
    v_take := least(v_left, v_pay.unallocated_paise);
    update public.payments set refunded_paise = refunded_paise + v_take where id = v_pay.id;
    insert into public.wallet_refund_parts (client_account_id, refund_id, payment_id, amount_paise)
    values (v.client_account_id, v_r.id, v_pay.id, v_take);
    v_left := v_left - v_take;
  end loop;
  perform app.notify_role(v.client_account_id, 'finance.approve', 'system', 'Wallet refund to approve',
    v_r.ref || ': ' || app.fmt_rupees(v_r.amount_paise) || ' for ' || (select s.name from public.shippers s where s.id = v.shipper_id),
    '/finance/refunds');
  return jsonb_build_object('ref', v_r.ref, 'amount_paise', v_r.amount_paise, 'due_by', v_r.due_by, 'status', v_r.status);
end;
$$;

create or replace function public.portal_cancel_refund(p_ref text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.portal_memberships := app.portal_member_as(array['owner', 'accounts']);
  v_r public.wallet_refunds;
begin
  select * into v_r from public.wallet_refunds r where r.ref = upper(btrim(p_ref)) and r.shipper_id = v.shipper_id for update;
  if not found then
    raise exception 'Refund not found' using errcode = 'P0002', hint = 'not_found';
  end if;
  if v_r.status <> 'requested' then
    raise exception 'This refund is already approved. Call us to stop it.' using errcode = '23514', hint = 'invalid_state';
  end if;
  perform set_config('app.reason', 'Customer cancelled the refund', true);
  perform app.release_refund(v_r.id);
  update public.wallet_refunds set status = 'cancelled' where id = v_r.id;
end;
$$;

create or replace function public.ops_refunds(p_account uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_full boolean := app.has_permission(p_account, 'finance.create');
begin
  if not app.has_permission(p_account, 'finance.view') then
    raise exception 'Your role cannot see refunds' using errcode = '42501';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'ref', r.ref, 'shipper', s.name, 'shipper_id', r.shipper_id,
      'amount_paise', r.amount_paise, 'holder_name', r.holder_name,
      'account_number', case when v_full then r.account_number else 'XXXX' || right(r.account_number, 4) end,
      'ifsc', r.ifsc, 'status', r.status, 'requested_at', r.created_at, 'due_by', r.due_by,
      'decided_by', d.full_name, 'decided_by_me', r.decided_by = app.my_staff_id(p_account), 'decision_reason', r.decision_reason,
      'paid_on', r.paid_on, 'utr', r.utr)
      order by r.status not in ('requested', 'approved'), r.due_by, r.created_at), '[]'::jsonb)
    from public.wallet_refunds r join public.shippers s on s.id = r.shipper_id left join public.staff d on d.id = r.decided_by
    where r.client_account_id = p_account and (r.status in ('requested', 'approved') or r.created_at > now() - interval '90 days'));
end;
$$;

create or replace function public.ops_decide_refund(p_id uuid, p_approve boolean, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.wallet_refunds;
begin
  select * into v_r from public.wallet_refunds where id = p_id for update;
  if not found or not app.has_permission(v_r.client_account_id, 'finance.approve') then
    raise exception 'Refund not found or your role cannot approve refunds' using errcode = '42501';
  end if;
  if v_r.status <> 'requested' then
    raise exception 'This refund is already decided' using errcode = '23514', hint = 'invalid_state';
  end if;
  if not p_approve and coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', coalesce(nullif(btrim(p_reason), ''), 'Refund approved'), true);
  if not p_approve then
    perform app.release_refund(v_r.id);
  end if;
  update public.wallet_refunds set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = app.my_staff_id(v_r.client_account_id), decided_at = now(), decision_reason = nullif(btrim(p_reason), '')
  where id = p_id;
end;
$$;

/** Records the money sent back. Posts company / bank. Not by the approver. */
create or replace function public.ops_mark_refund_paid(p_id uuid, p_utr text, p_paid_on date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_r public.wallet_refunds;
  v_utr text := nullif(upper(regexp_replace(coalesce(p_utr, ''), '\s', '', 'g')), '');
  v_me uuid;
begin
  select * into v_r from public.wallet_refunds where id = p_id for update;
  if not found or not app.has_permission(v_r.client_account_id, 'finance.create') then
    raise exception 'Refund not found or your role cannot record refunds' using errcode = '42501';
  end if;
  v_me := app.my_staff_id(v_r.client_account_id);
  if v_r.status <> 'approved' then
    raise exception 'Only an approved refund can be marked paid' using errcode = '23514', hint = 'invalid_state';
  end if;
  if v_me is not distinct from v_r.decided_by then
    raise exception 'Someone other than the approver records the payment' using errcode = '42501', hint = 'same_person';
  end if;
  if char_length(coalesce(v_utr, '')) < 4 then
    raise exception 'Enter the UTR' using errcode = '23514';
  end if;
  if p_paid_on is null or p_paid_on > app.today_ist() then
    raise exception 'The payment date cannot be in the future' using errcode = '23514';
  end if;
  perform set_config('app.reason', 'Wallet refund paid', true);
  update public.wallet_refunds set status = 'paid', utr = v_utr, paid_on = p_paid_on, paid_by = v_me where id = p_id;
  perform app.post_journal(v_r.client_account_id, p_paid_on, 'refund', v_r.ref || ' refund ' || v_utr, 'refund:' || v_r.id, null,
    jsonb_build_array(jsonb_build_object('account', 'shipper_receivable', 'shipper', v_r.shipper_id, 'debit', v_r.amount_paise),
      jsonb_build_object('account', 'bank', 'credit', v_r.amount_paise)));
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. The customer's money pages.
-- ---------------------------------------------------------------------------
create or replace function public.portal_account()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.portal_memberships := app.portal_member_as(array['owner', 'accounts']);
  v_set jsonb := app.payments_setting(v.client_account_id);
begin
  return jsonb_build_object(
    'wallet_paise', (select coalesce(sum(p.unallocated_paise), 0) from public.payments p
      where p.shipper_id = v.shipper_id and app.payment_is_free(p)),
    'held_for_bookings_paise', (select coalesce(sum(p.unallocated_paise), 0) from public.payments p
      where p.shipper_id = v.shipper_id and p.status = 'received' and p.unallocated_paise > 0 and not app.payment_is_free(p)),
    'refunds_held_paise', (select coalesce(sum(r.amount_paise), 0) from public.wallet_refunds r
      where r.shipper_id = v.shipper_id and r.status in ('requested', 'approved')),
    'outstanding_paise', (select coalesce(sum(r.outstanding_paise), 0) from public.receivables r join public.invoices i on i.id = r.invoice_id
      where i.shipper_id = v.shipper_id and i.kind = 'invoice' and i.status = 'issued'),
    'overdue_paise', (select coalesce(sum(r.outstanding_paise), 0) from public.receivables r join public.invoices i on i.id = r.invoice_id
      where i.shipper_id = v.shipper_id and i.kind = 'invoice' and i.status = 'issued' and r.due_on < app.today_ist()),
    'invoices', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'number', i.invoice_number,
        'date', i.invoice_date, 'booking_ref', b.ref, 'total_paise', i.total_paise,
        'outstanding_paise', case when i.kind = 'invoice' then coalesce(r.outstanding_paise, 0) else 0 end,
        'due_on', r.due_on, 'status', case when i.kind = 'credit_note' then 'credit_note'
          when i.status = 'credit_noted' then 'credited' when coalesce(r.outstanding_paise, 0) = 0 then 'paid'
          when r.due_on < app.today_ist() then 'overdue' when coalesce(r.received_paise, 0) > 0 then 'part_paid' else 'open' end,
        'original_number', o.invoice_number)
        order by i.invoice_date desc, i.invoice_number desc), '[]'::jsonb)
      from public.invoices i left join public.receivables r on r.invoice_id = i.id
      left join public.bookings b on b.id = i.booking_id left join public.invoices o on o.id = i.original_id
      where i.shipper_id = v.shipper_id and i.status in ('issued', 'credit_noted') and i.invoice_number is not null),
    'payments', (select coalesce(jsonb_agg(jsonb_build_object('ref', p.ref, 'received_on', p.received_on, 'mode', p.mode,
        'source', p.source, 'amount_paise', p.amount_paise, 'applied_paise', p.allocated_paise,
        'refunded_paise', p.refunded_paise, 'unapplied_paise', p.unallocated_paise, 'status', p.status,
        'booking_ref', b.ref,
        'applied_to', (select coalesce(jsonb_agg(jsonb_build_object('number', i.invoice_number, 'amount_paise', a.amount_paise + a.tds_paise)), '[]'::jsonb)
          from public.payment_allocations a join public.invoices i on i.id = a.invoice_id
          where a.payment_id = p.id and a.reversed_at is null))
        order by p.received_on desc, p.created_at desc, p.ref desc), '[]'::jsonb)
      from public.payments p left join public.bookings b on b.id = p.booking_id
      where p.shipper_id = v.shipper_id and p.received_on > app.today_ist() - 400),
    'refunds', (select coalesce(jsonb_agg(jsonb_build_object('ref', r.ref, 'amount_paise', r.amount_paise, 'status', r.status,
        'account_masked', 'XXXX' || right(r.account_number, 4), 'ifsc', r.ifsc, 'requested_at', r.created_at,
        'due_by', r.due_by, 'paid_on', r.paid_on, 'utr', r.utr,
        'reason', case when r.status = 'rejected' then r.decision_reason end) order by r.created_at desc, r.ref desc), '[]'::jsonb)
      from public.wallet_refunds r where r.shipper_id = v.shipper_id),
    'virtual_account', (select jsonb_build_object('account_number', a.account_number, 'ifsc', a.ifsc, 'beneficiary', a.beneficiary,
        'is_sample', a.is_sample) from public.shipper_virtual_accounts a where a.shipper_id = v.shipper_id and a.active),
    'online', jsonb_build_object('enabled', v_set ->> 'provider' is not null, 'test_mode', v_set ->> 'provider' = 'test'),
    'bank_transfer_possible', v_set ->> 'provider' = 'test'
      or exists (select 1 from public.shipper_virtual_accounts a where a.shipper_id = v.shipper_id and a.active),
    'refund_days', (v_set ->> 'refund_days')::int,
    'topup_min_paise', (v_set ->> 'topup_min_paise')::bigint,
    'topup_max_paise', (v_set ->> 'topup_max_paise')::bigint,
    'terms_are_sample', coalesce((v_set ->> 'sample')::boolean, true),
    'role', v.role);
end;
$$;

create or replace function public.portal_booking_money(p_ref text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_m public.portal_memberships := app.portal_member_as(array['owner', 'accounts']);
begin
  return app.booking_money(app.portal_own_booking(p_ref));
end;
$$;

/** Sets wallet money against the chosen invoices (all open ones when none are given). */
create or replace function public.portal_pay_from_wallet(p_invoice_ids uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.portal_memberships := app.portal_member_as(array['owner', 'accounts']);
  v_ids uuid[];
  v_done bigint;
begin
  if p_invoice_ids is null or cardinality(p_invoice_ids) = 0 then
    v_ids := app.open_invoices(v.shipper_id);
  else
    select coalesce(array_agg(i.id order by r.due_on, i.invoice_number), '{}') into v_ids
    from public.invoices i join public.receivables r on r.invoice_id = i.id
    where i.id = any (p_invoice_ids) and i.shipper_id = v.shipper_id and i.kind = 'invoice' and i.status = 'issued'
      and r.outstanding_paise > 0;
    if cardinality(v_ids) <> cardinality(p_invoice_ids) then
      raise exception 'Pick open invoices of your company' using errcode = '23514', hint = 'bad_invoices';
    end if;
  end if;
  perform set_config('app.reason', 'Customer paid from the wallet', true);
  v_done := app.apply_wallet(v.shipper_id, v_ids);
  if v_done = 0 then
    raise exception 'There is no wallet money to use, or nothing is due' using errcode = '23514', hint = 'nothing_due';
  end if;
  return jsonb_build_object('applied_paise', v_done);
end;
$$;

-- An owner or accounts user may open their own company's issued invoice PDF (never send it).
create or replace function app.portal_can_open_invoice(p_shipper uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null and not app.is_any_staff() and exists (
    select 1 from public.portal_memberships m join public.client_accounts a on a.id = m.client_account_id and a.active
    where m.user_id = (select auth.uid()) and m.active and m.shipper_id = p_shipper and m.role in ('owner', 'accounts'))
$$;
revoke all on function app.portal_can_open_invoice(uuid) from public, anon, authenticated;
select app.patch_function('public.ops_prepare_invoice_pdf(uuid,boolean)',
  'if not found or not app.has_permission(v_i.client_account_id, case when p_send then ''finance.create'' else ''finance.view'' end) then',
  'if not found or not (app.has_permission(v_i.client_account_id, case when p_send then ''finance.create'' else ''finance.view'' end)
      or (not p_send and app.portal_can_open_invoice(v_i.shipper_id))) then');

-- ---------------------------------------------------------------------------
-- 9. Month end sees refunds and unmatched bank credits.
-- ---------------------------------------------------------------------------
select app.patch_function('app.month_checks(uuid,date)',
  '  union all
  select ''unbalanced'', ''Journal debits less credits''',
  '  union all
  select ''refunds_open'', ''Wallet refunds not yet paid'', count(*), coalesce(sum(r.amount_paise), 0)::bigint, false
  from public.wallet_refunds r, d where r.client_account_id = p_account and r.status in (''requested'', ''approved'')
    and (r.created_at at time zone ''Asia/Kolkata'')::date < d.until
  union all
  select ''unmatched_credits'', ''Bank credits not matched to a shipper'', count(*), coalesce(sum(c.amount_paise), 0)::bigint, false
  from public.bank_credits c, d where c.client_account_id = p_account and c.status = ''unmatched'' and c.received_on < d.until
  union all
  select ''unbalanced'', ''Journal debits less credits''');

-- ---------------------------------------------------------------------------
-- 10. Grants.
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.portal_team()', 'public.portal_invite_member(text,text)', 'public.portal_revoke_invite(uuid)',
    'public.portal_set_member_role(uuid,text)', 'public.portal_my_invites()', 'public.portal_answer_invite(uuid,boolean)',
    'public.portal_create_payment_order(jsonb)', 'public.portal_payment_order(text)', 'public.portal_virtual_account()',
    'public.portal_request_refund(bigint,text,text,text)', 'public.portal_cancel_refund(text)', 'public.portal_account()',
    'public.portal_booking_money(text)', 'public.portal_pay_from_wallet(uuid[])',
    'public.ops_bank_credits(uuid)', 'public.ops_assign_bank_credit(uuid,uuid)', 'public.ops_return_bank_credit(uuid,text,text)',
    'public.ops_refunds(uuid)', 'public.ops_decide_refund(uuid,boolean,text)', 'public.ops_mark_refund_paid(uuid,text,date)']
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['public.svc_payment_result(text,text,text,text,bigint,text,text)', 'public.svc_bank_credit(jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
revoke all on function app.india_mobile(text) from public, anon, authenticated;
