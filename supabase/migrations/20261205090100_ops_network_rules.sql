-- Phase 3 directory and KYC (2/3): network rules.
--
--   * Transporter status changes only through ops_set_transporter_status:
--     lead -> documents_pending -> under_review need transporters.edit;
--     active / suspended / blacklisted need transporters.approve and a reason.
--     Activation needs an approved PAN document and at least one truck whose
--     dispatch documents are valid.
--   * Offers: a booking_offers row can only be pending or accepted for an
--     active transporter; a booking's truck must be dispatchable when it is
--     set or changed. Enforced by triggers, whoever writes.
--   * Trucks: blocked_reason shows why a truck cannot be dispatched.
--   * Expiry engine (pg_cron, 06:00 IST daily): marks lapsed documents
--     expired, refreshes truck block reasons, and creates one task per
--     document at 30, 15 and 7 days before expiry and on expiry.
--   * Shippers: usual_lanes, merged_into; quick create from a call
--     (name, phone, city) that returns the existing shipper when the phone is
--     already known.
-- Rollback: supabase/rollbacks/20261205090100_ops_network_rules.down.sql

select set_config('app.reason', 'Phase 3 defaults (ops_network_rules migration)', true);

-- ---------------------------------------------------------------------------
-- Transporter status
-- ---------------------------------------------------------------------------
revoke update (status, status_reason) on public.transporters from authenticated;

create or replace function app.transporters_status_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status not in ('lead', 'documents_pending')
       and coalesce(current_setting('app.transporter_status', true), '') <> 'on' then
      raise exception 'New transporters start as a lead or documents pending' using errcode = '42501';
    end if;
  elsif new.status is distinct from old.status
     and coalesce(current_setting('app.transporter_status', true), '') <> 'on' then
    raise exception 'Use ops_set_transporter_status to change a transporter''s status' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger transporters_status_guard before insert or update on public.transporters
  for each row execute function app.transporters_status_guard();

