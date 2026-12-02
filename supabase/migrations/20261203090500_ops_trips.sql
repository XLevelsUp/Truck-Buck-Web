-- Ops blueprint (6/9): trips, trip events, check-calls, POD.
--
-- A trip is the execution of one booking (truck + driver on the road).
-- trip_events is the timeline: status updates, locations, ETA changes, notes
-- and exceptions, each with its source (call, WhatsApp, driver app, GPS,
-- agent). check_calls are the agent's scheduled follow-ups (phase 6 adds the
-- pg_cron rules that create them).
-- Rollback: supabase/rollbacks/20261203090500_ops_trips.down.sql

create table public.trips (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  booking_id          uuid not null unique,
  truck_id            uuid not null,
  driver_id           uuid not null,
  started_at          timestamptz,
  ended_at            timestamptz,
  last_event_at       timestamptz,
  last_location_text  text,
  last_lat            double precision,
  last_lng            double precision,
  eta                 timestamptz,
  delay_risk          text not null default 'none' check (delay_risk in ('none', 'low', 'medium', 'high')),
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (id, client_account_id),
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id),
  foreign key (truck_id, client_account_id) references public.trucks (id, client_account_id),
  foreign key (driver_id, client_account_id) references public.drivers (id, client_account_id)
);

create table public.trip_events (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  trip_id             uuid not null,
  kind                text not null check (kind in ('status', 'location', 'eta', 'note', 'exception', 'detention')),
  state               text references public.booking_states (key),
  location_text       text,
  lat                 double precision,
  lng                 double precision,
  eta                 timestamptz,
  exception_type      text check (exception_type is null or exception_type in ('delay', 'breakdown', 'accident',
                        'route_deviation', 'shipper_not_ready', 'unloading_delay', 'damage_shortage',
                        'wrong_address', 'driver_unreachable')),
  severity            text check (severity is null or severity in ('low', 'medium', 'high', 'critical')),
  source              text not null default 'agent' check (source in ('call', 'whatsapp', 'driver_app', 'gps', 'agent')),
  confidence          numeric(3, 2) check (confidence is null or confidence between 0 and 1),
  payload             jsonb not null default '{}'::jsonb,
  occurred_at         timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  foreign key (trip_id, client_account_id) references public.trips (id, client_account_id),
  check (kind <> 'exception' or exception_type is not null)
);
create index trip_events_trip_idx on public.trip_events (trip_id, occurred_at desc);

create table public.check_calls (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  trip_id             uuid not null,
  due_at              timestamptz not null,
  rule                text not null default 'manual',
  assigned_to         uuid references public.staff (id),
  done_at             timestamptz,
  outcome             text check (outcome is null or outcome in ('reached', 'on_the_way', 'delayed', 'issue',
                        'not_reachable', 'rescheduled')),
  notes               text,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  foreign key (trip_id, client_account_id) references public.trips (id, client_account_id),
  check (done_at is null or outcome is not null)
);
create index check_calls_queue_idx on public.check_calls (client_account_id, due_at) where done_at is null;

create table public.pods (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  booking_id          uuid not null,
  received_by         text,
  received_at         timestamptz,
  packages_received   integer check (packages_received is null or packages_received >= 0),
  shortage_notes      text,
  damage_notes        text,
  attachment_ids      uuid[] not null default '{}',
  status              text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  verified_by         uuid references public.staff (id),
  verified_at         timestamptz,
  rejection_reason    text,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id),
  check (status <> 'verified' or (verified_by is not null and verified_at is not null)),
  check (status <> 'rejected' or char_length(coalesce(rejection_reason, '')) >= 5)
);
create index pods_booking_idx on public.pods (booking_id);

select app.setup_ops_table('public.trips', 'trips');
select app.setup_ops_table('public.trip_events', 'trips');
select app.setup_ops_table('public.check_calls', 'trips');
select app.setup_ops_table('public.pods', 'trips');

-- Verifying a POD is an approval, not an edit.
create or replace function app.pods_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status is distinct from old.status and new.status in ('verified', 'rejected')
    and not app.has_permission(new.client_account_id, 'trips.approve')
    and audit.db_role() = 'authenticated' then
    raise exception 'Only roles with trips.approve verify or reject a POD' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger pods_guard before update on public.pods for each row execute function app.pods_guard();
