-- Phase 2 foundation (2/4): agent status, notifications, saved views, exports.
--
--   * agent_presence: one row per staff member (Available / On call / Break /
--     Offline, since when). Colleagues in the account can read it; each agent
--     changes only their own, through ops_set_status. Realtime-enabled.
--   * notifications: per recipient. Created by triggers when work is assigned
--     to someone (leads, enquiries, tasks, tickets, check-calls) and by later
--     phases for SLA breaches and mentions. Recipients read and mark their own.
--     Realtime-enabled.
--   * saved_views: per-user filters/columns/density for a screen.
--   * ops_log_export(): permission-gated (<module>.export) and audited
--     (action EXPORT) before the console builds a CSV.
-- Rollback: supabase/rollbacks/20261204090100_ops_presence_notifications.down.sql

-- ---------------------------------------------------------------------------
-- 1. Agent presence.
-- ---------------------------------------------------------------------------
create table public.agent_presence (
  staff_id           uuid primary key references public.staff (id) on delete cascade,
  client_account_id  uuid not null references public.client_accounts (id),
  status             text not null default 'offline' check (status in ('available', 'on_call', 'break', 'offline')),
  since              timestamptz not null default now()
);
alter table public.agent_presence enable row level security;
revoke all on public.agent_presence from anon, authenticated;
grant select on public.agent_presence to authenticated;
grant all on public.agent_presence to service_role;
create policy "staff see colleagues' status" on public.agent_presence
  for select to authenticated using (app.is_staff(client_account_id));

create or replace function public.ops_set_status(p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_status not in ('available', 'on_call', 'break', 'offline') then
    raise exception 'Unknown status %', p_status using errcode = '22023';
  end if;
  insert into public.agent_presence (staff_id, client_account_id, status, since)
  select s.id, s.client_account_id, p_status, now()
  from public.staff s
  where s.user_id = auth.uid() and s.active
  on conflict (staff_id) do update
    set status = excluded.status,
        since = case when agent_presence.status = excluded.status then agent_presence.since else now() end;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Notifications.
-- ---------------------------------------------------------------------------
create table public.notifications (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  recipient_id       uuid not null references public.staff (id) on delete cascade,
  kind               text not null check (kind in ('assignment', 'sla_breach', 'mention', 'approval', 'system')),
  title              text not null,
  body               text,
  link               text check (link is null or link ~ '^/'),
  read_at            timestamptz,
  created_at         timestamptz not null default now()
);
create index notifications_inbox_idx on public.notifications (recipient_id, created_at desc);
create index notifications_unread_idx on public.notifications (recipient_id) where read_at is null;
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant all on public.notifications to service_role;
create policy "recipients read their notifications" on public.notifications
  for select to authenticated using (recipient_id = app.my_staff_id(client_account_id));
create policy "recipients mark their notifications read" on public.notifications
  for update to authenticated
  using (recipient_id = app.my_staff_id(client_account_id))
  with check (recipient_id = app.my_staff_id(client_account_id));

-- Assignment trigger: TG_ARGV = (assignee column, title prefix, link prefix).
create or replace function app.notify_assignment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new jsonb := to_jsonb(new);
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  v_assignee uuid := (v_new ->> tg_argv[0])::uuid;
  v_label text := coalesce(v_new ->> 'ref', v_new ->> 'title', v_new ->> 'subject', v_new ->> 'name', '');
begin
  if v_assignee is null
     or v_assignee is not distinct from (v_old ->> tg_argv[0])::uuid
     or v_assignee is not distinct from app.my_staff_id(new.client_account_id) then
    return null;
  end if;
  insert into public.notifications (client_account_id, recipient_id, kind, title, body, link)
  values (new.client_account_id, v_assignee, 'assignment',
    tg_argv[1] || case when v_label <> '' then ': ' || v_label else '' end,
    'Assigned to you',
    tg_argv[2] || (v_new ->> 'id'));
  return null;
exception when others then
  raise warning 'notify_assignment failed: %', sqlerrm;
  return null;
end;
$$;

create trigger leads_notify_assignment after insert or update of assigned_to on public.leads
  for each row execute function app.notify_assignment('assigned_to', 'Lead', '/leads/');
create trigger enquiries_notify_assignment after insert or update of assigned_to on public.enquiries
  for each row execute function app.notify_assignment('assigned_to', 'Enquiry', '/enquiries/');
create trigger tasks_notify_assignment after insert or update of assigned_to on public.tasks
  for each row execute function app.notify_assignment('assigned_to', 'Task', '/tasks/');
create trigger tickets_notify_assignment after insert or update of owner_id on public.tickets
  for each row execute function app.notify_assignment('owner_id', 'Ticket', '/tickets/');
create trigger check_calls_notify_assignment after insert or update of assigned_to on public.check_calls
  for each row execute function app.notify_assignment('assigned_to', 'Check-call', '/trips/');

-- Live updates in the console.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications, public.agent_presence;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Saved views.
-- ---------------------------------------------------------------------------
create table public.saved_views (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  staff_id           uuid not null references public.staff (id) on delete cascade,
  screen             text not null check (screen ~ '^[a-z][a-z0-9_-]{1,40}$'),
  name               text not null check (char_length(name) between 1 and 60),
  params             jsonb not null default '{}'::jsonb,
  density            text not null default 'compact' check (density in ('compact', 'comfortable')),
  is_default         boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (staff_id, screen, name)
);
create unique index saved_views_one_default_idx on public.saved_views (staff_id, screen) where is_default;
alter table public.saved_views enable row level security;
revoke all on public.saved_views from anon, authenticated;
grant select, insert, update, delete on public.saved_views to authenticated;
grant all on public.saved_views to service_role;
create policy "owners manage their saved views" on public.saved_views
  for all to authenticated
  using (staff_id = app.my_staff_id(client_account_id))
  with check (staff_id = app.my_staff_id(client_account_id));

-- ---------------------------------------------------------------------------
-- 4. Exports.
-- ---------------------------------------------------------------------------
create or replace function public.ops_log_export(
  p_account uuid,
  p_module text,
  p_screen text,
  p_params jsonb,
  p_row_count integer
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.has_permission(p_account, p_module || '.export') then
    raise exception 'Your role cannot export %', p_module using errcode = '42501';
  end if;
  if p_row_count > 5000 then
    raise exception 'Exports are limited to 5,000 rows; narrow the filters' using errcode = '22023';
  end if;
  perform audit.record(p_account, p_screen, null, 'EXPORT', null, null,
    jsonb_build_object('module', p_module, 'params', p_params, 'rows', p_row_count), null);
end;
$$;

revoke all on function public.ops_set_status(text) from public, anon;
revoke all on function public.ops_log_export(uuid, text, text, jsonb, integer) from public, anon;
grant execute on function public.ops_set_status(text) to authenticated, service_role;
grant execute on function public.ops_log_export(uuid, text, text, jsonb, integer) to authenticated, service_role;
