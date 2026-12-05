-- Rollback for 20261207090000_ops_dispatch.sql (Phase 5 dispatch).
-- Offers, approvals and messages created while it was live stay; counter
-- approval requests are deleted because the old check does not allow them.

begin;

select cron.unschedule('ops-dispatch-sweep');

drop trigger if exists bookings_release_truck on public.bookings;
drop function if exists app.release_truck_on_cancel();
drop function if exists public.ops_dispatch_metrics(uuid, date, date);
drop function if exists app.run_dispatch_sweep();
drop function if exists public.ops_change_assignment(uuid, uuid, uuid, text);
drop function if exists public.ops_assign_truck(uuid, uuid, uuid, timestamptz);
drop function if exists app.queue_assignment_messages(uuid, text, uuid);
drop function if exists app.check_driver(public.bookings, uuid);
drop function if exists public.ops_assignable(uuid);
drop function if exists public.ops_withdraw_offer(uuid, text);
drop function if exists public.ops_request_counter_approval(uuid, text);
drop function if exists public.ops_accept_counter(uuid);
drop function if exists public.ops_record_offer_response(uuid, text, text, bigint, timestamptz, text);
drop function if exists app.cost_within_margin(public.bookings, bigint);
drop function if exists app.accept_offer(uuid, bigint, text, uuid);
drop function if exists public.ops_offer_booking(uuid, uuid[], bigint, text, boolean);
drop function if exists app.create_offers(public.bookings, uuid[], bigint, text, integer, uuid);
drop function if exists app.queue_transporter_message(uuid, uuid, uuid, text, text, uuid);
drop function if exists public.ops_booking_offers(uuid);
drop function if exists public.ops_dispatch_queue(uuid);
drop function if exists public.ops_dispatch_candidates(uuid, integer);
drop function if exists app.dispatch_candidates(uuid, integer);
drop function if exists app.booking_target_paise(public.bookings);
drop function if exists app.booking_route(uuid);
drop function if exists app.distance_km(double precision, double precision, double precision, double precision);

-- Phase 4 version of the approval decision (fares only).
create or replace function public.ops_decide_fare_approval(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.approval_requests;
  v_me uuid;
begin
  select * into v_req from public.approval_requests where id = p_id for update;
  if not found or not app.has_permission(v_req.client_account_id, 'bookings.approve') then
    raise exception 'Only a team lead or manager can decide fare approvals' using errcode = '42501';
  end if;
  v_me := app.my_staff_id(v_req.client_account_id);
  if v_me = v_req.requested_by then
    raise exception 'You cannot approve your own request' using errcode = '42501', hint = 'maker_checker';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'This request was already %', v_req.status using errcode = '23514';
  end if;
  if not p_approve and coalesce(char_length(btrim(p_note)), 0) < 5 then
    raise exception 'Give a reason for rejecting' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', coalesce(nullif(btrim(p_note), ''), 'Fare approved'), true);
  update public.approval_requests set
    status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = v_me, decided_at = now(), decision_note = nullif(btrim(p_note), '')
  where id = p_id;
  insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
  select v_req.client_account_id, v_req.requested_by, 'approval',
    case when p_approve then 'Fare approved' else 'Fare rejected' end,
    coalesce(nullif(btrim(p_note), ''), 'Rs ' || to_char(v_req.requested_fare_paise / 100.0, 'FM99,99,99,990')),
    '/bookings/new?quote=' || v_req.quote_id;
end;
$$;

select set_config('app.reason', 'Rollback of Phase 5 dispatch', true);
delete from public.approval_requests where kind = 'counter_above_margin';
drop index if exists public.approval_requests_offer_idx;
alter table public.approval_requests drop constraint approval_requests_kind_check;
alter table public.approval_requests drop column offer_id;
alter table public.approval_requests alter column quote_id set not null;
alter table public.approval_requests add constraint approval_requests_kind_check check (kind = 'fare_below_floor');

drop index if exists public.booking_offers_transporter_idx;
drop index if exists public.booking_offers_expiry_idx;
drop index if exists public.bookings_transporter_status_idx;
drop index if exists public.bookings_dispatch_queue_idx;
alter table public.booking_offers
  drop column score, drop column score_breakdown, drop column batch, drop column call_outcome,
  drop column call_back_at, drop column responded_via, drop column accepted_rate_paise;
grant insert, update on public.booking_offers to authenticated;
alter table public.bookings
  drop column first_offered_at, drop column accepted_at, drop column assigned_at,
  drop column auto_cascade, drop column escalated_at;

drop table if exists public.shipper_transporter_rules;

delete from public.message_templates where key in ('load_offer', 'load_taken', 'truck_assigned', 'truck_changed',
  'driver_assigned', 'driver_changed') and status = 'draft';
delete from public.settings where key in ('offer_batch_size', 'min_margin_pct', 'dispatch_home_radius_km');

commit;
