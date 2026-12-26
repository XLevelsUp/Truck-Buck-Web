-- Rollback for 20261209090100_ops_comms_inbound.sql (Phase 7 F2: inbound WhatsApp).
-- Removes conversations, the inbound and delivery-status functions, the
-- attachment access check and the business-number map, and restores the
-- Phase 5 app.accept_offer (agents only). Inbound interactions stay, without
-- their conversation link. Files in the inbound-media bucket and the bucket
-- itself are left for a manual clean-up (Storage forbids deleting a bucket
-- that has files). The Vault secret comms_webhook_secret is left in place.

drop function if exists public.ops_message_media_access(uuid);
drop function if exists public.svc_webhook_secret();
drop function if exists public.svc_update_delivery_status(text, text, text, text, timestamptz);
drop function if exists public.svc_ingest_whatsapp(text, text, text, text, text, jsonb, text, timestamptz);
drop function if exists app.parse_offer_reply(text);
drop function if exists app.normalise_e164(text);

create or replace function app.accept_offer(p_offer uuid, p_rate bigint, p_via text, p_staff uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_o public.booking_offers;
  v_b public.bookings;
  v_other record;
begin
  select * into v_o from public.booking_offers where id = p_offer;
  select * into v_b from public.bookings where id = v_o.booking_id for update;
  select * into v_o from public.booking_offers where id = p_offer;
  if v_b.status <> 'offered' or exists (select 1 from public.booking_offers o
       where o.booking_id = v_b.id and o.status = 'accepted') then
    raise exception 'This load is already assigned to another transporter' using errcode = 'P0001',
      hint = 'already_accepted';
  end if;
  if v_o.status not in ('pending', 'countered') then
    raise exception 'This offer is % and can''t be accepted', v_o.status using errcode = '23514', hint = 'invalid_state';
  end if;

  perform set_config('app.reason', 'Offer accepted at Rs ' || to_char(p_rate / 100.0, 'FM99,99,99,990'), true);
  update public.booking_offers set status = 'accepted', accepted_rate_paise = p_rate,
    responded_at = coalesce(responded_at, now()), responded_via = coalesce(p_via, responded_via)
  where id = p_offer;
  perform public.ops_transition_booking(v_b.id, 'accepted', null,
    jsonb_build_object('transporter_id', v_o.transporter_id));
  perform set_config('app.reason', 'Transporter cost from the accepted offer', true);
  update public.bookings set transporter_cost_paise = p_rate,
    accepted_at = now()
  where id = v_b.id;

  for v_other in
    select o.id, o.transporter_id from public.booking_offers o
    where o.booking_id = v_b.id and o.id <> p_offer and o.status in ('pending', 'countered')
  loop
    perform set_config('app.reason', 'Load assigned to another transporter', true);
    update public.booking_offers set status = 'withdrawn', decline_reason = 'Already assigned' where id = v_other.id;
    perform app.queue_transporter_message(v_b.client_account_id, v_other.transporter_id, v_b.id, 'load_taken',
      'Load ' || v_b.ref || ' is already assigned. Thank you.', p_staff);
  end loop;
end;
$$;
drop function if exists app.system_accept_booking(uuid, uuid, text);

drop index if exists public.interactions_conversation_idx;
alter table public.interactions drop column if exists conversation_id;
drop table if exists public.conversations;
drop table if exists private.whatsapp_numbers;
