-- Rolls back 20261223090000_portal_trip_documents.sql.
-- Files in the trip-documents bucket are kept: remove them by hand first if wanted.
select set_config('app.reason', 'Rollback FR8 parity phase 4', true);

drop function if exists public.ops_trip_document_file(uuid, text);
drop function if exists public.ops_lr_document(uuid);
drop function if exists public.ops_save_eway_bill(uuid, text, date, text);
drop function if exists public.ops_save_signed_lr(uuid, text);
drop function if exists public.ops_issue_lr(uuid);
drop function if exists public.ops_trip_papers(uuid);
drop function if exists public.portal_lr_document(text);
drop function if exists public.portal_document_file(text, text, uuid);
drop function if exists public.portal_eway_upload_path(text, text);
drop function if exists public.portal_save_eway_bill(text, text, date, text);
drop function if exists public.portal_open_help(text, text, text);
drop function if exists public.portal_share_link(text);
drop function if exists public.portal_trip(text);

-- Back to the phase 3 cancel: free, while the request waits for an agent.
drop function if exists public.portal_cancel_booking(text, text, bigint);
create or replace function public.portal_cancel_booking(p_ref text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.bookings := app.portal_own_booking(p_ref, true);
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if v.status <> 'requested' then
    raise exception 'Your agent has confirmed this booking. Call them to cancel.'
      using errcode = '23514', hint = 'cannot_cancel';
  end if;
  if char_length(v_reason) not between 3 and 300 then
    raise exception 'Tell us why you are cancelling' using errcode = '22023', hint = 'reason_required';
  end if;
  perform set_config('app.reason', 'Cancelled by the customer: ' || v_reason, true);
  perform set_config('app.booking_transition', 'on', true);
  update public.bookings set status = 'cancelled', status_changed_at = now(), sla_due_at = null,
    status_reason = 'Cancelled by the customer: ' || v_reason, cancellation_charge_paise = 0
  where id = v.id;
  perform set_config('app.booking_transition', 'off', true);
  insert into public.interactions (client_account_id, channel, direction, party_type, party_id, booking_id,
    summary, disposition)
  values (v.client_account_id, 'note', 'inbound', 'shipper', v.shipper_id, v.id,
    'Cancelled on the customer portal: ' || v_reason, 'cancelled');
  if v.owner_staff_id is not null then
    insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
    values (v.client_account_id, v.owner_staff_id, 'system', 'Online booking ' || v.ref || ' cancelled',
      'The customer cancelled: ' || v_reason, '/bookings/' || v.id);
  end if;
  return public.portal_booking(v.ref);
end;
$$;
revoke all on function public.portal_cancel_booking(text, text) from public, anon;
grant execute on function public.portal_cancel_booking(text, text) to authenticated;

-- Back to the hand-entered console charge (default 0).
drop function if exists public.ops_cancellation_quote(uuid);
drop function if exists public.ops_cancel_booking(uuid, text, bigint);
create or replace function public.ops_cancel_booking(p_id uuid, p_reason text, p_charge_paise bigint default 0)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid;
begin
  select client_account_id into v_account from public.bookings where id = p_id;
  if v_account is null or not app.has_permission(v_account, 'bookings.view') then
    raise exception 'Booking not found' using errcode = '42501';
  end if;
  if coalesce(p_charge_paise, 0) < 0 then
    raise exception 'The charge cannot be negative' using errcode = '23514';
  end if;
  perform public.ops_transition_booking(p_id, 'cancelled', p_reason);
  perform set_config('app.reason', btrim(p_reason), true);
  update public.bookings set cancellation_charge_paise = nullif(p_charge_paise, 0) where id = p_id;
end;
$$;
revoke all on function public.ops_cancel_booking(uuid, text, bigint) from public, anon;
grant execute on function public.ops_cancel_booking(uuid, text, bigint) to authenticated;

delete from public.tickets where source = 'portal';
alter table public.tickets drop constraint tickets_source_check;
alter table public.tickets add constraint tickets_source_check
  check (source in ('agent', 'call', 'whatsapp', 'exception'));

drop policy if exists trip_documents_upload on storage.objects;
drop trigger if exists bookings_issue_lr on public.bookings;
drop function if exists app.issue_lr_on_loaded();
drop function if exists app.issue_lr(uuid);
drop function if exists app.lr_details(uuid);
drop function if exists app.save_eway_bill(public.bookings, text, date, text);
drop function if exists app.trip_file_ok(public.bookings, text, text);
drop function if exists app.halting_charge(public.bookings, public.trips);
drop function if exists app.cancellation_charge(public.bookings);
drop table if exists public.lorry_receipts;
alter table public.bookings
  drop column if exists eway_bill_number,
  drop column if exists eway_bill_valid_until,
  drop column if exists eway_bill_path,
  drop column if exists eway_bill_at;
delete from public.ref_counters where prefix = 'LR';
delete from public.settings where key in ('cancellation_slabs', 'halting_per_day_paise', 'cancellation_reasons');
