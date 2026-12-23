-- Rollback of 20261225090000_portal_truck_owners.sql.
-- Refuses while PODs sent in by owners exist: the old source rule has no
-- 'owner'. Transporters, trucks, drivers, papers and bank details that owners
-- added stay; they are ordinary console records.

select set_config('app.reason', 'Rollback FR8 parity phase 6', true);

do $$
begin
  if exists (select 1 from public.pods where source = 'owner') then
    raise exception 'PODs sent in by truck owners exist. Re-record them as agent PODs before rolling back.';
  end if;
end $$;

-- portal_me as phase 5 left it.
create or replace function public.portal_me()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile jsonb;
  v_company jsonb;
begin
  if v_uid is null then
    raise exception 'Sign in first' using errcode = '42501', hint = 'not_signed_in';
  end if;
  if app.is_any_staff() then
    raise exception 'Staff accounts cannot use the customer portal' using errcode = '42501', hint = 'staff_account';
  end if;
  select jsonb_build_object('full_name', p.full_name, 'roles', to_jsonb(p.roles), 'status', p.status,
      'phone_masked', app.mask_phone(p.phone_e164))
    into v_profile
  from public.mobile_profiles p where p.user_id = v_uid;
  select jsonb_build_object('name', s.name, 'gstin', s.gstin, 'city', s.billing_address ->> 'city',
      'ref', s.ref, 'role', m.role)
    into v_company
  from public.portal_memberships m
  join public.shippers s on s.id = m.shipper_id
  where m.user_id = v_uid and m.active;
  return jsonb_build_object(
    'phone_masked', app.mask_phone(app.portal_phone()),
    'profile', v_profile,
    'company', v_company,
    'next', case
      when v_profile is null then 'sign_up'
      when v_profile ->> 'status' <> 'active' then 'blocked'
      when v_company is not null then 'ready'
      when exists (select 1 from public.portal_team_invites i where i.phone_e164 = app.portal_phone()
                   and i.status = 'invited' and i.expires_at > now()) then 'invite'
      when v_profile -> 'roles' ? 'shipper' then 'company'
      else 'truck_owner'
    end);
end;
$$;
revoke all on function public.portal_me() from public, anon;
grant execute on function public.portal_me() to authenticated;

drop function if exists public.ops_revoke_owner_access(uuid, text);
drop function if exists public.ops_grant_owner_access(uuid, uuid);
drop function if exists public.ops_owner_access(uuid);
drop function if exists public.ops_set_load_board(uuid, boolean, bigint);
drop function if exists public.ops_load_board(uuid);
drop function if exists public.portal_owner_money();
drop function if exists public.portal_owner_trip_file(text, text, uuid);
drop function if exists public.portal_owner_lr_document(text);
drop function if exists public.portal_owner_submit_pod(text, jsonb);
drop function if exists public.portal_owner_save_signed_lr(text, text);
drop function if exists public.portal_owner_trip_upload_path(text, text, text);
drop function if exists public.portal_owner_assign(text, uuid, uuid);
drop function if exists public.portal_owner_trip(text);
drop function if exists public.portal_owner_trips(integer, integer);
drop function if exists app.owner_trip_row(public.bookings);
drop function if exists public.portal_owner_decline(text, text);
drop function if exists public.portal_owner_accept(text, bigint);
drop function if exists public.portal_owner_loads(jsonb);
drop function if exists app.owner_load_json(public.bookings, bigint, text, public.booking_offers);
drop function if exists app.board_rate(public.bookings);
drop function if exists app.board_is_open(public.bookings);
drop function if exists public.portal_owner_send_for_review();
drop function if exists public.portal_owner_set_bank(text, text, text, text);
drop function if exists public.portal_owner_add_paper(jsonb);
drop function if exists public.portal_owner_paper_path(text, uuid, text, text);
drop function if exists app.owner_paper_target(text, uuid, text);
drop function if exists public.portal_owner_set_driver(uuid, boolean);
drop function if exists public.portal_owner_add_driver(jsonb);
drop function if exists public.portal_owner_set_truck(uuid, text);
drop function if exists public.portal_owner_add_truck(jsonb);
drop function if exists public.portal_owner_fleet();
drop function if exists public.portal_owner_update(jsonb);
drop function if exists public.portal_owner();
drop function if exists app.owner_has_ready_truck(uuid, text, date);
drop function if exists app.owner_missing(public.transporters);
drop function if exists app.owner_doc(text, uuid, text);
drop function if exists public.portal_join_transporter(uuid);
drop function if exists public.portal_register_transporter(jsonb);
drop function if exists app.clean_truck_types(text[]);
drop function if exists app.clean_lanes(jsonb);
drop function if exists app.owner_move_booking(uuid, text, text);
drop function if exists app.owner_booking(text, boolean);
drop function if exists app.owner_transporter(boolean);
drop function if exists app.owner_member();

drop table if exists public.transporter_portal_access;

alter table public.pods drop constraint pods_source_check;
alter table public.pods add constraint pods_source_check
  check (source in ('agent', 'whatsapp', 'driver_app', 'shipper'));

alter table public.bookings
  drop column if exists board_open,
  drop column if exists board_rate_paise;

delete from public.settings where key = 'load_board';
