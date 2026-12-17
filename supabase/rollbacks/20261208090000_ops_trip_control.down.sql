-- Rollback for 20261208090000_ops_trip_control.sql (Phase 6: trip control tower).
-- Removes the Phase 6 functions, tables, columns, bucket policy, cron job,
-- templates and settings, and restores the Phase 5 release_truck_on_cancel.
-- Files already in the pod-files bucket are left for a manual clean-up.

select cron.unschedule('ops-trip-sweep')
where exists (select 1 from cron.job where jobname = 'ops-trip-sweep');

drop function if exists app.run_trip_sweep();
drop function if exists app.next_check_call(text, public.trips, timestamptz, numeric, numeric);
drop function if exists app.ingest_trip_ping(uuid, double precision, double precision, text, timestamptz);
drop function if exists app.ingest_driver_message(text, text, jsonb);
drop function if exists app.parse_driver_reply(text);
drop function if exists public.site_tracking_view(text, text);
drop function if exists public.ops_revoke_tracking_link(uuid, text);
drop function if exists public.ops_create_tracking_link(uuid, boolean);
drop function if exists public.ops_pod_file_access(uuid);
drop function if exists public.ops_pods_to_verify(uuid);
drop function if exists public.ops_verify_pod(uuid, boolean, text);
drop function if exists public.ops_submit_pod(uuid, jsonb);
drop function if exists public.ops_trip_detail(uuid);
drop function if exists public.ops_trip_board(uuid);
drop function if exists public.ops_reschedule_check_call(uuid, timestamptz, text);
drop function if exists public.ops_claim_trip(uuid, boolean);
drop function if exists public.ops_update_trip(uuid, jsonb);
drop function if exists app.state_template(text);
drop function if exists public.ops_resolve_exception(uuid, text);
drop function if exists public.ops_update_exception(uuid, jsonb, uuid, text, text);
drop function if exists public.ops_raise_exception(uuid, text, text, text);
drop function if exists app.raise_exception(uuid, text, text, text, uuid, boolean);
drop function if exists app.queue_shipper_message(uuid, text, text, uuid);
drop function if exists app.system_trip_move(uuid, text, text);

drop trigger if exists bookings_trip_milestones on public.bookings;
drop function if exists app.trip_milestones();
drop function if exists app.detention_minutes(timestamptz, timestamptz, numeric, timestamptz);

-- Phase 5 version.
create or replace function app.release_truck_on_cancel()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' and old.truck_id is not null then
    update public.trucks set status = 'available'
    where id = old.truck_id and status = 'on_trip'
      and not exists (select 1 from public.bookings b where b.truck_id = old.truck_id and b.id <> new.id
        and b.status in ('assigned', 'reached_pickup', 'loading', 'in_transit', 'reached_drop', 'unloading'));
  end if;
  return new;
end;
$$;

drop policy if exists pod_files_upload on storage.objects;
drop table if exists public.tracking_links;
drop table if exists public.pod_files;
drop table if exists public.trip_exceptions;
drop table if exists public.exception_playbooks;

do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
             and schemaname = 'public' and tablename = 'trips') then
    alter publication supabase_realtime drop table public.trips, public.check_calls;
  end if;
end;
$$;

drop index if exists public.trip_events_review_idx;
drop index if exists public.trips_owner_idx;
drop index if exists public.check_calls_one_open_idx;

select set_config('app.reason', 'Rollback Phase 6', true);
update public.check_calls set outcome = 'reached' where outcome = 'updated';
alter table public.check_calls drop constraint check_calls_outcome_check;
alter table public.check_calls add constraint check_calls_outcome_check check (outcome is null or outcome in
  ('reached', 'on_the_way', 'delayed', 'issue', 'not_reachable', 'rescheduled'));
alter table public.check_calls drop column if exists escalated_at;
alter table public.trip_events drop column if exists reviewed_at, drop column if exists reviewed_by;
alter table public.pods drop column if exists source;
alter table public.trips
  drop column if exists owner_id,
  drop column if exists last_source,
  drop column if exists reached_pickup_at,
  drop column if exists loaded_at,
  drop column if exists reached_drop_at,
  drop column if exists unloaded_at,
  drop column if exists detention_pickup_minutes,
  drop column if exists detention_drop_minutes,
  drop column if exists last_transit_notice_on;

-- Phase 1 grants (setup_ops_table) for the trip tables.
grant insert, update on public.trips, public.trip_events, public.check_calls, public.pods to authenticated;

drop function if exists app.setting_json(uuid, text, jsonb);

delete from public.message_templates where key in ('trip_reached_pickup', 'trip_loaded', 'trip_in_transit_daily',
  'trip_reached_drop', 'trip_delivered_pod', 'delay_notice', 'trip_tracking_link', 'driver_quick_replies');
delete from public.settings where key in ('detention_free_hours', 'detention_rate_paise_per_hour', 'loading_hours',
  'overdue_grace_minutes', 'tracking_link_days', 'shipper_transit_update_hour', 'public_site_url');
