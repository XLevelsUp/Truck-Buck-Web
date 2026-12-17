-- Phase 8 F4: ratings.
--
--   1. A solved ticket asks its customer for 1 to 5 on WhatsApp, if they know
--      about the ticket. A verified POD asks the shipper once about the trip.
--   2. A reply that is only a number from 1 to 5 counts when it quotes our
--      question, or when one question is open and nobody has written since.
--      Anything else goes to the inbox as before.
--   3. People who say it on a call are typed in by an agent.
--   4. 1 and 2 alert the team leads. Trip scores feed the transporter's rating
--      once there are three; dispatch matching already uses it.
--
-- The ticket's score is on the ticket; trip scores are in public.ratings.
-- Rollback: supabase/rollbacks/20261217090300_ops_ratings.down.sql

select set_config('app.reason', 'Phase 8 ratings (migration)', true);

alter table public.tickets
  add column score          smallint check (score between 1 and 5),
  add column score_source   text check (score_source in ('whatsapp', 'call')),
  add column score_comment  text,
  add column scored_at      timestamptz;
grant select (score, score_source, score_comment, scored_at) on public.tickets to authenticated;
alter table public.ratings add column source text not null default 'whatsapp' check (source in ('whatsapp', 'call'));
grant select (source) on public.ratings to authenticated;
create index ratings_ratee_idx on public.ratings (ratee_type, ratee_id);
do $$
declare
  v_cols text;
begin
  select string_agg(quote_ident(attname), ', ') into v_cols from pg_attribute
  where attrelid = 'public.ratings'::regclass and attnum > 0 and not attisdropped;
  execute format('revoke insert (%1$s), update (%1$s) on public.ratings from authenticated', v_cols);
end;
$$;

