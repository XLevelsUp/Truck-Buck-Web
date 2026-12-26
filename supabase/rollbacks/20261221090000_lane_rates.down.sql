-- Reverses 20261221090000_lane_rates.sql. Imported trips are lost: export
-- public.lane_trips first if they are needed.
select cron.unschedule('lane-rates-refresh');
drop function if exists public.ops_import_lane_trips(uuid, jsonb);
drop function if exists public.site_lane_trips(text, text, text, text, boolean, integer, integer);
drop function if exists public.site_lane_rates(text, text, text, boolean);

/** Pricing inputs for the fare-quote function, read as the caller (permission-checked). */
create or replace function public.ops_quote_inputs(
  p_account uuid,
  p_truck_type text,
  p_shipper uuid default null,
  p_from_city text default null,
  p_to_city text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_card jsonb;
  v_contract jsonb;
begin
  if not (app.has_permission(p_account, 'quotes.create') or app.has_permission(p_account, 'bookings.create')) then
    raise exception 'Your role cannot price bookings' using errcode = '42501';
  end if;
  select to_jsonb(r) into v_card
  from public.rate_cards r
  where r.truck_type_slug = p_truck_type and r.active
  order by r.is_sample -- a real card wins over the sample one
  limit 1;
  if p_shipper is not null and p_from_city is not null and p_to_city is not null then
    select to_jsonb(c) into v_contract
    from public.contract_rates c
    where c.client_account_id = p_account and c.shipper_id = p_shipper
      and c.truck_type_slug = p_truck_type
      and lower(c.from_city) = lower(btrim(p_from_city)) and lower(c.to_city) = lower(btrim(p_to_city))
      and c.valid_from <= current_date and (c.valid_to is null or c.valid_to >= current_date)
    order by c.valid_from desc
    limit 1;
  end if;
  return jsonb_build_object(
    'rate_card', v_card,
    'contract_rate', v_contract,
    'target_cost_pct', app.setting_num(p_account, 'target_cost_pct', 88),
    'fare_limit_pct', app.fare_adjust_limit_pct(p_account)
  );
end;
$$;
revoke all on function public.ops_quote_inputs(uuid, text, uuid, text, text) from public, anon;
grant execute on function public.ops_quote_inputs(uuid, text, uuid, text, text) to authenticated, service_role;

drop function if exists app.lane_rate_rows(text, text, boolean);
drop function if exists app.refresh_lane_rates();
drop table if exists public.lane_rates;
drop table if exists public.lane_trips;
drop function if exists app.lane_shipper_key(text);
drop function if exists app.lane_rate_setting(text, integer);
delete from public.site_config where key = 'lane.rates';
