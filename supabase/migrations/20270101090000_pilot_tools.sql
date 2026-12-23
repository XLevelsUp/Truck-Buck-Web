-- FR8 parity phase 7, part C1: tools for the pilot.
--
-- 1. The `pilot` setting. Off by default. When on, only invited numbers can
--    register a company or trucks on the portal, and customers can price and
--    book only the pilot lanes (no lanes listed means every lane).
--    People who already have access, team invitations and access given by staff
--    are not affected.
-- 2. Problem reports from the portal, sorted by staff in the console. The pilot
--    is done when no critical report is open.

insert into public.settings (client_account_id, key, value, description)
select a.id, 'pilot', '{"enabled": false, "lanes": []}'::jsonb,
  'Pilot limits on the portal: invited numbers only, and the lanes customers may book. Change it on the Pilot page.'
from public.client_accounts a
on conflict (client_account_id, key) do nothing;

create table public.pilot_numbers (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  side               text not null check (side in ('shipper', 'owner')),
  name               text not null check (char_length(name) between 2 and 120),
  phone_e164         text not null check (phone_e164 ~ '^\+91[6-9][0-9]{9}$'),
  active             boolean not null default true,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid
);
create unique index pilot_numbers_phone_idx on public.pilot_numbers (client_account_id, phone_e164, side) where active;
comment on table public.pilot_numbers is 'Numbers invited to the pilot. Written only by functions.';
select app.setup_ops_table('public.pilot_numbers', 'settings', array['phone_e164']);
revoke insert, update on public.pilot_numbers from authenticated;

create table public.problem_reports (
  id                 uuid primary key default gen_random_uuid(),
  client_account_id  uuid not null references public.client_accounts (id),
  reporter_id        uuid references auth.users (id) on delete set null,
  reporter_name      text,
  side               text not null check (side in ('shipper', 'owner')),
  page               text check (char_length(page) <= 200),
  device             text check (char_length(device) <= 300),
  message            text not null check (char_length(message) between 5 and 1000),
  severity           text check (severity in ('critical', 'major', 'minor')),
  status             text not null default 'open' check (status in ('open', 'fixed', 'closed')),
  staff_note         text check (char_length(staff_note) <= 1000),
  resolved_at        timestamptz,
  created_at         timestamptz not null default now(),
  created_by         uuid,
  updated_at         timestamptz not null default now(),
  updated_by         uuid
);
create index problem_reports_list_idx on public.problem_reports (client_account_id, status, created_at desc);
create index problem_reports_reporter_idx on public.problem_reports (reporter_id, created_at desc);
comment on table public.problem_reports is 'Problems reported from the portal. Written only by functions.';
select app.setup_ops_table('public.problem_reports', 'tickets');
revoke insert, update on public.problem_reports from authenticated;

