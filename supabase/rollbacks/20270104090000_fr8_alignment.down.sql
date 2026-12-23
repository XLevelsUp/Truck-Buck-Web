-- Undoes 20270104090000_fr8_alignment. Referral codes are lost. A new truck
-- type already used on a booking, truck or rate is hidden instead of deleted.
select set_config('app.reason', 'FR8 alignment group 1 undone', false);

do $$
declare
  x record;
  d text;
begin
  for x in select v.fn, v.new as old, v.old as new from (values
    -- 1. Owners add trucks of types still offered.
    ('public.portal_owner_add_truck(jsonb)',
     'if not exists (select 1 from public.truck_types where slug = v_type) then',
     'if not exists (select 1 from public.truck_types where slug = v_type and active) then'),
    -- 3. Wallet.
    ('public.portal_create_payment_order(jsonb)',
     'elsif v_purpose = ''wallet'' then',
     'elsif v_purpose = ''wallet'' and coalesce((v_set ->> ''topup'')::boolean, false) then'),
    -- 4. Credit.
    ('public.ops_create_booking(jsonb)',
     'coalesce((p ->> ''payment_terms_days'')::int, 0),',
     'case when app.customer_credit(v_account) then coalesce((p ->> ''payment_terms_days'')::int, 0) else 0 end,'),
    ('public.ops_shipper_context(uuid)',
     '    ''credit_terms_days'', v_s.credit_terms_days,',
     '    ''credit_enabled'', app.customer_credit(v_s.client_account_id),' || E'\n' || '    ''credit_terms_days'', v_s.credit_terms_days,'),
    ('app.build_invoice(uuid, jsonb, text)',
     'app.today_ist() + coalesce(nullif(v_b.payment_terms_days, 0), v_s.credit_terms_days, 0),',
     'app.today_ist() + case when app.customer_credit(v_b.client_account_id) then coalesce(nullif(v_b.payment_terms_days, 0), v_s.credit_terms_days, 0) else coalesce((app.setting_json(v_b.client_account_id, ''customer_credit'', ''{}'') ->> ''invoice_due_days'')::int, 7) end,'),
    -- 5. Two roles.
    ('public.portal_register_transporter(jsonb)',
     '  if exists (select 1 from public.portal_memberships where user_id = v_uid and active) then
    raise exception ''This number books trucks for a company. Use another number for your trucks.''
      using errcode = ''42501'', hint = ''shipper_account'';
  end if;
  if exists (select 1 from public.transporter_portal_access x where x.phone_e164 = v_phone and x.user_id is null',
     '  if exists (select 1 from public.transporter_portal_access x where x.phone_e164 = v_phone and x.user_id is null'),
    ('public.portal_join_transporter(uuid)',
     '  if exists (select 1 from public.portal_memberships where user_id = v_uid and active) then
    raise exception ''This number books trucks for a company. Use another number for your trucks.''
      using errcode = ''42501'', hint = ''shipper_account'';
  end if;
  select * into v from public.transporter_portal_access
',
     '  select * into v from public.transporter_portal_access
'),
    ('public.ops_grant_owner_access(uuid, uuid)',
     '  if exists (select 1 from public.portal_memberships m join public.mobile_profiles p on p.user_id = m.user_id
             where m.active and p.phone_e164 = v_c.phone_e164) then
    raise exception ''This number books trucks on the portal for a company'' using errcode = ''23505'',
      hint = ''shipper_account'';
  end if;
  perform set_config(''app.reason'', ''Portal access given to '' || v_c.name, true);',
     '  perform set_config(''app.reason'', ''Portal access given to '' || v_c.name, true);'),
    ('public.portal_me()',
     '    ''owner_grant'', v_grant,',
     '    ''owner_grant'', v_grant,
    ''has_invite'', exists (select 1 from public.portal_team_invites i where i.phone_e164 = v_phone
      and i.status = ''invited'' and i.expires_at > now()),'),
    ('public.portal_owner_loads(jsonb)',
     '    and b.status = ''offered'' and b.transporter_id is null;',
     '    and b.status = ''offered'' and b.transporter_id is null and not app.same_business(b.shipper_id, v_t.id);'),
    ('public.portal_owner_loads(jsonb)',
     '      and b.truck_type_slug = any (v_types)',
     '      and b.truck_type_slug = any (v_types) and not app.same_business(b.shipper_id, v_t.id)'),
    ('public.portal_owner_accept(text, bigint)',
     '  if v_b.transporter_id is not null or v_b.status not in (''confirmed'', ''offered'')',
     '  if app.same_business(v_b.shipper_id, v_t.id) then
    raise exception ''Load not found'' using errcode = ''P0002'', hint = ''not_found'';
  end if;
  if v_b.transporter_id is not null or v_b.status not in (''confirmed'', ''offered'')'),
    -- 6. Referral code.
    ('public.portal_register_transporter(jsonb)',
     '    preferred_truck_types, status, notes)',
     '    preferred_truck_types, status, referral_code, notes)'),
    ('public.portal_register_transporter(jsonb)',
     'v_types, ''documents_pending'',',
     'v_types, ''documents_pending'', nullif(btrim(left(btrim(coalesce(p ->> ''referral_code'', '''')), 40)), ''''),')
  ) v (fn, old, new) loop
    d := replace(pg_get_functiondef(x.fn::regprocedure), E'\r\n', E'\n');
    if (length(d) - length(replace(d, x.old, ''))) <> length(x.old) then
      raise exception 'Cannot edit %: expected the text once: %', x.fn, x.old;
    end if;
    execute replace(d, x.old, x.new);
  end loop;
end $$;

create or replace function app.cancellation_charge(p_b public.bookings)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_cfg jsonb := app.setting_json(p_b.client_account_id, 'cancellation_slabs', '{"slabs": []}');
  v_slab jsonb;
  v_fare bigint := coalesce(p_b.shipper_fare_paise, 0);
  v_charge bigint;
begin
  select s into v_slab from jsonb_array_elements(coalesce(v_cfg -> 'slabs', '[]')) s
  where s -> 'states' ? p_b.status limit 1;
  if v_slab is null then
    return jsonb_build_object('allowed', false, 'charge_paise', null, 'label', null,
      'sample', coalesce((v_cfg ->> 'sample')::boolean, false));
  end if;
  v_charge := least(v_fare, greatest(coalesce((v_slab ->> 'min_paise')::bigint, 0),
    round(v_fare * coalesce((v_slab ->> 'pct')::numeric, 0) / 100)::bigint));
  if coalesce((v_slab ->> 'pct')::numeric, 0) = 0 and coalesce((v_slab ->> 'min_paise')::bigint, 0) = 0 then
    v_charge := 0;
  end if;
  return jsonb_build_object('allowed', true, 'charge_paise', greatest(v_charge, 0), 'label', v_slab ->> 'label',
    'sample', coalesce((v_cfg ->> 'sample')::boolean, false));
end;
$$;

create or replace function app.halting_charge(p_b public.bookings, p_tr public.trips)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_free jsonb := app.setting_json(p_b.client_account_id, 'detention_free_hours', '{"pickup": 3, "drop": 3}');
  v_cfg jsonb := app.setting_json(p_b.client_account_id, 'halting_per_day_paise', '{"default": 0}');
  v_minutes integer := 0;
  v_rate bigint;
  v_days integer;
begin
  if p_tr.id is null then
    return null;
  end if;
  v_minutes := case when p_tr.loaded_at is null
      then app.detention_minutes(p_tr.reached_pickup_at, null, (v_free ->> 'pickup')::numeric)
      else p_tr.detention_pickup_minutes end
    + case when p_tr.unloaded_at is null
      then app.detention_minutes(p_tr.reached_drop_at, null, (v_free ->> 'drop')::numeric)
      else p_tr.detention_drop_minutes end;
  v_rate := coalesce((v_cfg -> 'by_truck' ->> p_b.truck_type_slug)::bigint, (v_cfg ->> 'default')::bigint, 0);
  v_days := ceil(v_minutes / 1440.0)::integer;
  return jsonb_build_object('minutes', v_minutes, 'days', v_days, 'charge_paise', v_days * v_rate,
    'sample', coalesce((v_cfg ->> 'sample')::boolean, false));
end;
$$;

create or replace function app.clean_truck_types(p text[])
returns text[]
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v text[];
begin
  select coalesce(array_agg(distinct x), '{}') into v from unnest(coalesce(p, '{}')) x;
  if cardinality(v) = 0 or exists (select 1 from unnest(v) x where x not in (select slug from public.truck_types)) then
    raise exception 'Pick the truck types you run' using errcode = '22023', hint = 'invalid_truck_types';
  end if;
  return v;
end;
$$;

drop function app.trip_km_to_pickup(public.trips);
drop function app.trip_charge_class(uuid, text);
drop function app.same_business(uuid, uuid);
drop function app.customer_credit(uuid);
alter table public.transporters drop column referral_code;

insert into public.settings (client_account_id, key, value, description)
select a.id, k.key, k.value, k.description
from public.client_accounts a
cross join (values
  ('cancellation_slabs',
   '{"sample": true, "slabs": [
      {"states": ["requested", "confirmed", "offered", "accepted"], "pct": 0, "min_paise": 0, "label": "Before a truck is assigned"},
      {"states": ["assigned"], "pct": 10, "min_paise": 50000, "label": "After the truck is assigned"},
      {"states": ["reached_pickup"], "pct": 25, "min_paise": 150000, "label": "After the truck reaches pickup"}]}'::jsonb,
   'SAMPLE until the client confirms. Cancellation charge by stage: pct of the fare, at least min_paise, never more than the fare. Stages not listed cannot be cancelled online.'),
  ('halting_per_day_paise', '{"sample": true, "default": 150000, "by_truck": {}}'::jsonb,
   'SAMPLE until the client confirms. Halting charge for each started day at a stop after the free hours (detention_free_hours); by_truck overrides per truck type slug.')
) k (key, value, description)
on conflict (client_account_id, key) do nothing;
delete from public.settings where key in ('trip_charges', 'customer_credit');

update public.truck_types set active = true
where slug in ('mini-truck', 'pickup-8ft', 'lcv-14ft', 'lcv-17ft', 'open-body-22ft', 'reefer-20ft');
delete from public.rate_cards where version = 'sample-2026-12' and is_sample;
do $$
declare
  v_slug text;
begin
  foreach v_slug in array array['truck-22ft', 'truck-24ft', 'container-32ft-sxl', 'open-19ft', 'open-10-tyre',
    'open-12-tyre', 'open-14-tyre', 'open-16-tyre', 'trailer-40ft'] loop
    begin
      delete from public.truck_types where slug = v_slug;
    exception when foreign_key_violation then
      update public.truck_types set active = false where slug = v_slug;
    end;
  end loop;
end $$;
