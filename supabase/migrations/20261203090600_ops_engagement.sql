-- Ops blueprint (7/9): interactions, tickets, ratings, tasks, message templates.
--
-- interactions: every call, WhatsApp, SMS, email and internal note, linked to
--   the party and (when relevant) a booking or ticket. Nothing off-record.
-- tickets / ticket_events: support, disputes and escalations (phase 8 adds
--   SLA policies and the escalation matrix).
-- tasks: one queue for every kind of work item (phase 10 routes them).
-- message_templates: per event, channel and language (en, hi, ta).
-- Rollback: supabase/rollbacks/20261203090600_ops_engagement.down.sql

create table public.interactions (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  channel             text not null check (channel in ('call', 'whatsapp', 'sms', 'email', 'note')),
  direction           text not null check (direction in ('inbound', 'outbound', 'internal')),
  party_type          text check (party_type is null or party_type in ('shipper', 'transporter', 'driver', 'unknown')),
  party_id            uuid,
  booking_id          uuid,
  ticket_id           uuid,
  enquiry_id          uuid,
  staff_id            uuid references public.staff (id),
  summary             text,
  disposition         text,
  duration_seconds    integer check (duration_seconds is null or duration_seconds >= 0),
  recording_path      text,
  provider            text,
  provider_ref        text,
  delivery_status     text check (delivery_status is null or delivery_status in ('queued', 'sent', 'delivered', 'read', 'failed')),
  occurred_at         timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id),
  foreign key (enquiry_id, client_account_id) references public.enquiries (id, client_account_id)
);
create index interactions_party_idx on public.interactions (party_type, party_id, occurred_at desc);
create index interactions_booking_idx on public.interactions (booking_id, occurred_at desc) where booking_id is not null;
create unique index interactions_provider_ref_idx on public.interactions (provider, provider_ref) where provider_ref is not null;

create table public.tickets (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  ref                 text not null,
  category            text not null check (category in ('booking_change', 'delay', 'damage_shortage', 'payment',
                        'invoice_correction', 'document_issue', 'driver_behaviour', 'app_help', 'dispute', 'other')),
  sub_category        text,
  priority            text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  side                text not null check (side in ('shipper', 'transporter', 'driver', 'internal')),
  party_id            uuid,
  booking_id          uuid,
  subject             text not null check (char_length(subject) between 3 and 200),
  owner_id            uuid references public.staff (id),
  team_id             uuid references public.teams (id),
  status              text not null default 'new' check (status in ('new', 'open', 'waiting_customer',
                        'waiting_internal', 'resolved', 'closed')),
  due_at              timestamptz,
  resolution_code     text,
  amount_impact_paise bigint,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, ref),
  unique (id, client_account_id),
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id),
  check (status not in ('resolved', 'closed') or resolution_code is not null)
);
create index tickets_queue_idx on public.tickets (client_account_id, status, due_at);
alter table public.interactions
  add constraint interactions_ticket_fk foreign key (ticket_id, client_account_id)
  references public.tickets (id, client_account_id);

create table public.ticket_events (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  ticket_id           uuid not null,
  kind                text not null check (kind in ('note', 'status', 'assignment', 'escalation', 'mention', 'decision')),
  body                text,
  payload             jsonb not null default '{}'::jsonb,
  is_internal         boolean not null default true,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  foreign key (ticket_id, client_account_id) references public.tickets (id, client_account_id)
);
create index ticket_events_ticket_idx on public.ticket_events (ticket_id, created_at);

create table public.ratings (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null,
  booking_id          uuid not null,
  rater_type          text not null check (rater_type in ('shipper', 'transporter', 'staff')),
  ratee_type          text not null check (ratee_type in ('shipper', 'transporter', 'driver', 'truckbuck')),
  ratee_id            uuid,
  score               smallint not null check (score between 1 and 5),
  comment             text,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (booking_id, rater_type, ratee_type),
  foreign key (booking_id, client_account_id) references public.bookings (id, client_account_id)
);

create table public.tasks (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  kind                text not null check (kind in ('enquiry_follow_up', 'dispatch', 'check_call', 'ticket',
                        'verification', 'document_expiry', 'payment_follow_up', 'other')),
  title               text not null,
  related_type        text,
  related_id          uuid,
  assigned_to         uuid references public.staff (id),
  team_id             uuid references public.teams (id),
  priority            text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  due_at              timestamptz,
  status              text not null default 'open' check (status in ('open', 'in_progress', 'done', 'cancelled')),
  done_at             timestamptz,
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid
);
create index tasks_queue_idx on public.tasks (client_account_id, status, due_at) where status in ('open', 'in_progress');

create table public.message_templates (
  id                  uuid primary key default gen_random_uuid(),
  client_account_id   uuid not null references public.client_accounts (id),
  key                 text not null check (key ~ '^[a-z][a-z0-9_]{2,60}$'),
  channel             text not null check (channel in ('whatsapp', 'sms', 'email')),
  language            text not null check (language in ('en', 'hi', 'ta')),
  body                text not null,
  variables           text[] not null default '{}',
  provider_template   text,
  status              text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected', 'disabled')),
  created_at          timestamptz not null default now(),
  created_by          uuid,
  updated_at          timestamptz not null default now(),
  updated_by          uuid,
  unique (client_account_id, key, channel, language)
);

create trigger tickets_ref before insert on public.tickets for each row execute function app.assign_ref('TK');

select app.setup_ops_table('public.interactions', 'interactions');
select app.setup_ops_table('public.tickets', 'tickets');
select app.setup_ops_table('public.ticket_events', 'tickets');
select app.setup_ops_table('public.ratings', 'bookings');
select app.setup_ops_table('public.tasks', 'tasks');
select app.setup_ops_table('public.message_templates', 'templates');

-- Interactions are a record: written once, never edited (corrections are new notes).
revoke update on public.interactions from authenticated;
