-- Merge: tickets keep the party type in `side` (shipper / transporter / driver /
-- internal), not `party_type`, so the first version of ops_merge_records left a
-- merged record's tickets behind. Same function, tickets read from `side`.
-- Rollback: supabase/rollbacks/20261205090400_ops_merge_tickets.down.sql

create or replace function public.ops_merge_records(p_kind text, p_keep_id uuid, p_merge_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_table text := p_kind || 's';
  v_account uuid;
  v_other_account uuid;
  v_moved jsonb := '{}'::jsonb;
  v_fk record;
  v_poly record;
  v_count integer;
begin
  if p_kind not in ('shipper', 'transporter') then
    raise exception 'Only shippers and transporters can be merged' using errcode = '22023';
  end if;
  if p_keep_id = p_merge_id then
    raise exception 'Pick two different records' using errcode = '22023';
  end if;
  execute format('select client_account_id from public.%I where id = $1 and merged_into is null', v_table)
    into v_account using p_keep_id;
  execute format('select client_account_id from public.%I where id = $1 and merged_into is null', v_table)
    into v_other_account using p_merge_id;
  if v_account is null or v_other_account is distinct from v_account
     or not app.has_permission(v_account, v_table || '.edit')
     or (p_kind = 'transporter' and not app.has_permission(v_account, 'transporters.approve')) then
    raise exception 'Not found or you cannot merge these records' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required to merge' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', 'Merge: ' || btrim(p_reason), true);
  perform set_config('app.booking_transition', 'on', true);

  -- Only one active bank account survives: the kept record's, if it has one.
  if p_kind = 'transporter' and exists (select 1 from public.transporter_bank_accounts
                                         where transporter_id = p_keep_id and status = 'active') then
    update public.transporter_bank_accounts set status = 'replaced'
    where transporter_id = p_merge_id and status = 'active';
  end if;

  -- Every foreign key that points at the table (except merged_into itself).
  for v_fk in
    select c.conrelid::regclass as tbl, a.attname as col
    from pg_constraint c
    join lateral unnest(c.conkey, c.confkey) as k (src, dst) on true
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.src
    join pg_attribute r on r.attrelid = c.confrelid and r.attnum = k.dst
    where c.contype = 'f' and c.confrelid = ('public.' || v_table)::regclass and r.attname = 'id'
      and not (c.conrelid = ('public.' || v_table)::regclass and a.attname = 'merged_into')
  loop
    execute format('update %s set %I = $1 where %I = $2', v_fk.tbl, v_fk.col, v_fk.col)
      using p_keep_id, p_merge_id;
    get diagnostics v_count = row_count;
    if v_count > 0 then
      v_moved := v_moved || jsonb_build_object(v_fk.tbl::text || '.' || v_fk.col, v_count);
    end if;
  end loop;

  -- Polymorphic links.
  for v_poly in
    select * from (values
      ('documents', 'owner_type', 'owner_id'),
      ('attachments', 'owner_type', 'owner_id'),
      ('interactions', 'party_type', 'party_id'),
      ('tickets', 'side', 'party_id'),
      ('ratings', 'ratee_type', 'ratee_id'),
      ('kyc_checks', 'subject_type', 'subject_id')
    ) as p (tbl, type_col, id_col)
    where exists (select 1 from information_schema.columns ic
                  where ic.table_schema = 'public' and ic.table_name = p.tbl and ic.column_name = p.type_col)
  loop
    execute format('update public.%I set %I = $1 where %I = $3 and %I = $2', v_poly.tbl, v_poly.id_col,
      v_poly.type_col, v_poly.id_col) using p_keep_id, p_merge_id, p_kind;
    get diagnostics v_count = row_count;
    if v_count > 0 then
      v_moved := v_moved || jsonb_build_object(v_poly.tbl || '.' || v_poly.id_col, v_count);
    end if;
  end loop;
  perform set_config('app.booking_transition', 'off', true);

  -- Keep the merged record readable, out of lists and search.
  if p_kind = 'shipper' then
    update public.shippers set merged_into = p_keep_id, status = 'inactive', gstin = null, pan = null,
      tags = array_append(tags, 'merged')
    where id = p_merge_id;
  else
    perform set_config('app.transporter_status', 'on', true);
    update public.transporters set merged_into = p_keep_id, status = 'suspended',
      status_reason = 'Merged into another transporter', gstin = null, pan = null
    where id = p_merge_id;
    perform set_config('app.transporter_status', 'off', true);
  end if;
  delete from public.search_index where source_table = v_table and source_id = p_merge_id;

  return v_moved;
end;
$$;
