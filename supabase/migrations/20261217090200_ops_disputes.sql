-- Phase 8 F3: disputes and money.
--
--   1. On a ticket with a booking, its owner proposes money: a credit for the
--      shipper, or a deduction from the transporter.
--   2. Someone else approves it, within the limit of their role.
--   3. Finance applies it with the Phase 9 tools: a credit note (which has its
--      own second person), a line on an invoice not issued yet, or a deduction
--      on an open payable. Nothing here posts to the journal by itself.
--   4. A ticket cannot close while money is still open.
--
-- Amounts are before GST. Rollback: supabase/rollbacks/20261217090200_ops_disputes.down.sql

select set_config('app.reason', 'Phase 8 disputes (migration)', true);

insert into public.settings (client_account_id, key, value, description)
select a.id, 'dispute_approval_limits', '{"team_lead": 500000, "ops_manager": 5000000, "super_admin": null}'::jsonb,
  'The most each role may approve on a ticket, in paise. Empty (null) means no limit; a role not listed may not approve.'
from public.client_accounts a
on conflict (client_account_id, key) do nothing;

create table public.ticket_adjustments (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  ticket_id           uuid not null,
  booking_id          uuid not null,
  kind                text not null check (kind in ('credit_shipper', 'deduct_transporter')),
  transporter_id      uuid,
  amount_paise        bigint not null check (amount_paise > 0),
  reason              text not null check (char_length(btrim(reason)) >= 5),
  status              text not null default 'proposed' check (status in ('proposed', 'approved', 'rejected', 'withdrawn', 'applied')),
  proposed_by         uuid not null references public.staff (id),
  decided_by          uuid references public.staff (id),
  decided_at          timestamptz,
  decision_note       text,
  -- The credit note asked for, or the invoice it came off.
  invoice_id          uuid,
  payable_id          uuid,
  applied_by          uuid references public.staff (id),
  applied_at          timestamptz,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  foreign key (ticket_id, client_account_id) references public.tickets (id, client_account_id),
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id),
  foreign key (transporter_id, client_account_id) references public.transporters (id, client_account_id),
  foreign key (invoice_id, client_account_id) references public.invoices (id, client_account_id),
  foreign key (payable_id, client_account_id) references public.payables (id, client_account_id),
  check (decided_by is null or decided_by <> proposed_by),
  check (kind = 'credit_shipper' or transporter_id is not null)
);
create unique index ticket_adjustments_one_proposal_idx on public.ticket_adjustments (ticket_id, kind) where status = 'proposed';
create index ticket_adjustments_open_idx on public.ticket_adjustments (client_account_id, created_at) where status in ('proposed', 'approved');
create index ticket_adjustments_booking_idx on public.ticket_adjustments (booking_id);
select app.setup_ops_table('public.ticket_adjustments', 'tickets');
revoke insert, update on public.ticket_adjustments from authenticated;

