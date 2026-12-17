-- Reverses 20261204090200_ops_search_index.sql: back to lead-only search.

do $$
declare t text;
begin
  foreach t in array array['leads', 'enquiries', 'shippers', 'shipper_contacts', 'transporters',
    'transporter_contacts', 'trucks', 'drivers', 'bookings', 'tickets'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_search_index', t);
  end loop;
end $$;

drop function if exists public.ops_global_search(uuid, text, integer);

drop function if exists app.search_index_sync();

drop function if exists app.search_index_upsert(text, uuid);

drop table if exists public.search_index;

create or replace function public.ops_global_search(
  p_account uuid,
  p_q text,
  p_limit integer default 10
)
returns table (
  kind text, id uuid, ref text, title text, subtitle text, status text,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q text := btrim(coalesce(p_q, ''));
  v_digits text := regexp_replace(v_q, '\D', '', 'g');
  v_compact text := regexp_replace(v_q, '[\s()+-]', '', 'g');
  v_limit integer := least(greatest(coalesce(p_limit, 10), 1), 25);
  v_like text;
  v_ref bigint;
  -- Lead modules the caller may read, resolved once per call.
  v_modules text[];
begin
  if not app.is_staff(p_account) then
    raise exception 'Not staff in this account' using errcode = '42501';
  end if;
  select coalesce(array_agg(m), '{}') into v_modules
  from unnest(array['leads', 'transporter_leads', 'privacy_requests']) as m
  where app.has_permission(p_account, m || '.view');

  if char_length(v_q) < 2 and v_q !~ '^\d$' then
    return;
  end if;

  if v_q ~* '^ld[\s-]?\d{1,12}$' then
    v_ref := v_digits::bigint;
    return query
      select 'lead'::text, l.id, 'LD-' || l.ref, l.name,
        concat_ws(' · ', l.phone_masked, l.type, l.city), l.status, l.created_at
      from public.leads l
      where l.ref = v_ref and l.client_account_id = p_account
        and app.lead_module(l.type) = any (v_modules);
    return;
  end if;

  if v_compact ~ '^\d+$' then
    if char_length(v_digits) > 10 then
      v_digits := right(v_digits, 10);
    end if;
    v_ref := case when char_length(v_digits) <= 7 then v_digits::bigint end;
    return query
      select 'lead'::text, l.id, 'LD-' || l.ref, l.name,
        concat_ws(' · ', l.phone_masked, l.type, l.city), l.status, l.created_at
      from public.leads l
      where l.client_account_id = p_account
        and (l.ref = v_ref or (char_length(v_digits) >= 4 and l.phone_e164 like '%' || v_digits || '%'))
        and app.lead_module(l.type) = any (v_modules)
      order by (l.ref = v_ref) desc nulls last, l.created_at desc
      limit v_limit;
    return;
  end if;

  v_like := '%' || replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
    select 'lead'::text, l.id, 'LD-' || l.ref, l.name,
      concat_ws(' · ', l.phone_masked, nullif(l.company, ''), l.type, l.city), l.status,
      l.created_at
    from public.leads l
    where l.client_account_id = p_account
      and (lower(l.name) like v_like or lower(l.company) like v_like)
      and app.lead_module(l.type) = any (v_modules)
    order by l.created_at desc
    limit v_limit;
end;
$$;

revoke all on function public.ops_global_search(uuid, text, integer) from public, anon;
grant execute on function public.ops_global_search(uuid, text, integer) to authenticated, service_role;
