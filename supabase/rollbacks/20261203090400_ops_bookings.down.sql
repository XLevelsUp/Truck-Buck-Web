-- Reverses 20261203090400_ops_bookings.sql. Website leads are untouched.
drop trigger if exists leads_create_enquiry on public.leads;
drop function if exists app.enquiry_from_lead();
drop function if exists public.ops_transition_booking(uuid, text, text, jsonb);
drop table if exists public.booking_offers;
drop table if exists public.booking_stops;
drop table if exists public.bookings;
drop function if exists app.bookings_status_guard();
drop table if exists public.quotes;
drop table if exists public.enquiries;
drop table if exists public.booking_transitions;
drop table if exists public.booking_states;
delete from public.ref_counters where prefix in ('EN', 'QT', 'BK');
