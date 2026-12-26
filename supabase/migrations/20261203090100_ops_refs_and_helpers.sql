-- Ops blueprint (2/9): human-friendly IDs, Indian ID validators and the
-- standard setup every ops table gets.
--
--   * app.next_ref(account, 'BK') -> 'TB-BK-000123'. One gap-free-ish counter
--     per account and prefix (ref_counters). Prefixes: EN enquiry, QT quote,
--     BK booking, SH shipper, TR transporter, TK ticket, IN invoice, PO payout.
--   * app.is_valid_gstin / is_valid_pan / is_valid_vehicle_number: same rules
--     as packages/utils (gstin.ts) and apps/admin search-query.ts.
--   * app.setup_ops_table(table, module, sensitive columns): RLS on,
--     permission-based policies (<module>.view / .create / .edit), column
--     grants that hide sensitive columns (raw phones), stamp + audit triggers
--     (sensitive values redacted in the audit log). Deletes are never granted:
--     records are closed by status, not removed.
-- Rollback: supabase/rollbacks/20261203090100_ops_refs_and_helpers.down.sql

-- ---------------------------------------------------------------------------
-- 1. Human-friendly references.
-- ---------------------------------------------------------------------------
create table public.ref_counters (
  client_account_id  uuid not null references public.client_accounts (id),
  prefix             text not null check (prefix ~ '^[A-Z]{2}$'),
  last_value         bigint not null default 0,
  primary key (client_account_id, prefix)
);
alter table public.ref_counters enable row level security;
revoke all on public.ref_counters from anon, authenticated;
grant all on public.ref_counters to service_role;
comment on table public.ref_counters is 'Per-account counters behind TB-XX-000123 references. Internal.';

create or replace function app.next_ref(p_account uuid, p_prefix text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_value bigint;
begin
  insert into public.ref_counters as c (client_account_id, prefix, last_value)
  values (p_account, p_prefix, 1)
  on conflict (client_account_id, prefix) do update set last_value = c.last_value + 1
  returning c.last_value into v_value;
  return 'TB-' || p_prefix || '-' || lpad(v_value::text, 6, '0');
end;
$$;

-- BEFORE INSERT trigger: fills NEW.ref from TG_ARGV[0] (the prefix) when empty.
create or replace function app.assign_ref()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.ref is null then
    new.ref := app.next_ref(new.client_account_id, tg_argv[0]);
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Indian identifiers.
-- ---------------------------------------------------------------------------
create or replace function app.is_valid_gstin(p_gstin text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := upper(regexp_replace(coalesce(p_gstin, ''), '\s', '', 'g'));
  charset constant text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  v_sum integer := 0;
  v_product integer;
  i integer;
begin
  if v !~ '^(0[1-9]|[1-3][0-9])[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$' then
    return false;
  end if;
  for i in 1..14 loop
    v_product := (strpos(charset, substr(v, i, 1)) - 1) * (case when i % 2 = 1 then 1 else 2 end);
    v_sum := v_sum + v_product / 36 + v_product % 36;
  end loop;
  return substr(charset, ((36 - v_sum % 36) % 36) + 1, 1) = substr(v, 15, 1);
end;
$$;

create or replace function app.is_valid_pan(p_pan text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(upper(p_pan) ~ '^[A-Z]{5}[0-9]{4}[A-Z]$', false)
$$;

create or replace function app.normalize_vehicle_number(p_value text)
returns text
language sql
immutable
set search_path = ''
as $$
  select upper(regexp_replace(coalesce(p_value, ''), '[\s-]', '', 'g'))
$$;

-- MH12AB1234, DL1CAB1234, 22BH1234AA (Bharat series).
create or replace function app.is_valid_vehicle_number(p_value text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select app.normalize_vehicle_number(p_value)
    ~ '^([A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}|[0-9]{2}BH[0-9]{4}[A-Z]{1,2})$'
$$;

create or replace function app.mask_phone(p_e164 text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case when p_e164 is null then null else '+91 •••••• ' || right(p_e164, 4) end
$$;

grant execute on function app.is_valid_gstin(text), app.is_valid_pan(text),
  app.normalize_vehicle_number(text), app.is_valid_vehicle_number(text), app.mask_phone(text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Standard setup for every ops table.
-- ---------------------------------------------------------------------------
create or replace function app.setup_ops_table(
  p_table regclass,
  p_module text,
  p_sensitive text[] default '{}'
)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_name text := (select relname from pg_class where oid = p_table);
  v_select text;
  v_insert text;
  v_update text;
  v_system constant text[] := array['id', 'created_at', 'created_by', 'updated_at', 'updated_by'];
begin
  if not exists (select 1 from public.permissions where module = p_module) then
    raise exception 'Unknown permission module %', p_module;
  end if;

  select string_agg(quote_ident(attname), ', ' order by attnum)
    filter (where attname <> all (p_sensitive)),
    string_agg(quote_ident(attname), ', ' order by attnum)
    filter (where attname <> all (v_system) and attgenerated = '' and attidentity = ''
              and attname <> 'ref'),
    string_agg(quote_ident(attname), ', ' order by attnum)
    filter (where attname <> all (v_system) and attgenerated = '' and attidentity = ''
              and attname not in ('ref', 'client_account_id'))
  into v_select, v_insert, v_update
  from pg_attribute
  where attrelid = p_table and attnum > 0 and not attisdropped;

  execute format('alter table %s enable row level security', p_table);
  execute format('revoke all on %s from anon, authenticated', p_table);
  execute format('grant all on %s to service_role', p_table);
  execute format('grant select (%s) on %s to authenticated', v_select, p_table);
  execute format('grant insert (%s) on %s to authenticated', v_insert, p_table);
  if v_update is not null then
    execute format('grant update (%s) on %s to authenticated', v_update, p_table);
  end if;

  execute format(
    'create policy %I on %s for select to authenticated using (app.has_permission(client_account_id, %L))',
    'staff with ' || p_module || '.view read', p_table, p_module || '.view');
  execute format(
    'create policy %I on %s for insert to authenticated with check (app.has_permission(client_account_id, %L))',
    'staff with ' || p_module || '.create insert', p_table, p_module || '.create');
  execute format(
    'create policy %I on %s for update to authenticated using (app.has_permission(client_account_id, %L)) with check (app.has_permission(client_account_id, %L))',
    'staff with ' || p_module || '.edit update', p_table, p_module || '.edit', p_module || '.edit');

  execute format('create trigger %I before insert or update on %s for each row execute function app.stamp()',
    v_name || '_stamp', p_table);
  execute format('create trigger %I after insert or update or delete on %s for each row execute function audit.capture(%s)',
    v_name || '_audit', p_table,
    coalesce((select string_agg(quote_literal(c), ', ') from unnest(p_sensitive) c), ''));
end;
$$;
revoke all on function app.setup_ops_table(regclass, text, text[]) from public;
comment on function app.setup_ops_table(regclass, text, text[]) is
  'Migration helper: RLS, permission policies, column grants, stamp and audit triggers for an ops table.';
