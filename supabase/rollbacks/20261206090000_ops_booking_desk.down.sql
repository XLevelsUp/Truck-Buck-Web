-- Rollback for 20261206090000_ops_booking_desk.sql
drop function if exists public.ops_shipper_context(uuid);
drop function if exists public.ops_booking_timeline(uuid);
drop function if exists public.ops_cancel_booking(uuid, text, bigint);
drop function if exists public.ops_prepare_quote_send(uuid, bigint);
drop function if exists public.ops_create_booking(jsonb);
drop function if exists app.booking_stop_from(jsonb, text);
drop function if exists public.ops_claim_enquiry(uuid, boolean);
drop trigger if exists enquiries_assign on public.enquiries;
drop function if exists app.enquiries_assign();
drop function if exists public.ops_decide_fare_approval(uuid, boolean, text);
drop function if exists public.ops_request_fare_approval(uuid, bigint, text);
drop function if exists app.check_quote_fare(public.quotes, bigint);
drop table if exists public.approval_requests;
drop function if exists app.fare_floor_paise(uuid, bigint);
drop function if exists app.fare_adjust_limit_pct(uuid);
drop function if exists public.ops_quote_inputs(uuid, text, uuid, text, text);
drop function if exists public.ops_save_quote_as(uuid, jsonb);
alter table public.bookings
  drop column if exists confirmed_via,
  drop column if exists confirmation_ref,
  drop column if exists cancellation_charge_paise;
alter table public.quotes
  drop column if exists suggested_fare_paise,
  drop column if exists gst_pct,
  drop column if exists distance_km,
  drop column if exists distance_source,
  drop column if exists pickup_label,
  drop column if exists drop_label,
  drop column if exists from_city,
  drop column if exists to_city,
  drop column if exists pickup_at,
  drop column if exists contract_rate_id,
  drop column if exists pdf_path,
  drop column if exists sent_at;
-- Restore the phase 1 column grants on quotes.
grant insert (client_account_id, enquiry_id, shipper_id, truck_type_slug, shipper_fare_paise,
  transporter_target_paise, rate_card_version, breakdown, valid_until, status, approved_by)
  on public.quotes to authenticated;
grant update (enquiry_id, shipper_id, truck_type_slug, shipper_fare_paise, transporter_target_paise,
  rate_card_version, breakdown, valid_until, status, approved_by)
  on public.quotes to authenticated;
drop function if exists app.setting_num(uuid, text, numeric);
delete from public.message_templates where key = 'quote_sent';
delete from public.settings where key in ('fare_adjust_limits', 'target_cost_pct', 'quote_valid_hours');
-- The quote-pdfs bucket is left in place (it may hold files); delete it by hand if needed.