-- ---------------------------------------------------------------------------
-- 1. Limits and room.
-- ---------------------------------------------------------------------------
/** The most a role may approve: 0 is nothing, null is no limit. */
create or replace function app.dispute_limit_paise(p_account uuid, p_role uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select case when not coalesce(app.role_has_permission(p_role, 'tickets.approve'), false) or not l.v ? r.key then 0
    else (l.v ->> r.key)::bigint end
  from public.roles r
  cross join (select app.setting_json(p_account, 'dispute_approval_limits', '{"team_lead": 500000, "ops_manager": 5000000, "super_admin": null}') as v) l
  where r.id = p_role
$$;

/** What can still be credited or deducted on a booking, after everything proposed, approved or given. */
create or replace function app.dispute_room_paise(p_booking uuid, p_kind text)
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_i public.invoices;
  v_room bigint;
begin
  select * into v_b from public.bookings where id = p_booking;
  if p_kind = 'credit_shipper' then
    select * into v_i from public.invoices i where i.booking_id = p_booking and i.kind = 'invoice' and i.status = 'issued';
    if v_i.id is not null then
      v_room := v_i.subtotal_paise - coalesce((select sum(c.subtotal_paise) from public.invoices c
        where c.original_id = v_i.id and c.status in ('draft', 'issued')), 0);
    else
      -- An invoice cannot be zero: to charge nothing, invoice first and credit all of it.
      v_room := case when v_b.status = 'cancelled' then coalesce(v_b.cancellation_charge_paise, 0) else v_b.shipper_fare_paise end - 1;
    end if;
  else
    select greatest(coalesce(v_b.transporter_cost_paise, 0), coalesce(sum(p.amount_paise), 0)) - coalesce(sum(p.deductions_paise), 0) into v_room
    from public.payables p where p.booking_id = p_booking and p.transporter_id = v_b.transporter_id and p.status <> 'cancelled';
  end if;
  return greatest(v_room - coalesce((select sum(a.amount_paise) from public.ticket_adjustments a
    where a.booking_id = p_booking and a.kind = p_kind and a.status in ('proposed', 'approved') and a.invoice_id is null), 0), 0);
end;
$$;

/** Writes the step on the timeline and keeps the ticket's cost to us: credits less deductions. */
create or replace function app.adjustment_event(p_row public.ticket_adjustments, p_step text, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets;
begin
  select * into v from public.tickets where id = p_row.ticket_id;
  perform app.ticket_event(v, 'decision', p_note,
    jsonb_build_object('step', p_step, 'money', p_row.kind, 'amount_paise', p_row.amount_paise));
  update public.tickets t set amount_impact_paise = x.net from (
    select sum(case when a.kind = 'credit_shipper' then a.amount_paise else -a.amount_paise end) as net
    from public.ticket_adjustments a where a.ticket_id = v.id and a.status in ('approved', 'applied')) x
  where t.id = v.id and t.amount_impact_paise is distinct from x.net;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Propose, decide, withdraw.
-- ---------------------------------------------------------------------------
create or replace function public.ops_propose_adjustment(p_ticket uuid, p_kind text, p_amount_paise bigint, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets := app.ticket_for_update(p_ticket);
  v_b public.bookings;
  v_room bigint;
  v_row public.ticket_adjustments;
begin
  if v.status in ('resolved', 'closed') then
    raise exception 'This ticket is %. Reopen it first', v.status using errcode = '23514', hint = 'invalid_state';
  end if;
  if v.booking_id is null then
    raise exception 'Connect the ticket to a booking first' using errcode = '23514';
  end if;
  if coalesce(p_kind, '') not in ('credit_shipper', 'deduct_transporter') then
    raise exception 'Choose a credit or a deduction' using errcode = '23514';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'Say why this amount is right' using errcode = 'P0001', hint = 'reason_required';
  end if;
  -- Also keeps two proposals, or a proposal and an invoice, from using the same room.
  select * into v_b from public.bookings where id = v.booking_id for update;
  if p_kind = 'deduct_transporter' and v_b.transporter_id is null then
    raise exception 'This booking has no transporter' using errcode = '23514';
  end if;
  if exists (select 1 from public.ticket_adjustments a where a.ticket_id = v.id and a.kind = p_kind and a.status = 'proposed') then
    raise exception 'An amount is already waiting for approval. Withdraw it first' using errcode = '23514', hint = 'invalid_state';
  end if;
  v_room := app.dispute_room_paise(v.booking_id, p_kind);
  if coalesce(p_amount_paise, 0) <= 0 or p_amount_paise > v_room then
    raise exception 'Enter an amount above zero and at most Rs %', app.fmt_rupees(v_room) using errcode = '23514';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  insert into public.ticket_adjustments (client_account_id, ticket_id, booking_id, kind, transporter_id, amount_paise, reason, proposed_by)
  values (v.client_account_id, v.id, v.booking_id, p_kind, case when p_kind = 'deduct_transporter' then v_b.transporter_id end,
    p_amount_paise, btrim(p_reason), app.my_staff_id(v.client_account_id))
  returning * into v_row;
  perform app.adjustment_event(v_row, 'proposed', v_row.reason);
  insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
  select v.client_account_id, s.id, 'approval', 'Approve Rs ' || app.fmt_rupees(p_amount_paise) || ' on ' || v.ref, v_row.reason, '/tickets/' || v.id
  from public.staff s cross join lateral app.dispute_limit_paise(v.client_account_id, s.role_id) l
  where s.client_account_id = v.client_account_id and s.active and s.id <> v_row.proposed_by and (l is null or l >= p_amount_paise);
  return v_row.id;
end;
$$;

create or replace function public.ops_decide_adjustment(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.ticket_adjustments;
  v_me uuid;
  v_limit bigint;
  v_ref text;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into a from public.ticket_adjustments where id = p_id for update;
  if a.id is null or not app.has_permission(a.client_account_id, 'tickets.approve') then
    raise exception 'Not found, or your role cannot approve money' using errcode = '42501';
  end if;
  v_me := app.my_staff_id(a.client_account_id);
  if a.status <> 'proposed' then
    raise exception 'Already %', a.status using errcode = '23514', hint = 'invalid_state';
  end if;
  if a.proposed_by = v_me then
    raise exception 'Someone else must decide what you proposed' using errcode = '23514', hint = 'maker_checker';
  end if;
  v_limit := app.dispute_limit_paise(a.client_account_id, app.my_role_id(a.client_account_id));
  if p_approve and a.amount_paise > v_limit then
    raise exception 'You can approve up to Rs %. Ask the next level up', app.fmt_rupees(v_limit) using errcode = '23514', hint = 'over_limit';
  end if;
  if coalesce(char_length(v_note), 0) < 5 then
    raise exception 'Give a reason for your decision' using errcode = 'P0001', hint = 'reason_required';
  end if;
  -- An invoice being issued right now must see this decision, or be seen by it.
  perform 1 from public.bookings where id = a.booking_id for update;
  perform set_config('app.reason', v_note, true);
  update public.ticket_adjustments set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = v_me, decided_at = now(), decision_note = v_note where id = p_id returning * into a;
  perform app.adjustment_event(a, a.status, v_note);
  select ref into v_ref from public.tickets where id = a.ticket_id;
  insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
  values (a.client_account_id, a.proposed_by, 'approval', 'Rs ' || app.fmt_rupees(a.amount_paise) || ' on ' || v_ref || ' ' || a.status,
    v_note, '/tickets/' || a.ticket_id);
  if p_approve then
    perform app.notify_role(a.client_account_id, 'finance.create', 'approval', 'From a dispute: Rs ' || app.fmt_rupees(a.amount_paise),
      v_ref || ': ' || a.reason, '/finance');
  end if;
end;
$$;

/** Takes back a proposal, or an approved amount finance has not used. */
create or replace function public.ops_withdraw_adjustment(p_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.ticket_adjustments;
  v_limit bigint;
begin
  select * into a from public.ticket_adjustments where id = p_id for update;
  if a.id is null or not app.has_permission(a.client_account_id, 'tickets.edit') then
    raise exception 'Not found, or your role cannot change it' using errcode = '42501';
  end if;
  if a.status not in ('proposed', 'approved') or a.invoice_id is not null then
    raise exception '%', case when a.invoice_id is not null and a.status = 'approved' then 'Finance has already asked for the credit note'
      else 'Already ' || a.status end using errcode = '23514', hint = 'invalid_state';
  end if;
  v_limit := app.dispute_limit_paise(a.client_account_id, app.my_role_id(a.client_account_id));
  if not (a.status = 'proposed' and a.proposed_by = app.my_staff_id(a.client_account_id)) and a.amount_paise > v_limit then
    raise exception 'Only the person who proposed it, or someone who can approve this amount, can withdraw it' using errcode = '23514';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'Say why it is withdrawn' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  update public.ticket_adjustments set status = 'withdrawn' where id = p_id returning * into a;
  perform app.adjustment_event(a, 'withdrawn', btrim(p_reason));
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Finance applies it.
-- ---------------------------------------------------------------------------
create or replace function app.adjustment_applied(p_id uuid, p_invoice uuid, p_payable uuid, p_how text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.ticket_adjustments;
begin
  update public.ticket_adjustments set status = 'applied', invoice_id = coalesce(p_invoice, invoice_id), payable_id = p_payable,
    applied_at = now(), applied_by = app.my_staff_id(client_account_id) where id = p_id returning * into a;
  perform app.adjustment_event(a, 'applied', p_how);
end;
$$;

/** The approved credits that came off an invoice just issued. */
create or replace function app.adjustments_invoiced(p_booking uuid, p_invoice uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  for v_id in select id from public.ticket_adjustments
    where booking_id = p_booking and kind = 'credit_shipper' and status = 'approved' and invoice_id is null for update
  loop
    perform app.adjustment_applied(v_id, p_invoice, null, (select 'Taken off invoice ' || invoice_number from public.invoices where id = p_invoice));
  end loop;
end;
$$;

/** The credit note asked for was issued, or rejected: then finance can ask again. */
create or replace function app.adjustment_credit_decided(p_credit uuid, p_issued boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.ticket_adjustments;
begin
  select * into a from public.ticket_adjustments where invoice_id = p_credit and status = 'approved' for update;
  if a.id is null then return; end if;
  if p_issued then
    perform app.adjustment_applied(a.id, p_credit, null, (select 'Credit note ' || invoice_number from public.invoices where id = p_credit));
  else
    update public.ticket_adjustments set invoice_id = null where id = a.id;
    perform app.adjustment_event(a, 'credit_note_rejected', (select decision_reason from public.invoices where id = p_credit));
  end if;
end;
$$;

/** Approved money finance still has to apply, and what is possible now. */
create or replace function public.ops_dispute_money(p_account uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not coalesce(app.has_permission(p_account, 'finance.view'), false) then
    raise exception 'Your role cannot see finance' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(to_jsonb(q) order by q.decided_at) from (
    select a.id, a.kind, a.amount_paise, a.reason, a.decided_at, d.full_name as decided_by, t.id as ticket_id, t.ref as ticket_ref,
      b.id as booking_id, b.ref as booking_ref, case when a.kind = 'credit_shipper' then s.name else tr.name end as party,
      i.invoice_number,
      case when a.kind = 'credit_shipper' then
          case when a.invoice_id is not null then 'waiting_approval' when i.id is not null then 'credit_note' else 'next_invoice' end
        when exists (select 1 from public.payables p where p.booking_id = b.id and p.transporter_id = a.transporter_id and p.status = 'open'
          and p.amount_paise - p.deductions_paise > a.amount_paise) then 'deduct'
        when exists (select 1 from public.payables p where p.booking_id = b.id and p.transporter_id = a.transporter_id and p.status = 'in_payout') then 'in_payout'
        when exists (select 1 from public.payables p where p.booking_id = b.id and p.transporter_id = a.transporter_id and p.status = 'open') then 'too_small'
        when exists (select 1 from public.payables p where p.booking_id = b.id and p.transporter_id = a.transporter_id and p.status = 'paid') then 'paid'
        else 'no_payable' end as step
    from public.ticket_adjustments a
    join public.tickets t on t.id = a.ticket_id
    join public.bookings b on b.id = a.booking_id
    join public.shippers s on s.id = b.shipper_id
    left join public.transporters tr on tr.id = a.transporter_id
    left join public.staff d on d.id = a.decided_by
    left join public.invoices i on i.booking_id = b.id and i.kind = 'invoice' and i.status = 'issued'
    where a.client_account_id = p_account and a.status = 'approved') q), '[]');
end;
$$;

/** Asks for the credit note, or takes the amount off the payable. Returns what was done. */
create or replace function public.ops_apply_adjustment(p_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.ticket_adjustments;
  v_ref text;
  v_invoice uuid;
  v_payable public.payables;
  v_credit uuid;
begin
  select * into a from public.ticket_adjustments where id = p_id for update;
  if a.id is null or not app.has_permission(a.client_account_id, 'finance.create') then
    raise exception 'Not found, or your role cannot apply it' using errcode = '42501';
  end if;
  if a.status <> 'approved' or a.invoice_id is not null then
    raise exception '%', case when a.status = 'approved' then 'The credit note is waiting for approval' else 'This is ' || a.status end
      using errcode = '23514', hint = 'invalid_state';
  end if;
  select ref into v_ref from public.tickets where id = a.ticket_id;
  if a.kind = 'credit_shipper' then
    select i.id into v_invoice from public.invoices i where i.booking_id = a.booking_id and i.kind = 'invoice' and i.status = 'issued';
    if v_invoice is null then
      raise exception 'Not invoiced yet. It comes off by itself when the invoice is issued' using errcode = '23514', hint = 'invalid_state';
    end if;
    v_credit := public.ops_request_credit_note(v_invoice, a.amount_paise, v_ref || ': ' || a.reason);
    update public.ticket_adjustments set invoice_id = v_credit where id = p_id returning * into a;
    perform app.adjustment_event(a, 'credit_note_requested', null);
    return 'credit_note';
  end if;
  select * into v_payable from public.payables p
  where p.booking_id = a.booking_id and p.transporter_id = a.transporter_id and p.status = 'open'
    and p.amount_paise - p.deductions_paise > a.amount_paise
  order by p.amount_paise - p.deductions_paise desc limit 1 for update;
  if v_payable.id is null then
    raise exception 'No open payable of this trip is large enough' using errcode = '23514', hint = 'invalid_state';
  end if;
  perform public.ops_set_deduction(v_payable.id, v_payable.deductions_paise + a.amount_paise,
    concat_ws('; ', nullif(btrim(v_payable.deduction_reason), ''), v_ref || ': ' || a.reason));
  perform app.adjustment_applied(p_id, null, v_payable.id, 'Deducted from the ' || v_payable.kind || ' payment');
  return 'deduct';
end;
$$;

-- An invoice not issued yet carries the approved credits as lines of their own, after finance's extras.
select app.patch_function('app.build_invoice(uuid, jsonb, text)', E'    from jsonb_array_elements(coalesce(p_extras, ''[]''::jsonb)) e\n',
  $x$    from jsonb_array_elements(coalesce(p_extras, '[]'::jsonb)) e
    union all
    select jsonb_build_object('source', 'deduction', 'dispute', true, 'amount_paise', a.amount_paise,
      'description', 'Credit agreed on ticket ' || t.ref)
    from public.ticket_adjustments a join public.tickets t on t.id = a.ticket_id
    where a.booking_id = p_booking and a.kind = 'credit_shipper' and a.status = 'approved' and a.invoice_id is null
$x$);
select app.patch_function('app.build_invoice(uuid, jsonb, text)', 'jsonb_build_object(''source'', v_x ->> ''source'', ''description''',
  'jsonb_build_object(''source'', v_x ->> ''source'', ''dispute'', v_x ? ''dispute'', ''description''');
select app.patch_function('public.ops_issue_invoice(uuid, jsonb, text)', '  perform app.sync_finance_state(p_booking);',
  E'  perform app.adjustments_invoiced(p_booking, v_id);\n  perform app.sync_finance_state(p_booking);');
select app.patch_function('public.ops_decide_credit_note(uuid, boolean, text)', '    return null;',
  E'    perform app.adjustment_credit_decided(p_id, false);\n    return null;');
select app.patch_function('public.ops_decide_credit_note(uuid, boolean, text)', '  perform app.sync_finance_state(v_c.booking_id);',
  E'  perform app.adjustment_credit_decided(p_id, true);\n  perform app.sync_finance_state(v_c.booking_id);');

-- ---------------------------------------------------------------------------
-- 4. The ticket knows about its money.
-- ---------------------------------------------------------------------------
select app.patch_function('public.ops_move_ticket(uuid, text, text, text)', '  v_left := case when p_to = ''waiting_customer''',
  $x$  if p_to in ('resolved', 'closed') and exists (select 1 from public.ticket_adjustments a where a.ticket_id = p_id
      and (a.status = 'proposed' or (p_to = 'closed' and a.status = 'approved'))) then
    raise exception '%', case when p_to = 'resolved' then 'Money is waiting for approval. Decide or withdraw it first'
      else 'Finance has not applied the approved money yet' end using errcode = '23514', hint = 'invalid_state';
  end if;
  v_left := case when p_to = 'waiting_customer'$x$);
select app.patch_function('app.run_ticket_sweep()', 't.status = ''resolved''',
  't.status = ''resolved'' and not exists (select 1 from public.ticket_adjustments a where a.ticket_id = t.id and a.status in (''proposed'', ''approved''))');
select app.patch_function('public.ops_tickets(uuid, text, text)', '''open'', count(*) filter (where is_open)) from t)',
  '''open'', count(*) filter (where is_open), ''approval'', (select count(distinct a.ticket_id) from public.ticket_adjustments a
          where a.client_account_id = p_account and a.status = ''proposed'')) from t)');
select app.patch_function('public.ops_tickets(uuid, text, text)', 'when ''late'' then t.is_late',
  'when ''late'' then t.is_late
            when ''approval'' then exists (select 1 from public.ticket_adjustments a where a.ticket_id = t.id and a.status = ''proposed'')');
select app.patch_function('public.ops_ticket(uuid)', '    ''staff'', coalesce(', $x$    'money', case when v.booking_id is not null and v_edit then (select jsonb_build_object(
        'fare_paise', b.shipper_fare_paise, 'cost_paise', b.transporter_cost_paise,
        'credit_room_paise', app.dispute_room_paise(b.id, 'credit_shipper'),
        'deduct_room_paise', case when b.transporter_id is null then 0 else app.dispute_room_paise(b.id, 'deduct_transporter') end,
        'invoice', (select jsonb_build_object('number', i.invoice_number, 'total_paise', i.total_paise, 'outstanding_paise', r.outstanding_paise)
          from public.invoices i left join public.receivables r on r.invoice_id = i.id
          where i.booking_id = b.id and i.kind = 'invoice' and i.status = 'issued'),
        'payables', coalesce((select jsonb_agg(jsonb_build_object('kind', p.kind, 'amount_paise', p.amount_paise,
            'deductions_paise', p.deductions_paise, 'status', p.status) order by p.created_at, p.kind)
          from public.payables p where p.booking_id = b.id and p.status <> 'cancelled'), '[]'))
      from public.bookings b where b.id = v.booking_id) end,
    'adjustments', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'kind', a.kind, 'amount_paise', a.amount_paise, 'reason', a.reason,
        'status', a.status, 'proposed_by', ps.full_name, 'decided_by', ds.full_name, 'decision_note', a.decision_note,
        'with_finance', a.status = 'approved' and a.invoice_id is not null,
        'can_approve', a.status = 'proposed' and a.proposed_by <> v_me and (l is null or l >= a.amount_paise),
        'can_reject', a.status = 'proposed' and a.proposed_by <> v_me and app.has_permission(v.client_account_id, 'tickets.approve'),
        'can_withdraw', v_edit and ((a.status = 'proposed' and a.proposed_by = v_me)
          or (a.status in ('proposed', 'approved') and a.invoice_id is null and (l is null or l >= a.amount_paise)))) order by a.created_at)
      from public.ticket_adjustments a join public.staff ps on ps.id = a.proposed_by left join public.staff ds on ds.id = a.decided_by
      cross join lateral app.dispute_limit_paise(v.client_account_id, app.my_role_id(v.client_account_id)) l
      where a.ticket_id = p_id), '[]'),
    'staff', coalesce($x$);

-- ---------------------------------------------------------------------------
-- 5. Grants.
-- ---------------------------------------------------------------------------
revoke all on function app.dispute_limit_paise(uuid, uuid), app.dispute_room_paise(uuid, text),
  app.adjustment_event(public.ticket_adjustments, text, text), app.adjustment_applied(uuid, uuid, uuid, text),
  app.adjustments_invoiced(uuid, uuid), app.adjustment_credit_decided(uuid, boolean) from public, anon, authenticated;
revoke all on function public.ops_propose_adjustment(uuid, text, bigint, text), public.ops_decide_adjustment(uuid, boolean, text),
  public.ops_withdraw_adjustment(uuid, text), public.ops_dispute_money(uuid), public.ops_apply_adjustment(uuid) from public, anon;
grant execute on function public.ops_propose_adjustment(uuid, text, bigint, text), public.ops_decide_adjustment(uuid, boolean, text),
  public.ops_withdraw_adjustment(uuid, text), public.ops_dispute_money(uuid), public.ops_apply_adjustment(uuid) to authenticated;


-- Record history for the new table.
select app.patch_function('app.table_module(text)', 'in (''tickets'', ''ticket_events'')', 'in (''tickets'', ''ticket_events'', ''ticket_adjustments'')');