-- ---------------------------------------------------------------------------
-- The limits.
-- ---------------------------------------------------------------------------
create or replace function app.pilot_check(p_side text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_account uuid := app.default_client_account_id();
begin
  if coalesce((app.setting(v_account, 'pilot') ->> 'enabled')::boolean, false)
     and not exists (select 1 from public.pilot_numbers n where n.client_account_id = v_account
       and n.phone_e164 = app.portal_phone() and n.side = p_side and n.active) then
    raise exception 'We are starting with a small group. Call us if you would like to join.'
      using errcode = '42501', hint = 'pilot_only';
  end if;
end;
$$;
revoke all on function app.pilot_check(text) from public, anon, authenticated;

create or replace function app.pilot_lane_check(p_account uuid, p_from text, p_to text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb := app.setting(p_account, 'pilot');
begin
  if coalesce((v ->> 'enabled')::boolean, false)
     and jsonb_array_length(coalesce(v -> 'lanes', '[]'::jsonb)) > 0
     and not v -> 'lanes' @> jsonb_build_array(jsonb_build_object('from', p_from, 'to', p_to)) then
    raise exception 'We are not booking this route online yet. Call us and we will help.'
      using errcode = '22023', hint = 'pilot_lane';
  end if;
end;
$$;
revoke all on function app.pilot_lane_check(uuid, text, text) from public, anon, authenticated;

-- One line added to each of three functions; everything else in them stays.
do $$
declare
  x record;
  d text;
begin
  for x in select * from (values
    ('public.portal_register_shipper(text, text, text)', '  if char_length(v_name) not between 2 and 160 then',
      '  perform app.pilot_check(''shipper'');'),
    ('public.portal_register_transporter(jsonb)', '  if char_length(v_name) not between 2 and 160 then',
      '  perform app.pilot_check(''owner'');'),
    ('public.portal_quote_inputs(text, text, text)', '  select to_jsonb(r) into v_card',
      '  perform app.pilot_lane_check(v_member.client_account_id, p_from, p_to);')
  ) v(fn, anchor, line) loop
    d := pg_get_functiondef(x.fn::regprocedure);
    if strpos(d, x.anchor) = 0 or strpos(d, 'app.pilot_') > 0 then
      raise exception 'Cannot add the pilot check to %', x.fn;
    end if;
    execute replace(d, x.anchor, x.line || E'\n' || x.anchor);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- Portal: report a problem.
-- ---------------------------------------------------------------------------
create or replace function public.portal_report_problem(p_message text, p_page text default null, p_device text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_me jsonb := public.portal_me(); -- refuses signed-out and staff callers
  v_account uuid;
  v_side text;
  v_message text := btrim(coalesce(p_message, ''));
begin
  select m.client_account_id into v_account from public.portal_memberships m where m.user_id = v_uid and m.active;
  if v_account is not null then
    v_side := 'shipper';
  else
    select x.client_account_id into v_account from public.transporter_portal_access x where x.user_id = v_uid and x.active;
    v_side := 'owner';
  end if;
  if v_account is null or v_me ->> 'next' not in ('ready', 'owner') then
    raise exception 'Finish signing up first, or call us' using errcode = '42501', hint = 'not_registered';
  end if;
  if char_length(v_message) not between 5 and 1000 then
    raise exception 'Tell us what went wrong in a few words' using errcode = '22023', hint = 'message_required';
  end if;
  -- One report at a time per person, so the daily limit holds.
  perform pg_advisory_xact_lock(hashtextextended('problem_report:' || v_uid, 0));
  if (select count(*) from public.problem_reports r where r.reporter_id = v_uid
      and r.created_at > now() - interval '1 day') >= 10 then
    raise exception 'You have sent 10 reports today. Call us about anything urgent.'
      using errcode = '54000', hint = 'too_many_today';
  end if;
  perform set_config('app.reason', 'Reported on the portal', true);
  insert into public.problem_reports (client_account_id, reporter_id, reporter_name, side, page, device, message)
  values (v_account, v_uid, coalesce(v_me -> 'company' ->> 'name', v_me -> 'owner' ->> 'name'), v_side,
    left(nullif(btrim(coalesce(p_page, '')), ''), 200), left(nullif(btrim(coalesce(p_device, '')), ''), 300), v_message);
  perform app.notify_role(v_account, 'tickets.approve', 'system', 'Problem reported on the portal',
    left(v_message, 200), '/pilot');
end;
$$;
revoke all on function public.portal_report_problem(text, text, text) from public, anon;
grant execute on function public.portal_report_problem(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Console.
-- ---------------------------------------------------------------------------
create or replace function public.ops_pilot(p_account uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v jsonb := coalesce(app.setting(p_account, 'pilot'), '{}'::jsonb);
begin
  if not app.has_permission(p_account, 'tickets.view') then
    raise exception 'Your role cannot see the pilot' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'lanes', coalesce(v -> 'lanes', '[]'::jsonb),
    'cities', coalesce((select jsonb_agg(jsonb_build_object('slug', s.slug, 'name', s.name) order by s.name)
      from public.service_areas s where s.active), '[]'::jsonb),
    'numbers', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'side', n.side, 'name', n.name,
        'phone_masked', app.mask_phone(n.phone_e164),
        'joined', case n.side
          when 'shipper' then exists (select 1 from public.mobile_profiles p join public.portal_memberships m
            on m.user_id = p.user_id and m.active and m.client_account_id = p_account where p.phone_e164 = n.phone_e164)
          else exists (select 1 from public.transporter_portal_access x where x.phone_e164 = n.phone_e164
            and x.active and x.user_id is not null and x.client_account_id = p_account) end)
        order by n.side desc, n.name)
      from public.pilot_numbers n where n.client_account_id = p_account and n.active), '[]'::jsonb),
    'counts', (select jsonb_build_object(
        'open', count(*) filter (where r.status = 'open'),
        'critical', count(*) filter (where r.status = 'open' and r.severity = 'critical'),
        'unsorted', count(*) filter (where r.status = 'open' and r.severity is null),
        'today', count(*) filter (where (r.created_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date))
      from public.problem_reports r where r.client_account_id = p_account),
    'reports', coalesce((select jsonb_agg(to_jsonb(q) order by q.status <> 'open',
          case q.severity when 'critical' then 0 when 'major' then 2 when 'minor' then 3 else 1 end, q.created_at desc)
      from (select r.id, r.reporter_name, r.side, r.page, r.device, r.message, r.severity, r.status, r.staff_note,
          r.created_at, r.resolved_at
        from public.problem_reports r where r.client_account_id = p_account
        order by r.status <> 'open', r.created_at desc limit 200) q), '[]'::jsonb));
end;
$$;
revoke all on function public.ops_pilot(uuid) from public, anon;
grant execute on function public.ops_pilot(uuid) to authenticated;

create or replace function public.ops_save_pilot(p_account uuid, p_enabled boolean, p_lanes jsonb, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lanes jsonb;
begin
  if not app.has_permission(p_account, 'settings.edit') then
    raise exception 'Your role cannot change the pilot' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'Give a reason (at least 5 characters)' using errcode = 'P0001', hint = 'reason_required';
  end if;
  if p_enabled is null or jsonb_typeof(coalesce(p_lanes, '[]'::jsonb)) <> 'array' then
    raise exception 'Invalid pilot settings' using errcode = '22023';
  end if;
  select coalesce(jsonb_agg(distinct jsonb_build_object('from', l ->> 'from', 'to', l ->> 'to')), '[]'::jsonb) into v_lanes
  from jsonb_array_elements(coalesce(p_lanes, '[]'::jsonb)) l;
  if exists (select 1 from jsonb_array_elements(v_lanes) l
      where l ->> 'from' is not distinct from l ->> 'to'
        or not exists (select 1 from public.service_areas s where s.slug = l ->> 'from' and s.active)
        or not exists (select 1 from public.service_areas s where s.slug = l ->> 'to' and s.active)) then
    raise exception 'Pick two different cities we serve for each lane' using errcode = '22023', hint = 'invalid_route';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  insert into public.settings (client_account_id, key, value, description)
  values (p_account, 'pilot', jsonb_build_object('enabled', p_enabled, 'lanes', v_lanes),
    'Pilot limits on the portal: invited numbers only, and the lanes customers may book. Change it on the Pilot page.')
  on conflict (client_account_id, key) do update set value = excluded.value;
  return public.ops_pilot(p_account);
end;
$$;
revoke all on function public.ops_save_pilot(uuid, boolean, jsonb, text) from public, anon;
grant execute on function public.ops_save_pilot(uuid, boolean, jsonb, text) to authenticated;

create or replace function public.ops_add_pilot_number(p_account uuid, p_side text, p_name text, p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_digits text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if not app.has_permission(p_account, 'settings.edit') then
    raise exception 'Your role cannot change the pilot' using errcode = '42501';
  end if;
  if coalesce(p_side, '') not in ('shipper', 'owner') then
    raise exception 'Choose customer or truck owner' using errcode = '22023', hint = 'invalid_side';
  end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 2 and 120 then
    raise exception 'Enter a name' using errcode = '22023', hint = 'invalid_name';
  end if;
  v_digits := right(v_digits, 10);
  if v_digits !~ '^[6-9][0-9]{9}$' or regexp_replace(p_phone, '\D', '', 'g') !~ '^(91|0)?[6-9][0-9]{9}$' then
    raise exception 'Enter a 10-digit Indian mobile number' using errcode = '22023', hint = 'invalid_phone';
  end if;
  perform set_config('app.reason', 'Invited to the pilot', true);
  insert into public.pilot_numbers (client_account_id, side, name, phone_e164)
  values (p_account, p_side, btrim(p_name), '+91' || v_digits);
  return public.ops_pilot(p_account);
exception when unique_violation then
  raise exception 'This number is already invited' using errcode = '23505', hint = 'duplicate';
end;
$$;
revoke all on function public.ops_add_pilot_number(uuid, text, text, text) from public, anon;
grant execute on function public.ops_add_pilot_number(uuid, text, text, text) to authenticated;

/** Stops a number from signing up. It does not take away access someone already has. */
create or replace function public.ops_remove_pilot_number(p_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.pilot_numbers;
begin
  select * into v from public.pilot_numbers where id = p_id and active for update;
  if v.id is null or not app.has_permission(v.client_account_id, 'settings.edit') then
    raise exception 'Not found' using errcode = '42501';
  end if;
  if coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'Give a reason (at least 5 characters)' using errcode = 'P0001', hint = 'reason_required';
  end if;
  perform set_config('app.reason', btrim(p_reason), true);
  update public.pilot_numbers set active = false where id = p_id;
  return public.ops_pilot(v.client_account_id);
end;
$$;
revoke all on function public.ops_remove_pilot_number(uuid, text) from public, anon;
grant execute on function public.ops_remove_pilot_number(uuid, text) to authenticated;

create or replace function public.ops_update_problem_report(p_id uuid, p_severity text, p_status text, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.problem_reports;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  select * into v from public.problem_reports where id = p_id for update;
  if v.id is null or not app.has_permission(v.client_account_id, 'tickets.edit') then
    raise exception 'Report not found or your role cannot change it' using errcode = '42501';
  end if;
  if coalesce(p_severity, '') not in ('critical', 'major', 'minor') then
    raise exception 'Say how serious it is' using errcode = '22023', hint = 'invalid_severity';
  end if;
  if coalesce(p_status, '') not in ('open', 'fixed', 'closed') then
    raise exception 'Choose a status' using errcode = '22023', hint = 'invalid_status';
  end if;
  if p_status <> 'open' and coalesce(char_length(v_note), 0) < 5 then
    raise exception 'Say what was done (at least 5 characters)' using errcode = 'P0001', hint = 'note_required';
  end if;
  -- Only a lead takes a critical problem off the list, by closing it or calling it less serious.
  if v.severity = 'critical' and v.status = 'open' and (p_severity <> 'critical' or p_status <> 'open')
     and not app.has_permission(v.client_account_id, 'tickets.approve') then
    raise exception 'Ask a team lead to close or downgrade a critical problem' using errcode = '42501', hint = 'needs_lead';
  end if;
  perform set_config('app.reason', coalesce(v_note, 'Problem report sorted'), true);
  update public.problem_reports set severity = p_severity, status = p_status, staff_note = coalesce(v_note, staff_note),
    resolved_at = case when p_status = 'open' then null else coalesce(resolved_at, now()) end
  where id = p_id;
  return public.ops_pilot(v.client_account_id);
end;
$$;
revoke all on function public.ops_update_problem_report(uuid, text, text, text) from public, anon;
grant execute on function public.ops_update_problem_report(uuid, text, text, text) to authenticated;
