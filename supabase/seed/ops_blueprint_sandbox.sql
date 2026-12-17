-- Ops blueprint seed, SANDBOX account only (truckbuck-sandbox). Run after
-- supabase/seed/ops_sandbox.sql. Idempotent: does nothing if the sandbox
-- already has shippers.
--
--   3 truck types in use (existing catalogue: lcv-14ft, mcv-20ft, container-32ft)
--   2 contract rates
--   10 shippers, each with a contact and an address (valid GSTIN checksums)
--   15 transporters, each with a contact, a truck and a driver
--      (12 active; 1 documents_pending; 1 suspended; 1 with expired insurance)
--   20 bookings covering every booking state, with trips, POD, invoices,
--      receivables and payables where the state implies them
-- All numbers are fake (+91 90000 3xxxx / 4xxxx / 5xxxx).
--
-- Run (as the migration owner):  \i supabase/seed/ops_blueprint_sandbox.sql

do $$
declare
  v_account uuid := (select id from public.client_accounts where slug = 'truckbuck-sandbox');
  v_types text[] := array['lcv-14ft', 'mcv-20ft', 'container-32ft'];
  v_cities text[] := array['Chennai', 'Coimbatore', 'Bengaluru', 'Hyderabad', 'Mumbai', 'Pune', 'Delhi', 'Ahmedabad', 'Madurai', 'Kochi'];
  v_states text[] := array['confirmed', 'offered', 'accepted', 'assigned', 'reached_pickup', 'loaded',
    'in_transit', 'reached_drop', 'unloaded', 'pod_collected', 'pod_verified', 'invoiced', 'paid',
    'settled', 'closed', 'cancelled', 'exception', 'confirmed', 'offered', 'in_transit'];
  v_shippers uuid[] := '{}';
  v_transporters uuid[] := '{}';
  v_trucks uuid[] := '{}';
  v_drivers uuid[] := '{}';
  v_id uuid;
  v_truck uuid;
  v_driver uuid;
  v_booking uuid;
  v_trip uuid;
  v_invoice uuid;
  v_state text;
  v_seq integer;
  v_base text;
  v_check text;
  v_sum integer;
  v_product integer;
  charset constant text := '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  v_finance_staff uuid;
  i integer;
  k integer;
