-- Ops Console, phase 1 (3/5): bring public.leads up to the console's standard.
--
--   * client_account_id (existing and new website leads go to `truckbuck`),
--     created_by, updated_at, updated_by: stamped by app.stamp().
--   * ref: a short human ID for phone calls ("LD-1042").
--   * assigned_to: the staff member who owns the lead.
--   * phone_masked / email_masked: generated, safe to show to any role that
--     may read the lead. The raw phone_e164 / email columns are not granted to
--     staff; ops_reveal_lead_contact() returns them and audits the reveal.
--   * Every change is audited with phone/email redacted.
--
-- The website's write path (site_submit_lead / site_annotate_lead) is unchanged.
-- Rollback: supabase/rollbacks/20261202090200_ops_leads_standard_columns.down.sql

alter table public.leads
  add column client_account_id uuid references public.client_accounts (id),
  add column ref bigint generated always as identity,
  add column created_by uuid,
  add column updated_at timestamptz,
  add column updated_by uuid,
  add column assigned_to uuid references public.staff (id) on delete set null,
  add column phone_masked text
    generated always as ('+91 •••••• ' || right(phone_e164, 4)) stored,
  add column email_masked text
    generated always as (
      case when email is null then null
        else left(email, 1) || '•••@' || split_part(email, '@', 2) end
    ) stored;

update public.leads
set client_account_id = app.default_client_account_id(),
    updated_at = created_at;

alter table public.leads
  alter column client_account_id set default app.default_client_account_id(),
  alter column client_account_id set not null,
  alter column updated_at set default now(),
  alter column updated_at set not null;

create unique index leads_ref_idx on public.leads (ref);
create index leads_account_created_idx on public.leads (client_account_id, created_at desc);
create index leads_assigned_idx on public.leads (assigned_to) where assigned_to is not null;

create trigger leads_stamp before insert or update on public.leads
  for each row execute function app.stamp();
create trigger leads_audit after insert or update or delete on public.leads
  for each row execute function audit.capture('phone_e164', 'email');

comment on column public.leads.ref is 'Human ID, shown as LD-<ref>.';
comment on column public.leads.phone_masked is 'Shown to staff. The raw number needs ops_reveal_lead_contact().';
