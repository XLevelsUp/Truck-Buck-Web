-- Ops Console sandbox seed: a SEPARATE client account with fake data, one
-- staff login per role, for development, demos and Playwright E2E.
--
-- Safe on a shared project: everything lives in the `truckbuck-sandbox`
-- account (is_sandbox = true), every lead is is_test = true with a fake
-- +91 900002xxxx number, and RLS keeps sandbox staff out of the real account.
-- Idempotent: re-running updates the password and tops up missing rows.
--
-- Run (as the migration owner), with the password from apps/admin/.env.e2e.local:
--   select set_config('seed.staff_password', '<E2E_STAFF_PASSWORD>', false);
--   \i supabase/seed/ops_sandbox.sql
-- Remove: supabase/seed/ops_sandbox_remove.sql

do $$
declare
  v_password text := current_setting('seed.staff_password', true);
  v_account uuid;
  v_team_desk uuid;
  v_team_ops uuid;
  r record;
  v_user uuid;
begin
  if coalesce(char_length(v_password), 0) < 16 then
    raise exception 'Set seed.staff_password (16+ chars) first: see the header of this file';
  end if;

  perform set_config('app.reason', 'Sandbox seed (supabase/seed/ops_sandbox.sql)', true);

  insert into public.client_accounts (slug, name, is_sandbox)
  values ('truckbuck-sandbox', 'TruckBuck Sandbox', true)
  on conflict (slug) do update set name = excluded.name
  returning id into v_account;

  insert into public.teams (client_account_id, name) values (v_account, 'Shipper desk')
  on conflict (client_account_id, name) do update set name = excluded.name
  returning id into v_team_desk;
  insert into public.teams (client_account_id, name) values (v_account, 'Operations')
  on conflict (client_account_id, name) do update set name = excluded.name
  returning id into v_team_ops;

  for r in
    select * from (values
      ('super_admin', 'Sandbox Super Admin', null::text),
      ('ops_manager', 'Sandbox Ops Manager', 'ops'),
      ('team_lead', 'Sandbox Team Lead', 'desk'),
      ('shipper_agent', 'Sandbox Shipper Agent', 'desk'),
      ('dispatch_agent', 'Sandbox Dispatch Agent', 'ops'),
      ('trip_agent', 'Sandbox Trip Agent', 'ops'),
      ('verification_agent', 'Sandbox Verification Agent', 'ops'),
      ('finance', 'Sandbox Finance', null),
      ('qa_auditor', 'Sandbox QA Auditor', null)
    ) as t (role, full_name, team)
  loop
    select id into v_user from auth.users
    where email = 'e2e.' || replace(r.role, '_', '-') || '@truckbuck.test';

    if v_user is null then
      v_user := gen_random_uuid();
      insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
        confirmation_token, recovery_token, email_change_token_new, email_change,
        email_change_token_current, phone_change, phone_change_token, reauthentication_token
      ) values (
        '00000000-0000-0000-0000-000000000000', v_user, 'authenticated', 'authenticated',
        'e2e.' || replace(r.role, '_', '-') || '@truckbuck.test',
        extensions.crypt(v_password, extensions.gen_salt('bf')), now(),
        '{"provider":"email","providers":["email"]}', jsonb_build_object('full_name', r.full_name),
        now(), now(), '', '', '', '', '', '', '', ''
      );
      insert into auth.identities (
        id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at
      ) values (
        gen_random_uuid(), v_user, v_user::text, 'email',
        jsonb_build_object('sub', v_user::text, 'email', 'e2e.' || replace(r.role, '_', '-') || '@truckbuck.test',
          'email_verified', true),
        now(), now(), now()
      );
    else
      update auth.users
      set encrypted_password = extensions.crypt(v_password, extensions.gen_salt('bf')), updated_at = now()
      where id = v_user;
    end if;

    insert into public.staff (client_account_id, user_id, email, full_name, role_id, team_id)
    values (
      v_account, v_user, 'e2e.' || replace(r.role, '_', '-') || '@truckbuck.test', r.full_name,
      (select ro.id from public.roles ro where ro.client_account_id = v_account and ro.key = r.role),
      case r.team when 'desk' then v_team_desk when 'ops' then v_team_ops end
    )
    on conflict (client_account_id, email) do update
      set user_id = excluded.user_id, full_name = excluded.full_name, active = true;
  end loop;

  -- 200 fake leads over the last 30 days, if not already there.
  if (select count(*) from public.leads where client_account_id = v_account) < 200 then
    insert into public.leads (
      client_account_id, created_at, type, name, phone_e164, email, company, city,
      truck_type_slug, weight_tonnes, material, fare_min_paise, fare_max_paise, status,
      details, consent_text_version, is_test, source_path
    )
    select
      v_account,
      now() - make_interval(mins => (i * 217) % (30 * 24 * 60)),
      (array['quote', 'quote', 'quote', 'callback', 'business_enquiry', 'contact',
             'grievance', 'transporter_application', 'driver_waitlist', 'account_deletion'])[1 + i % 10],
      (array['Ramesh', 'Sunita', 'Imran', 'Priya', 'Karthik', 'Meena', 'Arjun', 'Fatima',
             'Gurpreet', 'Lakshmi', 'Vikram', 'Anjali'])[1 + i % 12] || ' ' ||
      (array['Sharma', 'Iyer', 'Khan', 'Patel', 'Reddy', 'Singh', 'Das', 'Nair', 'Joshi'])[1 + (i / 12) % 9],
      '+91900002' || lpad(i::text, 4, '0'),
      case when i % 3 = 0 then 'sandbox' || i || '@example.com' end,
      case when i % 4 = 0 then (array['Shree Agro Traders', 'Om Steel Works', 'Kaveri Textiles',
        'Bharat Cement Depot', 'Coastal Fisheries'])[1 + i % 5] end,
      (array['Mumbai', 'Pune', 'Chennai', 'Bengaluru', 'Delhi', 'Ahmedabad', 'Hyderabad', 'Kolkata'])[1 + i % 8],
      case when i % 10 < 3 then (array['mini-truck', 'lcv-14ft', 'mcv-20ft', 'container-32ft'])[1 + i % 4] end,
      case when i % 10 < 3 then (1 + i % 20)::numeric end,
      case when i % 10 < 3 then (array['Rice bags', 'Steel coils', 'Furniture', 'FMCG cartons'])[1 + i % 4] end,
      case when i % 10 < 3 then (8000 + (i * 137) % 40000) * 100 end,
      case when i % 10 < 3 then (9500 + (i * 137) % 40000) * 100 end,
      case when i < 120 then 'new' else (array['contacted', 'converted', 'lost', 'spam'])[1 + i % 4] end,
      jsonb_build_object('sandbox', true),
      'sandbox-v1',
      true,
      '/sandbox'
    from generate_series(1, 200) as i;
  end if;
end $$;

select a.slug, (select count(*) from public.staff s where s.client_account_id = a.id) as staff,
  (select count(*) from public.leads l where l.client_account_id = a.id) as leads
from public.client_accounts a where a.slug = 'truckbuck-sandbox';