-- ---------------------------------------------------------------------------
-- 1. Saving a score.
-- ---------------------------------------------------------------------------
create or replace function app.save_ticket_score(p_ticket uuid, p_score integer, p_source text, p_comment text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets;
begin
  perform set_config('app.reason', 'Customer score', true);
  update public.tickets set score = p_score, score_source = p_source, score_comment = p_comment, scored_at = now()
  where id = p_ticket returning * into v;
  perform app.ticket_event(v, 'note', p_comment, jsonb_build_object('step', 'score', 'score', p_score, 'source', p_source));
  if p_score <= 2 then
    perform app.notify_role(v.client_account_id, 'tickets.approve', 'system', 'Low score: ' || p_score || ' of 5 on ' || v.ref,
      coalesce(p_comment, v.subject), '/tickets/' || v.id);
  end if;
end;
$$;

create or replace function app.save_trip_score(p_booking uuid, p_score integer, p_source text, p_comment text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_b public.bookings;
  v_avg numeric;
  v_n integer;
begin
  select * into v_b from public.bookings where id = p_booking;
  perform set_config('app.reason', 'Shipper''s trip score', true);
  insert into public.ratings (client_account_id, booking_id, rater_type, ratee_type, ratee_id, score, comment, source)
  values (v_b.client_account_id, p_booking, 'shipper', 'transporter', v_b.transporter_id, p_score, p_comment, p_source)
  on conflict (booking_id, rater_type, ratee_type) do update
  set score = excluded.score, comment = excluded.comment, source = excluded.source, ratee_id = excluded.ratee_id;
  select avg(r.score), count(*) into v_avg, v_n from public.ratings r
  where r.ratee_type = 'transporter' and r.ratee_id = v_b.transporter_id and r.rater_type = 'shipper';
  if v_n >= 3 then
    update public.transporters set rating = round(v_avg, 2) where id = v_b.transporter_id and rating is distinct from round(v_avg, 2);
  end if;
  if p_score <= 2 then
    perform app.notify_role(v_b.client_account_id, 'tickets.approve', 'system', 'Low score: ' || p_score || ' of 5 for trip ' || v_b.ref,
      p_comment, '/bookings/' || p_booking);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Asking.
-- ---------------------------------------------------------------------------
/** Only people who know about the ticket are told it is solved. Drivers answer 1 to 5 for trip steps, so they are not asked. */
create or replace function app.ask_ticket_score(p_ticket uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.tickets;
begin
  select * into v from public.tickets where id = p_ticket;
  if v.side in ('shipper', 'transporter') and (v.source in ('call', 'whatsapp')
      or exists (select 1 from public.interactions i where i.ticket_id = v.id and i.direction = 'outbound')
      or exists (select 1 from public.ticket_events e where e.ticket_id = v.id and not e.is_internal)) then
    perform app.queue_ticket_message(v, 'ticket_resolved', app.my_staff_id(v.client_account_id));
  end if;
end;
$$;

create or replace function app.ask_trip_score(p_booking uuid, p_staff uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.bookings b where b.id = p_booking and b.transporter_id is not null)
     and not exists (select 1 from public.interactions i where i.booking_id = p_booking and i.template_key = 'trip_rating_request')
     and not exists (select 1 from public.ratings r where r.booking_id = p_booking and r.ratee_type = 'transporter') then
    perform app.queue_shipper_message(p_booking, 'trip_rating_request', 'Trip score request', p_staff);
  end if;
end;
$$;

select app.patch_function('public.ops_move_ticket(uuid, text, text, text)', 'jsonb_build_object(''code'', p_code) else ''{}'' end);',
  E'jsonb_build_object(''code'', p_code) else ''{}'' end);\n  if p_to = ''resolved'' then perform app.ask_ticket_score(p_id); end if;');
select app.patch_function('public.ops_verify_pod(uuid, boolean, text)',
  'v_b.ref || '': delivered, received by '' || coalesce(v_p.received_by, ''?''), v_me);',
  E'v_b.ref || '': delivered, received by '' || coalesce(v_p.received_by, ''?''), v_me);\n    perform app.ask_trip_score(v_p.booking_id, v_me);');

-- ---------------------------------------------------------------------------
-- 3. Reading the reply.
-- ---------------------------------------------------------------------------
/** Saves a 1 to 5 reply against its question. Returns the question, or null when this is not an answer to one. */
create or replace function app.take_score_reply(p_account uuid, p_party_type text, p_party uuid, p_text text, p_context_id text, p_at timestamptz)
returns public.interactions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_score integer := substring(coalesce(p_text, '') from '^\s*([1-5])\s*(?:/\s*5)?\s*[.!]?\s*$')::integer;
  v_open public.interactions[];
  v public.interactions;
begin
  if v_score is null or p_party is null or p_party_type not in ('shipper', 'transporter') then return null; end if;
  -- Our latest question about each ticket and trip, if it has no answer since.
  select array_agg(q.i) into v_open from (
    select distinct on (i.template_key, coalesce(i.ticket_id, i.booking_id)) i
    from public.interactions i
    where i.client_account_id = p_account and i.party_type = p_party_type and i.party_id = p_party and i.direction = 'outbound'
      and i.template_key in ('ticket_resolved', 'trip_rating_request') and i.delivery_status in ('sent', 'delivered', 'read')
      and i.occurred_at > p_at - interval '7 days' and i.occurred_at <= p_at
      and case i.template_key
        when 'ticket_resolved' then exists (select 1 from public.tickets t where t.id = i.ticket_id and t.status in ('resolved', 'closed')
          and (t.scored_at is null or t.scored_at < i.occurred_at))
        else not exists (select 1 from public.ratings r where r.booking_id = i.booking_id and r.rater_type = 'shipper' and r.ratee_type = 'transporter') end
    order by i.template_key, coalesce(i.ticket_id, i.booking_id), i.occurred_at desc) q;
  if p_context_id is not null then
    select x.* into v from unnest(v_open) x where x.provider_ref = p_context_id;
  elsif cardinality(v_open) = 1 then
    v := v_open[1];
    -- Someone asked them something else since: the number may be that answer.
    if exists (select 1 from public.interactions i where i.client_account_id = p_account and i.party_type = p_party_type and i.party_id = p_party
        and i.direction = 'outbound' and i.staff_id is not null and i.message_body is not null and i.template_key is null
        and i.occurred_at between v.occurred_at and p_at) then
      return null;
    end if;
  end if;
  if v.id is null then return null; end if;
  if v.template_key = 'ticket_resolved' then
    perform app.save_ticket_score(v.ticket_id, v_score, 'whatsapp', null);
  else
    perform app.save_trip_score(v.booking_id, v_score, 'whatsapp', null);
  end if;
  return v;
end;
$$;

select app.patch_function('public.svc_ingest_whatsapp(text, text, text, text, text, jsonb, text, timestamptz)',
  '  perform set_config(''app.reason'', ''WhatsApp message received'', true);',
  $x$  -- Routing c: a score from 1 to 5 for a question we asked.
  if v_routed = 'inbox' and p_media is null then
    v_ctx := app.take_score_reply(v_account, v_party_type, v_party_id, p_text, p_context_id, p_at);
    if v_ctx.id is not null then
      v_routed := 'score';
      v_booking := coalesce(v_ctx.booking_id, v_booking);
    end if;
  end if;

  perform set_config('app.reason', 'WhatsApp message received', true);$x$);

-- ---------------------------------------------------------------------------
-- 4. Typed in by an agent.
-- ---------------------------------------------------------------------------
/** What the customer said on a call. Replacing a score they gave needs a team lead and a reason. */
create or replace function public.ops_record_score(p_ticket uuid, p_booking uuid, p_score integer, p_comment text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_account uuid;
  v_old integer;
  v_ok boolean;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
begin
  if (p_ticket is null) = (p_booking is null) then
    raise exception 'Give a ticket or a booking' using errcode = '22023';
  end if;
  if p_ticket is not null then
    select client_account_id, score, status in ('resolved', 'closed') and side <> 'internal' into v_account, v_old, v_ok
    from public.tickets where id = p_ticket for update;
  else
    select b.client_account_id, (select r.score from public.ratings r where r.booking_id = b.id and r.rater_type = 'shipper' and r.ratee_type = 'transporter'),
      b.transporter_id is not null and b.status in ('unloaded', 'pod_collected', 'pod_verified', 'invoiced', 'paid', 'settled', 'closed')
    into v_account, v_old, v_ok from public.bookings b where b.id = p_booking for update;
  end if;
  if v_account is null or not app.has_permission(v_account, 'tickets.edit') then
    raise exception 'Not found, or your role cannot record a score' using errcode = '42501';
  end if;
  if not v_ok then
    raise exception '%', case when p_ticket is not null then 'Solve the ticket first' else 'The trip is not delivered yet' end
      using errcode = '23514', hint = 'invalid_state';
  end if;
  if p_score is null or p_score not between 1 and 5 then
    raise exception 'A score is 1 to 5' using errcode = '23514';
  end if;
  if v_old is not null then
    if not app.has_permission(v_account, 'tickets.approve') then
      raise exception 'There is a score already. Only a team lead can change it' using errcode = '23514', hint = 'invalid_state';
    end if;
    if coalesce(char_length(v_comment), 0) < 5 then
      raise exception 'Say why the score changes' using errcode = 'P0001', hint = 'reason_required';
    end if;
  end if;
  if p_ticket is not null then
    perform app.save_ticket_score(p_ticket, p_score, 'call', v_comment);
  else
    perform app.save_trip_score(p_booking, p_score, 'call', v_comment);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. The last 30 days, on the ticket desk.
-- ---------------------------------------------------------------------------
select app.patch_function('public.ops_tickets(uuid, text, text)', '''rows'', coalesce((select jsonb_agg(to_jsonb(r) - ''sort''',
  $x$'summary', (select jsonb_build_object('solved', count(*), 'on_time', count(*) filter (where t.resolved_at <= t.due_at),
          'ticket_score', round(avg(t.score), 1), 'ticket_scores', count(t.score),
          'trip_score', (select round(avg(r.score), 1) from public.ratings r where r.client_account_id = p_account and r.ratee_type = 'transporter'
            and r.updated_at > now() - interval '30 days'))
        from t where not t.is_open and t.resolved_at > now() - interval '30 days'),
      'rows', coalesce((select jsonb_agg(to_jsonb(r) - 'sort'$x$);

-- ---------------------------------------------------------------------------
-- 6. The messages (drafts, approved by the client before Meta).
-- ---------------------------------------------------------------------------
insert into public.message_templates (client_account_id, key, channel, language, body, variables, status)
select a.id, t.key, 'whatsapp', t.lang, t.body, t.vars, 'draft'
from public.client_accounts a
cross join (values
  ('ticket_resolved', 'en', 'Hello {{name}}, ticket {{ticket}} is solved: {{subject}}. How did we do? Reply with a number from 1 (bad) to 5 (very good). If it is not solved, tell us here.', array['name', 'ticket', 'subject']),
  ('ticket_resolved', 'hi', 'नमस्ते {{name}}, टिकट {{ticket}} हल हो गया है: {{subject}}। हमारी सेवा कैसी रही? 1 (खराब) से 5 (बहुत अच्छी) तक एक अंक भेजें। अगर हल नहीं हुआ है, तो यहां बताएं।', array['name', 'ticket', 'subject']),
  ('ticket_resolved', 'ta', 'வணக்கம் {{name}}, டிக்கெட் {{ticket}} தீர்க்கப்பட்டது: {{subject}}. எங்கள் சேவை எப்படி இருந்தது? 1 (மோசம்) முதல் 5 (மிக நன்று) வரை ஒரு எண்ணை அனுப்பவும். தீரவில்லை என்றால் இங்கே சொல்லுங்கள்.', array['name', 'ticket', 'subject']),
  ('trip_rating_request', 'en', 'Hello {{name}}, how was the trip for {{ref}}? Reply with a number from 1 (bad) to 5 (very good).', array['name', 'ref']),
  ('trip_rating_request', 'hi', 'नमस्ते {{name}}, {{ref}} की यात्रा कैसी रही? 1 (खराब) से 5 (बहुत अच्छी) तक एक अंक भेजें।', array['name', 'ref']),
  ('trip_rating_request', 'ta', 'வணக்கம் {{name}}, {{ref}} பயணம் எப்படி இருந்தது? 1 (மோசம்) முதல் 5 (மிக நன்று) வரை ஒரு எண்ணை அனுப்பவும்.', array['name', 'ref'])
) t (key, lang, body, vars)
on conflict (client_account_id, key, channel, language) do nothing;
insert into public.notification_rules (client_account_id, template_key, party_type, channels, urgent)
select a.id, k.key, 'shipper', 'whatsapp', false from public.client_accounts a cross join (values ('ticket_resolved'), ('trip_rating_request')) k (key)
on conflict (client_account_id, template_key) do nothing;
select app.patch_function('app.message_variables(public.interactions)', '    when ''ticket_ack'' then', $x$    when 'trip_rating_request' then
      return jsonb_build_object('name', coalesce((select s.name from public.shippers s where s.id = p_row.party_id), 'there'), 'ref', v_b.ref);
    when 'ticket_ack', 'ticket_resolved' then$x$);
select app.patch_function('app.template_known_variables(text)', '    when ''ticket_ack'' then',
  E'    when ''ticket_resolved'' then array[''name'', ''ticket'', ''subject'']\n    when ''trip_rating_request'' then array[''name'', ''ref'']\n    when ''ticket_ack'' then');

revoke all on function app.save_ticket_score(uuid, integer, text, text), app.save_trip_score(uuid, integer, text, text),
  app.ask_ticket_score(uuid), app.ask_trip_score(uuid, uuid),
  app.take_score_reply(uuid, text, uuid, text, text, timestamptz) from public, anon, authenticated;
revoke all on function public.ops_record_score(uuid, uuid, integer, text) from public, anon;
grant execute on function public.ops_record_score(uuid, uuid, integer, text) to authenticated;
