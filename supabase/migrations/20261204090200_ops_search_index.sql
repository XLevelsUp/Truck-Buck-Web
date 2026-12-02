-- Phase 2 foundation (3/4): one search index for everything a phone call can
-- be about.
--
-- public.search_index holds one row per searchable record: leads, enquiries,
-- shippers and their contacts, transporters and their contacts, trucks
-- (vehicle numbers), drivers, bookings and tickets. Triggers keep it current.
-- Each row carries the permission module of its source, so search applies the
-- same purpose rules as the tables (and never returns a raw phone number;
-- phone_tail is searchable but never selected out).
--
-- ops_global_search(account, q) classifies the query:
--   TB-BK-000123, BK-123, LD-1042   reference (exact, btree)
--   4+ digits (spaces, +91 ok)      phone (trigram on the last 10 digits)
--   MH12AB1234                       vehicle number (normalised)
--   anything else                    name / company / GSTIN (trigram)
-- The table is not readable by staff: only the function reads it.
-- Rollback: supabase/rollbacks/20261204090200_ops_search_index.down.sql

create table public.search_index (
  id                 bigint generated always as identity primary key,
  client_account_id  uuid not null,
  source_table       text not null,
  source_id          uuid not null,
  kind               text not null check (kind in ('lead', 'enquiry', 'shipper', 'transporter', 'vehicle',
                       'driver', 'booking', 'ticket')),
  module             text not null,
  target_path        text not null check (target_path ~ '^/'),
  ref                text,
  title              text not null,
  subtitle           text,
  status             text,
  phone_tail         text,
  search_text        text not null default '',
  updated_at         timestamptz not null default now(),
  unique (source_table, source_id)
);
create index search_index_ref_idx on public.search_index (client_account_id, ref) where ref is not null;
create index search_index_phone_trgm_idx on public.search_index using gin (phone_tail extensions.gin_trgm_ops);
create index search_index_text_trgm_idx on public.search_index using gin (search_text extensions.gin_trgm_ops);
create index search_index_recent_idx on public.search_index (client_account_id, updated_at desc);
alter table public.search_index enable row level security;
revoke all on public.search_index from anon, authenticated;
grant all on public.search_index to service_role;
comment on table public.search_index is 'Global search rows, maintained by triggers. Read only through ops_global_search.';

