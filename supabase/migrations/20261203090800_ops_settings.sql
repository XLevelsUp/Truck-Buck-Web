-- Ops blueprint (9/9): holidays and settings (per client account).
-- Settings values are JSON; keys are documented in docs/ops-blueprint.md
-- (e.g. offer_timeout_minutes, business_hours, advance_pct).
-- Rollback: supabase/rollbacks/20261203090800_ops_settings.down.sql

create table public.holidays (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  holiday_on          date not null,
  name                text not null,
  region              text,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, holiday_on, region)
);

create table public.settings (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  key                 text not null check (key ~ '^[a-z][a-z0-9_]{2,60}$'),
  value               jsonb not null,
  description         text,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, key)
);

select app.setup_ops_table('public.holidays', 'settings');
select app.setup_ops_table('public.settings', 'settings');

-- Setting changes always carry a reason (they change how the operation runs).
create trigger settings_require_reason before update or delete on public.settings
  for each row execute function audit.require_reason('value');

-- Default settings per account (provisional until the client decides; see
-- "Open decisions" in docs/ops-blueprint.md).
select set_config('app.reason', 'Default settings (ops_settings migration)', true);
insert into public.settings (client_account_id, key, value, description)
select a.id, d.key, d.value, d.description
from public.client_accounts a
cross join (values
  ('offer_timeout_minutes', '30'::jsonb, 'Minutes before an unanswered offer cascades to the next batch.'),
  ('escalate_unassigned_hours', '4'::jsonb, 'Escalate to the team lead when pickup is this close and no truck is assigned.'),
  ('enquiry_first_contact_minutes', '15'::jsonb, 'First contact SLA for new enquiries.'),
  ('check_call_interval_hours', '4'::jsonb, 'Check-call interval while in transit.'),
  ('advance_pct', '70'::jsonb, 'Transporter advance on loading, % of agreed cost.'),
  ('business_hours', '{"start":"08:00","end":"22:00","days":[1,2,3,4,5,6]}'::jsonb, 'IST hours when SLA timers run.')
) as d (key, value, description)
on conflict (client_account_id, key) do nothing;
