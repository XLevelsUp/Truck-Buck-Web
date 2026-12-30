-- Served cities: the list, the other names people type, and that saved names
-- end up in the official spelling. Runs in a transaction and rolls back.
begin;

do $$
declare
  a uuid := app.default_client_account_id();
  v_shipper uuid;
  v_transporter uuid;
  v jsonb;
  n integer;
begin
  -- 43 cities, none left as a sample, every one inside India.
  select count(*) into n from public.service_areas
  where active and not is_sample and lat between 8 and 35 and lng between 68 and 97;
  assert n >= 43, 'served cities: ' || n;
  -- No other name points at two cities, or repeats an official name.
  select count(*) into n from (
    select lower(x) from public.service_areas s cross join lateral unnest(s.aliases || s.name) x
    where s.active group by 1 having count(*) > 1) d;
  assert n = 0, 'a name is used twice';

  assert app.canonical_city(' bangalore ') = 'Bengaluru', 'other name';
  assert app.canonical_city('CHENNAI') = 'Chennai', 'capitals';
  assert app.canonical_city('Goa') = 'Panjim', 'Goa';
  assert app.canonical_city(' Karur ') = 'Karur', 'a city not served stays as typed';
  assert app.canonical_city(null) is null, 'null';

  perform set_config('app.reason', 'served cities test', true);
  insert into public.shippers (client_account_id, name) values (a, 'City Test Mills') returning id into v_shipper;
  insert into public.shipper_addresses (client_account_id, shipper_id, label, address, city)
  values (a, v_shipper, 'Godown', '1 Test Road', 'Vizag');
  assert (select city from public.shipper_addresses where shipper_id = v_shipper) = 'Visakhapatnam', 'address';

  insert into public.transporters (client_account_id, name, home_city, service_lanes)
  values (a, 'City Test Transport', 'gurgaon', '[{"from": "Bombay", "to": "*"}, {"from": "Karur", "to": "trichy"}]')
  returning id into v_transporter;
  assert (select home_city from public.transporters where id = v_transporter) = 'Gurugram', 'home city';
  assert (select service_lanes from public.transporters where id = v_transporter)
    = '[{"from": "Mumbai", "to": "*"}, {"from": "Karur", "to": "Tiruchirappalli"}]'::jsonb, 'routes';
  update public.transporters set home_city = 'Calcutta', service_lanes = '[]' where id = v_transporter;
  assert (select home_city || service_lanes::text from public.transporters where id = v_transporter) = 'Kolkata[]', 'changed';

  -- The portal gets every city with its other names.
  v := public.portal_catalogue() -> 'cities';
  assert jsonb_array_length(v) >= 43, 'catalogue';
  assert (select x -> 'aliases' from jsonb_array_elements(v) x where x ->> 'slug' = 'bengaluru') ? 'Bangalore', 'aliases';
end $$;

-- Customers and staff cannot call the helper directly.
do $$
begin
  execute 'set local role authenticated';
  begin
    perform app.canonical_city('Goa');
    raise exception using errcode = 'TB001', message = 'helper is open';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
end $$;

select 'served cities tests passed' as result;
rollback;
