-- FR8 parity phase 8: alerts on the phone for portal customers and truck owners.
--
-- A person turns alerts on per browser (portal_devices). Triggers put short
-- messages in push_messages; the push-send Edge Function claims and sends them.
-- Messages carry the booking number and what happened, never an amount,
-- address, name or phone number: they can show on a locked screen.
-- Off until the `push` setting is on. A failed alert never blocks a booking.

insert into public.settings (client_account_id, key, value, description)
select a.id, 'push', '{"enabled": false}'::jsonb,
  'Alerts on the phone for portal users. Turn on after the push keys are set (see docs/fr8-parity-plan.md, Phase 8).'
from public.client_accounts a
on conflict (client_account_id, key) do nothing;

create table public.portal_devices (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  endpoint    text not null unique check (char_length(endpoint) <= 1000),
  p256dh      text not null check (p256dh ~ '^[A-Za-z0-9_-]{87}=?$'),
  auth        text not null check (auth ~ '^[A-Za-z0-9_-]{22}(==)?$'),
  created_at  timestamptz not null default now()
);
create index portal_devices_user_idx on public.portal_devices (user_id);
alter table public.portal_devices enable row level security;
revoke all on public.portal_devices from public, anon, authenticated;
comment on table public.portal_devices is 'Browsers that get portal alerts. No direct access: functions only.';

create table public.push_messages (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 80),
  body        text not null check (char_length(body) between 1 and 160),
  link        text not null check (link ~ '^/[a-zA-Z0-9/_-]*$'),
  status      text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed')),
  attempts    integer not null default 0,
  claimed_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index push_messages_queue_idx on public.push_messages (created_at) where status in ('pending', 'sending');
create index push_messages_user_idx on public.push_messages (user_id);
alter table public.push_messages enable row level security;
revoke all on public.push_messages from public, anon, authenticated;
comment on table public.push_messages is 'Portal alerts waiting to be sent, kept 30 days. No direct access: functions only.';

