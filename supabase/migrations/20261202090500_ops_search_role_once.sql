-- Ops Console, phase 1 follow-up: faster global search.
--
-- Measured with 100k leads (rolled-back load test):
--   * the role was resolved for every candidate row (app.can_read_lead ->
--     app.my_role): a broad name query took ~110 ms. Now resolved once per call;
--     each row checks it against the immutable app.lead_reader_roles(type).
--     Same rule, same visibility.
--   * free text sorted every match to put prefix matches first: a common word
--     matching every row took ~770 ms. Now newest first only: <= 15 ms.
-- Rollback: supabase/rollbacks/20261202090500_ops_search_role_once.down.sql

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
  -- Resolved once: the per-row purpose check is then a cheap immutable lookup.
  v_role public.staff_role := app.my_role(p_account);
begin
  if v_role is null then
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
        and v_role = any (app.lead_reader_roles(l.type));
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
        and v_role = any (app.lead_reader_roles(l.type))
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
      and v_role = any (app.lead_reader_roles(l.type))
    -- Newest first only: a common word ("kumar") stops early on the
    -- (account, created_at) index instead of sorting every match.
    order by l.created_at desc
    limit v_limit;
end;
$$;
