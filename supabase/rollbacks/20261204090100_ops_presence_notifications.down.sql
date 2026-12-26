-- Reverses 20261204090100_ops_presence_notifications.sql.
do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'notifications') then
    alter publication supabase_realtime drop table public.notifications;
  end if;
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'agent_presence') then
    alter publication supabase_realtime drop table public.agent_presence;
  end if;
end $$;
drop trigger if exists leads_notify_assignment on public.leads;
drop trigger if exists enquiries_notify_assignment on public.enquiries;
drop trigger if exists tasks_notify_assignment on public.tasks;
drop trigger if exists tickets_notify_assignment on public.tickets;
drop trigger if exists check_calls_notify_assignment on public.check_calls;
drop function if exists app.notify_assignment();
drop function if exists public.ops_log_export(uuid, text, text, jsonb, integer);
drop function if exists public.ops_set_status(text);
drop table if exists public.saved_views;
drop table if exists public.notifications;
drop table if exists public.agent_presence;