begin
  if v_account is null then
    raise exception 'Run supabase/seed/ops_sandbox.sql first (no truckbuck-sandbox account)';
  end if;
  if exists (select 1 from public.shippers where client_account_id = v_account) then
    raise notice 'Sandbox already has shippers: nothing to do';
    return;
  end if;
  perform set_config('app.reason', 'Blueprint sandbox seed (supabase/seed/ops_blueprint_sandbox.sql)', true);
  -- Seeded transporters get their final status directly (normally ops_set_transporter_status).
  perform set_config('app.transporter_status', 'on', true);

  -- Shippers -----------------------------------------------------------------
  for i in 1..10 loop
    v_base := '33AAACS' || lpad(i::text, 4, '0') || 'F1Z';
    v_sum := 0;
    for k in 1..14 loop
      v_product := (strpos(charset, substr(v_base, k, 1)) - 1) * (case when k % 2 = 1 then 1 else 2 end);
      v_sum := v_sum + v_product / 36 + v_product % 36;
    end loop;
    v_check := substr(charset, ((36 - v_sum % 36) % 36) + 1, 1);

    insert into public.shippers (client_account_id, name, gstin, pan, credit_terms_days,
      credit_limit_paise, preferred_language, status, tags)
    values (v_account,
      (array['Shree Agro Traders', 'Om Steel Works', 'Kaveri Textiles', 'Bharat Cement Depot',
             'Coastal Fisheries', 'Annapurna Foods', 'Velan Hardware', 'Deccan Polymers',
             'Sakthi Paper Mills', 'Malabar Spices'])[i],
      v_base || v_check, 'AAACS' || lpad(i::text, 4, '0') || 'F',
      (array[0, 7, 15, 30])[1 + i % 4], (1 + i % 5) * 50000000,
      (array['en', 'ta', 'hi'])[1 + i % 3],
      case when i = 10 then 'credit_hold' else 'active' end,
      case when i in (1, 4) then array['vip'] else '{}' end)
    returning id into v_id;
    v_shippers := v_shippers || v_id;

    insert into public.shipper_contacts (client_account_id, shipper_id, name, designation, phone_e164,
      whatsapp_opt_in, preferred_language, is_primary)
    values (v_account, v_id, 'Contact ' || i, 'Logistics', '+91900003' || lpad(i::text, 4, '0'),
      true, (array['en', 'ta', 'hi'])[1 + i % 3], true);

    insert into public.shipper_addresses (client_account_id, shipper_id, label, address, city, state, pincode)
    values (v_account, v_id, 'Warehouse', 'Plot ' || i || ', Industrial Estate', v_cities[1 + (i - 1) % 10],
      'Tamil Nadu', '6000' || lpad(i::text, 2, '0'));
  end loop;

  insert into public.contract_rates (client_account_id, shipper_id, truck_type_slug, from_city, to_city,
    shipper_rate_paise, target_cost_paise)
  values
    (v_account, v_shippers[1], 'lcv-14ft', 'Chennai', 'Bengaluru', 2200000, 1850000),
    (v_account, v_shippers[4], 'mcv-20ft', 'Coimbatore', 'Kochi', 2800000, 2350000);

  -- Transporters, trucks, drivers -----------------------------------------
  for i in 1..15 loop
    insert into public.transporters (client_account_id, name, owner_name, home_city, fleet_size,
      preferred_truck_types, status, status_reason, rating)
    values (v_account,
      'Transport Co ' || i, 'Owner ' || i, v_cities[1 + (i - 1) % 10], 2 + i % 6,
      array[v_types[1 + i % 3]],
      case when i = 13 then 'documents_pending' when i = 14 then 'suspended' else 'active' end,
      case when i = 14 then 'Repeated late pickups (sandbox)' end,
      3.5 + (i % 3) * 0.5)
    returning id into v_id;
    v_transporters := v_transporters || v_id;

    -- Two can be paid: a PAN and a made-up bank account.
    if i in (8, 12) then
      update public.transporters set pan = 'ABCPK' || lpad(i::text, 4, '0') || 'L' where id = v_id;
      insert into public.transporter_bank_accounts (client_account_id, transporter_id, holder_name, account_number, ifsc,
        bank_name, status, decided_at)
      values (v_account, v_id, 'Owner ' || i, lpad(i::text, 12, '0'), 'HDFC0000001', 'Sandbox bank', 'active', now() - interval '3 days');
    end if;

    insert into public.transporter_contacts (client_account_id, transporter_id, name, phone_e164,
      whatsapp_opt_in, preferred_language, is_primary)
    values (v_account, v_id, 'Owner ' || i, '+91900004' || lpad(i::text, 4, '0'), true,
      (array['ta', 'hi', 'en'])[1 + i % 3], true);

    insert into public.trucks (client_account_id, transporter_id, vehicle_number, truck_type_slug,
      capacity_tonnes, permit_type, rc_expiry, insurance_expiry, permit_expiry, fitness_expiry,
      puc_expiry, has_gps, last_known_city)
    values (v_account, v_id, 'TN' || lpad((10 + i)::text, 2, '0') || 'AB' || lpad((1000 + i)::text, 4, '0'),
      v_types[1 + i % 3], (array[7, 12, 25])[1 + i % 3], 'national',
      current_date + 900,
      case when i = 15 then current_date - 3 else current_date + 200 end,
      current_date + 300, current_date + 400, current_date + 90,
      i % 2 = 0, v_cities[1 + (i - 1) % 10])
    returning id into v_truck;
    v_trucks := v_trucks || v_truck;

    insert into public.drivers (client_account_id, transporter_id, name, phone_e164, licence_number,
      licence_expiry, languages, has_smartphone, app_installed)
    values (v_account, v_id, 'Driver ' || i, '+91900005' || lpad(i::text, 4, '0'),
      'TN' || lpad(i::text, 2, '0') || '2015000' || lpad(i::text, 4, '0'), current_date + 1000,
      array[(array['ta', 'hi', 'en'])[1 + i % 3]], i % 3 <> 0, i % 4 = 0)
    returning id into v_driver;
    v_drivers := v_drivers || v_driver;

    insert into public.truck_drivers (client_account_id, truck_id, driver_id)
    values (v_account, v_truck, v_driver);
  end loop;

  -- Bookings across every state -------------------------------------------
  select s.id into v_finance_staff
  from public.staff s join public.roles r on r.id = s.role_id
  where s.client_account_id = v_account and r.key = 'finance';

  perform set_config('app.booking_transition', 'on', true);
  for i in 1..20 loop
    v_state := v_states[i];
    v_seq := (select seq from public.booking_states where key = v_state);
    k := 1 + (i - 1) % 12; -- active transporters 1..12 have valid trucks

    insert into public.bookings (client_account_id, shipper_id, shipper_contact_id, truck_type_slug,
      pickup_window_start, pickup_window_end, material, weight_tonnes, packages, loading_by,
      unloading_by, payment_terms_days, shipper_fare_paise, transporter_cost_paise, status,
      status_changed_at, transporter_id, truck_id, driver_id, exception_from_state, status_reason)
    values (v_account, v_shippers[1 + (i - 1) % 10],
      (select id from public.shipper_contacts where shipper_id = v_shippers[1 + (i - 1) % 10] limit 1),
      (select truck_type_slug from public.trucks where id = v_trucks[k]),
      now() + make_interval(hours => 24 - i * 6), now() + make_interval(hours => 26 - i * 6),
      (array['Rice bags', 'Steel coils', 'Cotton bales', 'Cement', 'Frozen fish'])[1 + i % 5],
      (5 + i % 15)::numeric, 100 + i * 10, 'shipper', 'shipper', 15,
      (18000 + i * 900) * 100,
      case when v_seq >= 30 and v_state <> 'cancelled' then (15000 + i * 750) * 100 end,
      v_state, now() - make_interval(mins => i * 37),
      case when v_seq >= 30 and v_state <> 'cancelled' then v_transporters[k] end,
      case when v_seq >= 40 and v_state <> 'cancelled' then v_trucks[k] end,
      case when v_seq >= 40 and v_state <> 'cancelled' then v_drivers[k] end,
      case when v_state = 'exception' then 'in_transit' end,
      case when v_state = 'cancelled' then 'Shipper postponed the load (sandbox)'
           when v_state = 'exception' then 'Breakdown near Krishnagiri (sandbox)' end)
    returning id into v_booking;

    insert into public.booking_stops (client_account_id, booking_id, seq, kind, address, city)
    values
      (v_account, v_booking, 1, 'pickup', 'Warehouse gate 2', v_cities[1 + (i - 1) % 10]),
      (v_account, v_booking, 2, 'drop', 'Customer DC', v_cities[1 + i % 10]);

    if v_state in ('offered', 'accepted') or (v_seq >= 30 and v_state <> 'cancelled') then
      insert into public.booking_offers (client_account_id, booking_id, transporter_id, offered_rate_paise, status, responded_at)
      values (v_account, v_booking, v_transporters[k], (15000 + i * 750) * 100,
        case when v_state = 'offered' then 'pending' else 'accepted' end,
        case when v_state = 'offered' then null else now() end);
    end if;

    if v_seq >= 40 and v_state <> 'cancelled' then
      insert into public.trips (client_account_id, booking_id, truck_id, driver_id, started_at,
        last_event_at, last_location_text, delay_risk)
      values (v_account, v_booking, v_trucks[k], v_drivers[k],
        case when v_seq >= 50 then now() - interval '20 hours' end, now() - interval '1 hour',
        v_cities[1 + i % 10] || ' bypass', case when v_state = 'exception' then 'high' else 'none' end)
      returning id into v_trip;

      insert into public.trip_events (client_account_id, trip_id, kind, state, location_text, source)
      values (v_account, v_trip, 'status', case when v_state = 'exception' then 'in_transit' else v_state end,
        v_cities[1 + i % 10] || ' bypass', 'call');
      if v_state = 'exception' then
        insert into public.trip_events (client_account_id, trip_id, kind, exception_type, severity, location_text, source)
        values (v_account, v_trip, 'exception', 'breakdown', 'high', 'NH44 near Krishnagiri', 'call');
      end if;
      if v_state in ('in_transit', 'exception') then
        insert into public.check_calls (client_account_id, trip_id, due_at, rule)
        values (v_account, v_trip, now() + interval '2 hours', 'in_transit_every_4h');
      end if;
    end if;

    if v_seq between 100 and 150 then
      insert into public.pods (client_account_id, booking_id, received_by, received_at, packages_received,
        status, verified_by, verified_at)
      values (v_account, v_booking, 'Store manager', now() - interval '6 hours', 100 + i * 10,
        case when v_seq >= 110 then 'verified' else 'pending' end,
        case when v_seq >= 110 then (select s.id from public.staff s join public.roles r on r.id = s.role_id
                                     where s.client_account_id = v_account and r.key = 'team_lead') end,
        case when v_seq >= 110 then now() - interval '2 hours' end);
    end if;

    if v_seq between 120 and 150 then
      insert into public.invoices (client_account_id, booking_id, shipper_id, invoice_number, invoice_date, place_of_supply,
        subtotal_paise, cgst_paise, sgst_paise, status)
      values (v_account, v_booking, v_shippers[1 + (i - 1) % 10], 'SEED-' || lpad(i::text, 3, '0'), current_date - 3, 'Tamil Nadu',
        (18000 + i * 900) * 100, (18000 + i * 900) * 6, (18000 + i * 900) * 6, 'draft')
      returning id into v_invoice;
      insert into public.invoice_lines (client_account_id, invoice_id, description, sac_code, rate_paise, amount_paise, tax_rate_pct)
      values (v_account, v_invoice, 'Freight (sandbox)', '996511', (18000 + i * 900) * 100, (18000 + i * 900) * 100, 12);
      -- Lines can only be written while it is a draft.
      update public.invoices set status = 'issued' where id = v_invoice;
      insert into public.receivables (client_account_id, shipper_id, invoice_id, amount_paise, received_paise, due_on, status)
      values (v_account, v_shippers[1 + (i - 1) % 10], v_invoice, (18000 + i * 900) * 112,
        case when v_seq >= 130 then (18000 + i * 900) * 112 else 0 end, current_date + 12,
        case when v_seq >= 130 then 'paid' else 'open' end);
    end if;

    if v_seq between 60 and 150 then
      insert into public.payables (client_account_id, transporter_id, booking_id, kind, amount_paise, status)
      values (v_account, v_transporters[k], v_booking, 'advance', (15000 + i * 750) * 70,
        case when v_seq >= 140 then 'paid' else 'open' end);
    end if;
  end loop;
  perform set_config('app.booking_transition', 'off', true);
end $$;

select
  (select count(*) from public.shippers s join public.client_accounts a on a.id = s.client_account_id where a.slug = 'truckbuck-sandbox') as shippers,
  (select count(*) from public.transporters s join public.client_accounts a on a.id = s.client_account_id where a.slug = 'truckbuck-sandbox') as transporters,
  (select count(*) from public.trucks s join public.client_accounts a on a.id = s.client_account_id where a.slug = 'truckbuck-sandbox') as trucks,
  (select count(*) from public.bookings s join public.client_accounts a on a.id = s.client_account_id where a.slug = 'truckbuck-sandbox') as bookings,
  (select count(distinct status) from public.bookings s join public.client_accounts a on a.id = s.client_account_id where a.slug = 'truckbuck-sandbox') as booking_states_covered;
