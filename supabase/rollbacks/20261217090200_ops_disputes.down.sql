-- Rollback for 20261217090200_ops_disputes.sql (Phase 8 F3).
-- Credit notes, invoice lines and deductions already made stay: they are in the
-- journal. Only the link to their ticket is lost.

select set_config('app.reason', 'Rollback of ops_disputes', true);
select app.patch_function('app.table_module(text)',
  'in (''tickets'', ''ticket_events'', ''ticket_adjustments'')',
  'in (''tickets'', ''ticket_events'')');
select app.patch_function('public.ops_ticket(uuid)',
  $x$    'money', case when v.booking_id is not null and v_edit then (select jsonb_build_object(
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
    'staff', coalesce($x$,
  '    ''staff'', coalesce(');
select app.patch_function('public.ops_tickets(uuid, text, text)',
  'when ''late'' then t.is_late
            when ''approval'' then exists (select 1 from public.ticket_adjustments a where a.ticket_id = t.id and a.status = ''proposed'')',
  'when ''late'' then t.is_late');
select app.patch_function('public.ops_tickets(uuid, text, text)',
  '''open'', count(*) filter (where is_open), ''approval'', (select count(distinct a.ticket_id) from public.ticket_adjustments a
          where a.client_account_id = p_account and a.status = ''proposed'')) from t)',
  '''open'', count(*) filter (where is_open)) from t)');
select app.patch_function('app.run_ticket_sweep()',
  't.status = ''resolved'' and not exists (select 1 from public.ticket_adjustments a where a.ticket_id = t.id and a.status in (''proposed'', ''approved''))',
  't.status = ''resolved''');
select app.patch_function('public.ops_move_ticket(uuid, text, text, text)',
  $x$  if p_to in ('resolved', 'closed') and exists (select 1 from public.ticket_adjustments a where a.ticket_id = p_id
      and (a.status = 'proposed' or (p_to = 'closed' and a.status = 'approved'))) then
    raise exception '%', case when p_to = 'resolved' then 'Money is waiting for approval. Decide or withdraw it first'
      else 'Finance has not applied the approved money yet' end using errcode = '23514', hint = 'invalid_state';
  end if;
  v_left := case when p_to = 'waiting_customer'$x$,
  '  v_left := case when p_to = ''waiting_customer''');
select app.patch_function('public.ops_decide_credit_note(uuid, boolean, text)',
  E'  perform app.adjustment_credit_decided(p_id, true);\n  perform app.sync_finance_state(v_c.booking_id);',
  '  perform app.sync_finance_state(v_c.booking_id);');
select app.patch_function('public.ops_decide_credit_note(uuid, boolean, text)',
  E'    perform app.adjustment_credit_decided(p_id, false);\n    return null;',
  '    return null;');
select app.patch_function('public.ops_issue_invoice(uuid, jsonb, text)',
  E'  perform app.adjustments_invoiced(p_booking, v_id);\n  perform app.sync_finance_state(p_booking);',
  '  perform app.sync_finance_state(p_booking);');
select app.patch_function('app.build_invoice(uuid, jsonb, text)',
  'jsonb_build_object(''source'', v_x ->> ''source'', ''dispute'', v_x ? ''dispute'', ''description''',
  'jsonb_build_object(''source'', v_x ->> ''source'', ''description''');
select app.patch_function('app.build_invoice(uuid, jsonb, text)',
  $x$    from jsonb_array_elements(coalesce(p_extras, '[]'::jsonb)) e
    union all
    select jsonb_build_object('source', 'deduction', 'dispute', true, 'amount_paise', a.amount_paise,
      'description', 'Credit agreed on ticket ' || t.ref)
    from public.ticket_adjustments a join public.tickets t on t.id = a.ticket_id
    where a.booking_id = p_booking and a.kind = 'credit_shipper' and a.status = 'approved' and a.invoice_id is null
$x$,
  E'    from jsonb_array_elements(coalesce(p_extras, ''[]''::jsonb)) e\n');

drop function if exists public.ops_propose_adjustment(uuid, text, bigint, text);
drop function if exists public.ops_decide_adjustment(uuid, boolean, text);
drop function if exists public.ops_withdraw_adjustment(uuid, text);
drop function if exists public.ops_dispute_money(uuid);
drop function if exists public.ops_apply_adjustment(uuid);
drop function if exists app.adjustments_invoiced(uuid, uuid);
drop function if exists app.adjustment_credit_decided(uuid, boolean);
drop function if exists app.adjustment_applied(uuid, uuid, uuid, text);
drop function if exists app.adjustment_event(public.ticket_adjustments, text, text);
drop function if exists app.dispute_room_paise(uuid, text);
drop function if exists app.dispute_limit_paise(uuid, uuid);
drop table public.ticket_adjustments;
delete from public.settings where key = 'dispute_approval_limits';