-- (Re)builds the index row of one source record; deletes it if the record is gone.
create or replace function app.search_index_upsert(p_table text, p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.search_index where source_table = p_table and source_id = p_id;

  if p_table = 'leads' then
    insert into public.search_index (client_account_id, source_table, source_id, kind, module, target_path, ref,
      title, subtitle, status, phone_tail, search_text, updated_at)
    select l.client_account_id, p_table, l.id, 'lead', app.lead_module(l.type), '/leads/' || l.id, 'LD-' || l.ref,
      l.name, concat_ws(' · ', l.phone_masked, l.type, l.city), l.status, right(l.phone_e164, 10),
      lower(concat_ws(' ', l.name, l.company, l.city)), l.updated_at
    from public.leads l where l.id = p_id;
  elsif p_table = 'enquiries' then
    insert into public.search_index (client_account_id, source_table, source_id, kind, module, target_path, ref,
      title, subtitle, status, phone_tail, search_text, updated_at)
    select e.client_account_id, p_table, e.id, 'enquiry', 'enquiries', '/enquiries/' || e.id, e.ref,
      coalesce(e.contact_name, e.ref), concat_ws(' · ', e.phone_masked, concat_ws(' → ', e.pickup_text, e.drop_text)),
      e.status, right(e.phone_e164, 10), lower(concat_ws(' ', e.ref, e.contact_name, e.pickup_text, e.drop_text)), e.updated_at
    from public.enquiries e where e.id = p_id;
  elsif p_table = 'shippers' then
    insert into public.search_index (client_account_id, source_table, source_id, kind, module, target_path, ref,
      title, subtitle, status, search_text, updated_at)
    select s.client_account_id, p_table, s.id, 'shipper', 'shippers', '/shippers/' || s.id, s.ref,
      s.name, concat_ws(' · ', s.gstin, s.status), s.status,
      lower(concat_ws(' ', s.ref, s.name, s.legal_name, s.gstin)), s.updated_at
    from public.shippers s where s.id = p_id;
  elsif p_table = 'shipper_contacts' then
    insert into public.search_index (client_account_id, source_table, source_id, kind, module, target_path, ref,
      title, subtitle, phone_tail, search_text, updated_at)
    select c.client_account_id, p_table, c.id, 'shipper', 'shippers', '/shippers/' || c.shipper_id, s.ref,
      c.name, concat_ws(' · ', s.name, c.phone_masked), right(c.phone_e164, 10),
      lower(concat_ws(' ', c.name, s.name)), c.updated_at
    from public.shipper_contacts c join public.shippers s on s.id = c.shipper_id where c.id = p_id;
  elsif p_table = 'transporters' then
    insert into public.search_index (client_account_id, source_table, source_id, kind, module, target_path, ref,
      title, subtitle, status, search_text, updated_at)
    select t.client_account_id, p_table, t.id, 'transporter', 'transporters', '/transporters/' || t.id, t.ref,
      t.name, concat_ws(' · ', t.home_city, t.status), t.status,
      lower(concat_ws(' ', t.ref, t.name, t.owner_name, t.gstin, t.home_city)), t.updated_at
    from public.transporters t where t.id = p_id;
  elsif p_table = 'transporter_contacts' then
    insert into public.search_index (client_account_id, source_table, source_id, kind, module, target_path, ref,
      title, subtitle, phone_tail, search_text, updated_at)
    select c.client_account_id, p_table, c.id, 'transporter', 'transporters', '/transporters/' || c.transporter_id, t.ref,
      c.name, concat_ws(' · ', t.name, c.phone_masked), right(c.phone_e164, 10),
      lower(concat_ws(' ', c.name, t.name)), c.updated_at
    from public.transporter_contacts c join public.transporters t on t.id = c.transporter_id where c.id = p_id;
  elsif p_table = 'trucks' then
    insert into public.search_index (client_account_id, source_table, source_id, kind, module, target_path, ref,
      title, subtitle, status, search_text, updated_at)
    select k.client_account_id, p_table, k.id, 'vehicle', 'transporters', '/transporters/' || k.transporter_id,
      k.vehicle_number, k.vehicle_number, concat_ws(' · ', t.name, k.truck_type_slug, k.last_known_city), k.status,
      lower(k.vehicle_number), k.updated_at
    from public.trucks k join public.transporters t on t.id = k.transporter_id where k.id = p_id;
  elsif p_table = 'drivers' then
    insert into public.search_index (client_account_id, source_table, source_id, kind, module, target_path, ref,
      title, subtitle, status, phone_tail, search_text, updated_at)
    select d.client_account_id, p_table, d.id, 'driver', 'transporters', '/transporters/' || d.transporter_id, t.ref,
      d.name, concat_ws(' · ', t.name, d.phone_masked), d.status, right(d.phone_e164, 10),
      lower(concat_ws(' ', d.name, t.name)), d.updated_at
    from public.drivers d join public.transporters t on t.id = d.transporter_id where d.id = p_id;
  elsif p_table = 'bookings' then
    insert into public.search_index (client_account_id, source_table, source_id, kind, module, target_path, ref,
      title, subtitle, status, search_text, updated_at)
    select b.client_account_id, p_table, b.id, 'booking', 'bookings', '/bookings/' || b.id, b.ref,
      s.name, concat_ws(' · ', bs.label, to_char(b.pickup_window_start at time zone 'Asia/Kolkata', 'DD Mon')), b.status,
      lower(concat_ws(' ', b.ref, s.name)), b.updated_at
    from public.bookings b
    join public.shippers s on s.id = b.shipper_id
    join public.booking_states bs on bs.key = b.status
    where b.id = p_id;
  elsif p_table = 'tickets' then
    insert into public.search_index (client_account_id, source_table, source_id, kind, module, target_path, ref,
      title, subtitle, status, search_text, updated_at)
    select k.client_account_id, p_table, k.id, 'ticket', 'tickets', '/tickets/' || k.id, k.ref,
      k.subject, concat_ws(' · ', k.category, k.priority), k.status,
      lower(concat_ws(' ', k.ref, k.subject)), k.updated_at
    from public.tickets k where k.id = p_id;
  else
    raise exception 'search_index_upsert: unknown table %', p_table;
  end if;
end;
$$;

create or replace function app.search_index_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.search_index_upsert(tg_table_name, coalesce(new.id, old.id));
  return null;
exception when others then
  -- Search is derived data: never block the write (e.g. a website lead).
  raise warning 'search_index_sync failed for %.%: %', tg_table_name, coalesce(new.id, old.id), sqlerrm;
  return null;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['leads', 'enquiries', 'shippers', 'shipper_contacts', 'transporters',
    'transporter_contacts', 'trucks', 'drivers', 'bookings', 'tickets'] loop
    execute format('create trigger %I after insert or update or delete on public.%I
      for each row execute function app.search_index_sync()', t || '_search_index', t);
    execute format('select app.search_index_upsert(%L, id) from public.%I', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Search.
-- ---------------------------------------------------------------------------
drop function public.ops_global_search(uuid, text, integer);
create or replace function public.ops_global_search(
  p_account uuid,
  p_q text,
  p_limit integer default 20
)
returns table (
  kind text, target_path text, ref text, title text, subtitle text, status text, updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q text := btrim(coalesce(p_q, ''));
  v_compact text := regexp_replace(v_q, '[\s()+-]', '', 'g');
  v_digits text := regexp_replace(v_q, '\D', '', 'g');
  v_limit integer := least(greatest(coalesce(p_limit, 20), 1), 50);
  v_modules text[];
  v_ref text;
  v_like text;
  m text[];
begin
  if not app.is_staff(p_account) then
    raise exception 'Not staff in this account' using errcode = '42501';
  end if;
  if char_length(v_q) < 2 then
    return;
  end if;
  select coalesce(array_agg(x), '{}') into v_modules
  from unnest(array['leads', 'transporter_leads', 'privacy_requests', 'enquiries', 'shippers',
    'transporters', 'bookings', 'tickets']) as x
  where app.has_permission(p_account, x || '.view');

  -- References: TB-BK-000123, BK-123, bk123, LD-1042.
  m := regexp_match(v_q, '^(?:tb-)?([a-z]{2})[\s-]?0*(\d{1,9})$', 'i');
  if m is not null then
    v_ref := case when upper(m[1]) = 'LD' then 'LD-' || m[2]
                  else 'TB-' || upper(m[1]) || '-' || lpad(m[2], 6, '0') end;
    return query
      select i.kind, i.target_path, i.ref, i.title, i.subtitle, i.status, i.updated_at
      from public.search_index i
      where i.client_account_id = p_account and i.ref = v_ref and i.module = any (v_modules)
      order by i.kind, i.updated_at desc
      limit v_limit;
    return;
  end if;

  -- Phone numbers (4+ digits): match the last 10 digits.
  if v_compact ~ '^\d{4,}$' then
    v_digits := right(v_digits, 10);
    return query
      select i.kind, i.target_path, i.ref, i.title, i.subtitle, i.status, i.updated_at
      from public.search_index i
      where i.client_account_id = p_account and i.phone_tail like '%' || v_digits || '%'
        and i.module = any (v_modules)
      order by i.updated_at desc
      limit v_limit;
    return;
  end if;

  -- Vehicle numbers and free text (name, company, GSTIN, ref fragments).
  v_like := '%' || replace(replace(replace(lower(
    case when app.is_valid_vehicle_number(v_q) then app.normalize_vehicle_number(v_q) else v_q end
  ), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
    select i.kind, i.target_path, i.ref, i.title, i.subtitle, i.status, i.updated_at
    from public.search_index i
    where i.client_account_id = p_account and i.search_text like v_like and i.module = any (v_modules)
    order by i.updated_at desc
    limit v_limit;
end;
$$;
revoke all on function public.ops_global_search(uuid, text, integer) from public, anon;
grant execute on function public.ops_global_search(uuid, text, integer) to authenticated, service_role;
