-- Rollback of 20261222090000_portal_shipper_booking.sql.
-- Portal bookings are cancelled first: the 'requested' state cannot be
-- removed while a booking is in it.

drop function if exists public.portal_catalogue();
drop function if exists public.portal_answer_truck_check(text, boolean, text);
drop function if exists public.portal_cancel_booking(text, text);
drop function if exists public.portal_booking(text);
drop function if exists app.portal_own_booking(text, boolean);
drop function if exists public.portal_bookings(integer, integer);
drop function if exists app.portal_booking_json(public.bookings);
drop function if exists public.portal_create_booking_as(uuid, jsonb);
drop function if exists public.portal_quote_inputs(text, text, text);
drop function if exists public.portal_register_shipper(text, text, text);
drop function if exists public.portal_me();
drop function if exists app.pick_shipper_agent(uuid);
drop trigger if exists bookings_truck_check on public.bookings;
drop function if exists app.bookings_truck_check();

select set_config('app.reason', 'Rollback: portal requests cancelled', true);
select set_config('app.booking_transition', 'on', true);
update public.bookings set status = 'cancelled', status_reason = 'Portal rolled back'
where status = 'requested';
select set_config('app.booking_transition', 'off', true);

alter table public.bookings
  drop column if exists truck_check_note,
  drop column if exists truck_check_at,
  drop column if exists truck_check,
  drop column if exists truck_check_due_at,
  drop column if exists price_is_sample,
  drop column if exists price_basis,
  drop column if exists payment_option,
  drop column if exists owner_staff_id,
  drop column if exists requested_by;
update public.bookings set confirmed_via = null where confirmed_via = 'portal';
alter table public.bookings drop constraint bookings_confirmed_via_check;
alter table public.bookings add constraint bookings_confirmed_via_check
  check (confirmed_via is null or confirmed_via in ('call', 'whatsapp', 'link'));

delete from public.booking_transitions where from_state = 'requested';
delete from public.booking_states where key = 'requested';

drop function if exists app.portal_phone();
drop function if exists app.portal_member();
drop function if exists app.portal_setting(text, integer);
delete from public.site_config where key = 'portal';
drop table if exists public.portal_memberships;

alter policy "staff read booking states" on public.booking_states using (true);
alter policy "staff read booking transitions" on public.booking_transitions using (true);
alter policy "document_types_read" on public.document_types using (true);
alter policy "staff read exception playbooks" on public.exception_playbooks using (true);
alter policy "staff read finance accounts" on public.finance_accounts using (true);
alter policy "staff read gst states" on public.gst_states using (true);
alter policy "staff read the permission catalogue" on public.permissions using (true);
drop function if exists app.is_any_staff();