create or replace function public.ops_set_transporter_status(p_id uuid, p_status text, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.transporters;
  v_needs_approve boolean := p_status in ('active', 'suspended', 'blacklisted');
begin
  select * into v_row from public.transporters where id = p_id for update;
  if v_row.id is null
     or not app.has_permission(v_row.client_account_id, case when v_needs_approve then 'transporters.approve' else 'transporters.edit' end) then
    raise exception 'Not found or you cannot change this transporter''s status' using errcode = '42501';
  end if;
  if p_status not in ('lead', 'documents_pending', 'under_review', 'active', 'suspended', 'blacklisted') then
    raise exception 'Unknown status %', p_status using errcode = '22023';
  end if;
  if p_status = v_row.status then
    return;
  end if;
  if v_row.status = 'blacklisted' and not app.has_permission(v_row.client_account_id, 'transporters.approve') then
    raise exception 'Only an approver can lift a blacklist' using errcode = '42501';
  end if;
  if (v_needs_approve or v_row.status in ('suspended', 'blacklisted'))
     and coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required for this status change' using errcode = 'P0001', hint = 'reason_required';
  end if;
  if p_status = 'active' then
    if not exists (select 1 from public.documents d
                   where d.owner_type = 'transporter' and d.owner_id = p_id
                     and d.doc_type = 'pan' and d.status = 'approved') then
      raise exception 'Approve the transporter''s PAN before activating' using errcode = 'P0001', hint = 'pan_required';
    end if;
    if not exists (select 1 from public.trucks t
                   where t.transporter_id = p_id
                     and coalesce(t.insurance_expiry, '-infinity') >= current_date
                     and coalesce(t.permit_expiry, '-infinity') >= current_date
                     and coalesce(t.fitness_expiry, '-infinity') >= current_date
                     and coalesce(t.rc_expiry, '-infinity') >= current_date) then
      raise exception 'At least one truck needs valid RC, insurance, permit and fitness before activating'
        using errcode = 'P0001', hint = 'truck_required';
    end if;
  end if;

  perform set_config('app.reason', coalesce(btrim(p_reason), 'Status ' || p_status), true);
  perform set_config('app.transporter_status', 'on', true);
  update public.transporters
  set status = p_status,
      status_reason = case when p_status in ('suspended', 'blacklisted') then btrim(p_reason) else null end
  where id = p_id;
  perform set_config('app.transporter_status', 'off', true);

  -- Pending offers to a transporter that is no longer active are withdrawn.
  if p_status <> 'active' then
    update public.booking_offers set status = 'withdrawn', decline_reason = 'Transporter ' || p_status
    where transporter_id = p_id and status in ('pending', 'countered');
  end if;
end;
$$;
revoke all on function public.ops_set_transporter_status(uuid, text, text) from public, anon;
grant execute on function public.ops_set_transporter_status(uuid, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Offers and truck assignment
-- ---------------------------------------------------------------------------
create or replace function app.booking_offers_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status in ('pending', 'countered', 'accepted')
     and (tg_op = 'INSERT' or new.status is distinct from old.status or new.transporter_id is distinct from old.transporter_id)
     and not exists (select 1 from public.transporters t where t.id = new.transporter_id and t.status = 'active') then
    raise exception 'Loads can only be offered to active transporters' using errcode = 'P0001', hint = 'transporter_inactive';
  end if;
  return new;
end;
$$;
create trigger booking_offers_guard before insert or update on public.booking_offers
  for each row execute function app.booking_offers_guard();

create or replace function app.bookings_truck_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.truck_id is not null
     and (tg_op = 'INSERT' or new.truck_id is distinct from old.truck_id)
     and not app.truck_is_dispatchable(new.truck_id, coalesce(new.pickup_window_start::date, current_date)) then
    raise exception 'This truck cannot be dispatched: transporter not active or documents not valid'
      using errcode = 'P0001', hint = 'truck_not_dispatchable';
  end if;
  return new;
end;
$$;
create trigger bookings_truck_guard before insert or update of truck_id on public.bookings
  for each row execute function app.bookings_truck_guard();

-- ---------------------------------------------------------------------------
-- Trucks: why a truck is blocked
-- ---------------------------------------------------------------------------
alter table public.trucks add column blocked_reason text;
grant select (blocked_reason) on public.trucks to authenticated;

create or replace function app.truck_block_reason(p_truck public.trucks, p_on date default current_date)
returns text
language sql
stable
set search_path = ''
as $$
  select nullif(concat_ws(', ',
    case when coalesce(p_truck.rc_expiry, '-infinity') < p_on then 'RC' end,
    case when coalesce(p_truck.insurance_expiry, '-infinity') < p_on then 'insurance' end,
    case when coalesce(p_truck.permit_expiry, '-infinity') < p_on then 'permit' end,
    case when coalesce(p_truck.fitness_expiry, '-infinity') < p_on then 'fitness' end
  ), '') || ' missing or expired'
$$;

create or replace function app.trucks_block_reason()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.blocked_reason := app.truck_block_reason(new);
  return new;
end;
$$;
create trigger trucks_block_reason before insert or update of rc_expiry, insurance_expiry, permit_expiry, fitness_expiry
  on public.trucks for each row execute function app.trucks_block_reason();

update public.trucks t set blocked_reason = app.truck_block_reason(t)
where blocked_reason is distinct from app.truck_block_reason(t);

-- ---------------------------------------------------------------------------
-- Expiry engine
-- ---------------------------------------------------------------------------
create or replace function app.run_document_expiry(p_on date default (now() at time zone 'Asia/Kolkata')::date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc record;
  v_stage integer;
  v_count integer := 0;
begin
  perform set_config('app.reason', 'Daily document expiry check', true);

  for v_doc in
    select d.*, dt.label,
      case d.owner_type
        when 'truck' then (select vehicle_number from public.trucks where id = d.owner_id)
        when 'driver' then (select name from public.drivers where id = d.owner_id)
        when 'transporter' then (select name from public.transporters where id = d.owner_id)
        when 'shipper' then (select name from public.shippers where id = d.owner_id)
      end as owner_label
    from public.documents d
    join public.document_types dt on dt.key = d.doc_type
    where d.status = 'approved' and d.expires_on is not null and d.expires_on <= p_on + 30
  loop
    v_stage := case
      when v_doc.expires_on < p_on then 0
      when v_doc.expires_on <= p_on + 7 then 7
      when v_doc.expires_on <= p_on + 15 then 15
      else 30 end;
    continue when v_doc.expiry_stage is not null and v_doc.expiry_stage <= v_stage;

    update public.documents
    set expiry_stage = v_stage,
        status = case when v_stage = 0 then 'expired' else status end
    where id = v_doc.id;

    insert into public.tasks (client_account_id, kind, title, related_type, related_id, priority, due_at)
    values (v_doc.client_account_id, 'document_expiry',
      case when v_stage = 0
        then v_doc.label || ' expired: ' || coalesce(v_doc.owner_label, v_doc.owner_type)
        else v_doc.label || ' expires in ' || (v_doc.expires_on - p_on) || ' days: ' || coalesce(v_doc.owner_label, v_doc.owner_type)
      end,
      'documents', v_doc.id,
      case v_stage when 0 then 'urgent' when 7 then 'high' else 'normal' end,
      (v_doc.expires_on::timestamp at time zone 'Asia/Kolkata'));
    v_count := v_count + 1;
  end loop;

  update public.trucks t set blocked_reason = app.truck_block_reason(t, p_on)
  where blocked_reason is distinct from app.truck_block_reason(t, p_on);

  return v_count;
end;
$$;
revoke all on function app.run_document_expiry(date) from public, anon, authenticated;
grant execute on function app.run_document_expiry(date) to service_role;

-- 00:30 UTC = 06:00 IST.
select cron.schedule('ops-document-expiry', '30 0 * * *', 'select app.run_document_expiry()');

-- ---------------------------------------------------------------------------
-- Verification tasks for new uploads (the desk queue also reads documents).
-- ---------------------------------------------------------------------------
create or replace function app.documents_verification_task()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.tasks (client_account_id, kind, title, related_type, related_id, priority, due_at)
  select new.client_account_id, 'verification', 'Review ' || dt.label, 'documents', new.id, 'normal', new.review_due_at
  from public.document_types dt where dt.key = new.doc_type;
  return new;
end;
$$;
create trigger documents_verification_task after insert on public.documents
  for each row when (new.storage_path is not null)
  execute function app.documents_verification_task();

-- ---------------------------------------------------------------------------
-- Shippers: lanes, merge marker, quick create from a call
-- ---------------------------------------------------------------------------
alter table public.shippers
  add column usual_lanes jsonb not null default '[]'::jsonb,
  add column merged_into uuid references public.shippers (id);
alter table public.transporters
  add column merged_into uuid references public.transporters (id);
grant select (usual_lanes, merged_into) on public.shippers to authenticated;
grant insert (usual_lanes) , update (usual_lanes) on public.shippers to authenticated;
grant select (merged_into) on public.transporters to authenticated;

create or replace function public.ops_quick_create_shipper(p_account uuid, p_name text, p_phone text, p_city text)
returns table (shipper_id uuid, existing boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_phone text := '+91' || right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 10);
  v_id uuid;
begin
  if not app.has_permission(p_account, 'shippers.create') then
    raise exception 'You cannot create shippers' using errcode = '42501';
  end if;
  if v_phone !~ '^\+91[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit Indian mobile number' using errcode = '22023', hint = 'phone_invalid';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) < 2 or char_length(btrim(coalesce(p_city, ''))) < 2 then
    raise exception 'Name and city are required' using errcode = '22023';
  end if;

  select c.shipper_id into v_id from public.shipper_contacts c
  where c.client_account_id = p_account and c.phone_e164 = v_phone;
  if v_id is not null then
    return query select v_id, true;
    return;
  end if;

  insert into public.shippers (client_account_id, name, billing_address, tags)
  values (p_account, btrim(p_name), jsonb_build_object('city', btrim(p_city)), array['quick_created'])
  returning id into v_id;
  insert into public.shipper_contacts (client_account_id, shipper_id, name, phone_e164, is_primary)
  values (p_account, v_id, btrim(p_name), v_phone, true);
  return query select v_id, false;
end;
$$;
revoke all on function public.ops_quick_create_shipper(uuid, text, text, text) from public, anon;
grant execute on function public.ops_quick_create_shipper(uuid, text, text, text) to authenticated, service_role;

-- Transporter performance for the record page (acceptance and on-time).
create or replace function public.ops_transporter_stats(p_id uuid)
returns table (offers integer, accepted integer, acceptance_pct numeric, trips integer, on_time_pct numeric,
               trucks integer, dispatchable_trucks integer)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    (select count(*)::int from public.booking_offers o where o.transporter_id = p_id),
    (select count(*)::int from public.booking_offers o where o.transporter_id = p_id and o.status = 'accepted'),
    (select round(100.0 * count(*) filter (where o.status = 'accepted') / nullif(count(*) filter (where o.status <> 'pending'), 0), 1)
       from public.booking_offers o where o.transporter_id = p_id),
    (select count(*)::int from public.bookings b where b.transporter_id = p_id and b.status in ('unloaded', 'pod_collected', 'pod_verified', 'invoiced', 'paid', 'settled', 'closed')),
    -- Provisional on-time measure: finished trips never flagged at delay risk
    -- (phase 6 replaces it with promised vs actual delivery time).
    (select round(100.0 * count(*) filter (where tr.delay_risk = 'none') / nullif(count(*), 0), 1)
       from public.trips tr join public.bookings b on b.id = tr.booking_id
       where b.transporter_id = p_id and b.status in ('unloaded', 'pod_collected', 'pod_verified', 'invoiced', 'paid', 'settled', 'closed')),
    (select count(*)::int from public.trucks t where t.transporter_id = p_id),
    (select count(*)::int from public.trucks t where t.transporter_id = p_id and app.truck_is_dispatchable(t.id))
$$;
revoke all on function public.ops_transporter_stats(uuid) from public, anon;
grant execute on function public.ops_transporter_stats(uuid) to authenticated, service_role;
