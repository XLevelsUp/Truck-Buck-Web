-- Ops Console, phase 1 (5/5): global search (target: < 300 ms end to end).
--
-- ops_global_search(account, q) classifies the query and uses an index for
-- each kind:
--   LD-1042 / LD1042           lead ref (unique btree)
--   digits only, 1-7 long      lead ref, plus phone numbers ending in them
--   digits, 8+ long            phone number (trigram index on phone_e164)
--   anything else              name / company (trigram indexes)
-- Bookings (BK-...) and vehicle numbers join this function in later phases.
-- Results honour the same purpose rules as the leads table and never include
-- a raw phone number.
-- Rollback: supabase/rollbacks/20261202090400_ops_global_search.down.sql

create extension if not exists pg_trgm with schema extensions;

create index leads_phone_trgm_idx on public.leads
  using gin (phone_e164 extensions.gin_trgm_ops);
create index leads_name_trgm_idx on public.leads
  using gin (lower(name) extensions.gin_trgm_ops);
create index leads_company_trgm_idx on public.leads
  using gin (lower(company) extensions.gin_trgm_ops) where company is not null;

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
begin
  if not app.is_staff(p_account) then
    raise exception 'Not staff in this account' using errcode = '42501';
  end if;
  if char_length(v_q) < 2 and v_q !~ '^\d$' then
    return;
  end if;

  -- Lead ref: LD-1042, LD 1042, ld1042.
  if v_q ~* '^ld[\s-]?\d{1,12}$' then
    v_ref := v_digits::bigint;
    return query
      select 'lead'::text, l.id, 'LD-' || l.ref, l.name,
        concat_ws(' · ', l.phone_masked, l.type, l.city), l.status, l.created_at
      from public.leads l
      where l.ref = v_ref and l.client_account_id = p_account
        and app.can_read_lead(l.client_account_id, l.type);
    return;
  end if;

  -- Digits only (spaces, +, -, brackets allowed): ref and/or phone.
  if v_compact ~ '^\d+$' then
    -- Strip a leading 91 / 0 from full numbers so +91 98765 43210 and
    -- 098765 43210 both match +919876543210.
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
        and app.can_read_lead(l.client_account_id, l.type)
      order by (l.ref = v_ref) desc nulls last, l.created_at desc
      limit v_limit;
    return;
  end if;

  -- Free text: name or company contains the query.
  v_like := '%' || replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
    select 'lead'::text, l.id, 'LD-' || l.ref, l.name,
      concat_ws(' · ', l.phone_masked, nullif(l.company, ''), l.type, l.city), l.status,
      l.created_at
    from public.leads l
    where l.client_account_id = p_account
      and (lower(l.name) like v_like or lower(l.company) like v_like)
      and app.can_read_lead(l.client_account_id, l.type)
    order by (lower(l.name) like lower(v_q) || '%') desc, l.created_at desc
    limit v_limit;
end;
$$;

revoke all on function public.ops_global_search(uuid, text, integer) from public, anon;
grant execute on function public.ops_global_search(uuid, text, integer) to authenticated, service_role;