/** Only the browsers' own push services, so the sender can never be pointed at another address. */
create or replace function app.push_endpoint_ok(p_endpoint text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(p_endpoint ~ ('^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com'
    || '|[a-z0-9-]+\.push\.apple\.com|([a-z0-9-]+\.)+notify\.windows\.com)/[^\s@\\]+$'), false);
$$;
revoke all on function app.push_endpoint_ok(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Portal: this browser on, off, and is it mine.
-- ---------------------------------------------------------------------------
create or replace function public.portal_save_device(p_endpoint text, p_p256dh text, p_auth text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null or app.is_any_staff() or public.portal_me() ->> 'next' not in ('ready', 'owner') then
    raise exception 'Finish signing up first' using errcode = '42501', hint = 'not_registered';
  end if;
  if not app.push_endpoint_ok(p_endpoint) or coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{87}=?$'
     or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{22}(==)?$' then
    raise exception 'Alerts do not work in this browser' using errcode = '22023', hint = 'invalid_device';
  end if;
  -- The same browser under a new login belongs to the new person.
  insert into public.portal_devices (user_id, endpoint, p256dh, auth) values (v_uid, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
    created_at = now();
  -- Five browsers a person; the oldest go.
  delete from public.portal_devices d where d.user_id = v_uid and d.id not in (
    select k.id from public.portal_devices k where k.user_id = v_uid order by k.created_at desc, k.endpoint = p_endpoint desc limit 5);
end;
$$;
revoke all on function public.portal_save_device(text, text, text) from public, anon;
grant execute on function public.portal_save_device(text, text, text) to authenticated;

create or replace function public.portal_remove_device(p_endpoint text)
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.portal_devices where endpoint = p_endpoint and user_id = (select auth.uid());
$$;
revoke all on function public.portal_remove_device(text) from public, anon;
grant execute on function public.portal_remove_device(text) to authenticated;

create or replace function public.portal_has_device(p_endpoint text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.portal_devices where endpoint = p_endpoint and user_id = (select auth.uid()));
$$;
revoke all on function public.portal_has_device(text) from public, anon;
grant execute on function public.portal_has_device(text) to authenticated;

-- ---------------------------------------------------------------------------
-- What sends an alert. The person who did it is not told.
-- ---------------------------------------------------------------------------
create or replace function app.push_enabled(p_account uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(app.setting(p_account, 'push') -> 'enabled' = 'true'::jsonb, false);
$$;
revoke all on function app.push_enabled(uuid) from public, anon, authenticated;

create or replace function app.push_shipper(p_account uuid, p_shipper uuid, p_roles text[], p_title text, p_body text, p_link text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.push_messages (user_id, title, body, link)
  select m.user_id, p_title, p_body, p_link from public.portal_memberships m
  where app.push_enabled(p_account) and m.client_account_id = p_account and m.shipper_id = p_shipper and m.active
    and m.role = any (p_roles) and m.user_id is distinct from (select auth.uid())
    and exists (select 1 from public.portal_devices d where d.user_id = m.user_id);
$$;
revoke all on function app.push_shipper(uuid, uuid, text[], text, text, text) from public, anon, authenticated;

create or replace function app.push_owner(p_account uuid, p_transporter uuid, p_title text, p_body text, p_link text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.push_messages (user_id, title, body, link)
  select x.user_id, p_title, p_body, p_link from public.transporter_portal_access x
  where app.push_enabled(p_account) and x.client_account_id = p_account and x.transporter_id = p_transporter
    and x.active and x.user_id is distinct from (select auth.uid())
    and exists (select 1 from public.portal_devices d where d.user_id = x.user_id);
$$;
revoke all on function app.push_owner(uuid, uuid, text, text, text) from public, anon, authenticated;

create or replace function app.push_booking_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_text text;
begin
  -- Coming back from an exception repeats a step people were already told about.
  if old.status = 'exception' and new.status <> 'cancelled' then
    return null;
  end if;
  v_text := case new.status
    when 'confirmed' then case when old.status = 'requested' then 'Your booking is confirmed.' end
    when 'assigned' then 'A truck is assigned.'
    when 'reached_pickup' then 'The truck is at the pickup.'
    when 'loaded' then 'The truck is loaded.'
    when 'reached_drop' then 'The truck is at the drop.'
    when 'unloaded' then 'The goods are unloaded.'
    when 'cancelled' then 'The booking is cancelled.' end;
  if v_text is not null then
    perform app.push_shipper(new.client_account_id, new.shipper_id, array['owner', 'booker'], new.ref, v_text, '/bookings/' || new.ref);
  elsif new.status = 'invoiced' then
    perform app.push_shipper(new.client_account_id, new.shipper_id, array['owner', 'accounts'], new.ref, 'Your invoice is ready.', '/payments');
  end if;
  v_text := case new.status
    when 'assigned' then 'Your truck is confirmed for this trip.'
    when 'pod_verified' then 'Your POD is accepted.'
    when 'cancelled' then 'This trip is cancelled.' end;
  if v_text is not null and coalesce(new.transporter_id, old.transporter_id) is not null then
    perform app.push_owner(new.client_account_id, coalesce(new.transporter_id, old.transporter_id), new.ref, v_text, '/trips');
  end if;
  return null;
exception when others then
  raise warning 'push alert skipped: %', sqlstate;
  return null;
end;
$$;
revoke all on function app.push_booking_change() from public, anon, authenticated;
create trigger bookings_zz_push after update of status on public.bookings
  for each row when (old.status is distinct from new.status) execute function app.push_booking_change();

create or replace function app.push_offer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- An owner taking a load from the board also makes an offer row: no alert for that.
  if not exists (select 1 from public.transporter_portal_access x
      where x.transporter_id = new.transporter_id and x.active and x.user_id = (select auth.uid())) then
    perform app.push_owner(new.client_account_id, new.transporter_id, 'New load for you',
      'Open TruckBuck to see the load and answer.', '/loads');
  end if;
  return null;
exception when others then
  raise warning 'push alert skipped: %', sqlstate;
  return null;
end;
$$;
revoke all on function app.push_offer() from public, anon, authenticated;
create trigger booking_offers_zz_push after insert on public.booking_offers
  for each row when (new.status = 'pending') execute function app.push_offer();

create or replace function app.push_payout()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.push_owner(new.client_account_id, new.transporter_id, 'Payment sent',
    'TruckBuck has sent a payment to your bank account.', '/earnings');
  return null;
exception when others then
  raise warning 'push alert skipped: %', sqlstate;
  return null;
end;
$$;
revoke all on function app.push_payout() from public, anon, authenticated;
create trigger payouts_zz_push after update of status on public.payouts
  for each row when (new.status = 'paid' and old.status is distinct from 'paid') execute function app.push_payout();

-- ---------------------------------------------------------------------------
-- Sender (service role) and schedule.
-- ---------------------------------------------------------------------------
create or replace function public.svc_claim_push(p_limit integer default 50)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v jsonb;
begin
  delete from public.push_messages where created_at < now() - interval '30 days';
  -- Old news is not sent; three tries at most.
  update public.push_messages set status = 'failed'
  where status in ('pending', 'sending') and (created_at < now() - interval '6 hours'
    or (attempts >= 3 and claimed_at < now() - interval '5 minutes'));
  with due as (
    select p.id from public.push_messages p
    where p.status = 'pending' or (p.status = 'sending' and p.claimed_at < now() - interval '5 minutes')
    order by p.created_at limit least(greatest(coalesce(p_limit, 50), 1), 200) for update skip locked
  ), claimed as (
    update public.push_messages p set status = 'sending', claimed_at = now(), attempts = p.attempts + 1
    from due where p.id = due.id returning p.*
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'body', c.body, 'link', c.link,
    'devices', coalesce((select jsonb_agg(jsonb_build_object('endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth))
      from public.portal_devices d where d.user_id = c.user_id), '[]'::jsonb))), '[]'::jsonb) into v
  from claimed c;
  return v;
end;
$$;
revoke all on function public.svc_claim_push(integer) from public, anon, authenticated;
grant execute on function public.svc_claim_push(integer) to service_role;

/** p_sent: message ids that are done. p_gone: browsers that no longer take alerts. The rest is tried again. */
create or replace function public.svc_finish_push(p_sent uuid[], p_gone text[])
returns void
language sql
security definer
set search_path = ''
as $$
  update public.push_messages set status = 'sent' where id = any (coalesce(p_sent, '{}')) and status = 'sending';
  delete from public.portal_devices where endpoint = any (coalesce(p_gone, '{}'));
$$;
revoke all on function public.svc_finish_push(uuid[], text[]) from public, anon, authenticated;
grant execute on function public.svc_finish_push(uuid[], text[]) to service_role;

/** Cron asks push-send to run; silent until it is configured and something waits. */
create or replace function app.kick_push_send()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  if not exists (select 1 from public.push_messages where status in ('pending', 'sending')) then
    return;
  end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'push_send_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'comms_cron_secret';
  if v_url is null or v_secret is null then
    return;
  end if;
  perform net.http_post(url := v_url, body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    timeout_milliseconds := 55000);
end;
$$;
revoke all on function app.kick_push_send() from public, anon, authenticated;
select cron.schedule('portal-push-send', '* * * * *', 'select app.kick_push_send()');
