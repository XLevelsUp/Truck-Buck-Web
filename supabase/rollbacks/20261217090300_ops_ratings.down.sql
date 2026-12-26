-- Rollback for 20261217090300_ops_ratings.sql (Phase 8 F4).
-- Scores are lost. Transporter ratings worked out from them stay as they are.

select set_config('app.reason', 'Rollback of ops_ratings', true);
select app.patch_function('app.template_known_variables(text)',
  E'    when ''ticket_resolved'' then array[''name'', ''ticket'', ''subject'']\n    when ''trip_rating_request'' then array[''name'', ''ref'']\n    when ''ticket_ack'' then',
  '    when ''ticket_ack'' then');
select app.patch_function('app.message_variables(public.interactions)',
  $x$    when 'trip_rating_request' then
      return jsonb_build_object('name', coalesce((select s.name from public.shippers s where s.id = p_row.party_id), 'there'), 'ref', v_b.ref);
    when 'ticket_ack', 'ticket_resolved' then$x$,
  '    when ''ticket_ack'' then');
select app.patch_function('public.ops_tickets(uuid, text, text)',
  $x$'summary', (select jsonb_build_object('solved', count(*), 'on_time', count(*) filter (where t.resolved_at <= t.due_at),
          'ticket_score', round(avg(t.score), 1), 'ticket_scores', count(t.score),
          'trip_score', (select round(avg(r.score), 1) from public.ratings r where r.client_account_id = p_account and r.ratee_type = 'transporter'
            and r.updated_at > now() - interval '30 days'))
        from t where not t.is_open and t.resolved_at > now() - interval '30 days'),
      'rows', coalesce((select jsonb_agg(to_jsonb(r) - 'sort'$x$,
  '''rows'', coalesce((select jsonb_agg(to_jsonb(r) - ''sort''');
select app.patch_function('public.svc_ingest_whatsapp(text, text, text, text, text, jsonb, text, timestamptz)',
  $x$  -- Routing c: a score from 1 to 5 for a question we asked.
  if v_routed = 'inbox' and p_media is null then
    v_ctx := app.take_score_reply(v_account, v_party_type, v_party_id, p_text, p_context_id, p_at);
    if v_ctx.id is not null then
      v_routed := 'score';
      v_booking := coalesce(v_ctx.booking_id, v_booking);
    end if;
  end if;

  perform set_config('app.reason', 'WhatsApp message received', true);$x$,
  '  perform set_config(''app.reason'', ''WhatsApp message received'', true);');
select app.patch_function('public.ops_verify_pod(uuid, boolean, text)',
  E'v_b.ref || '': delivered, received by '' || coalesce(v_p.received_by, ''?''), v_me);\n    perform app.ask_trip_score(v_p.booking_id, v_me);',
  'v_b.ref || '': delivered, received by '' || coalesce(v_p.received_by, ''?''), v_me);');
select app.patch_function('public.ops_move_ticket(uuid, text, text, text)',
  E'jsonb_build_object(''code'', p_code) else ''{}'' end);\n  if p_to = ''resolved'' then perform app.ask_ticket_score(p_id); end if;',
  'jsonb_build_object(''code'', p_code) else ''{}'' end);');

drop function if exists public.ops_record_score(uuid, uuid, integer, text);
drop function if exists app.take_score_reply(uuid, text, uuid, text, text, timestamptz);
drop function if exists app.ask_trip_score(uuid, uuid);
drop function if exists app.ask_ticket_score(uuid);
drop function if exists app.save_trip_score(uuid, integer, text, text);
drop function if exists app.save_ticket_score(uuid, integer, text, text);
drop index if exists public.ratings_ratee_idx;
delete from public.ratings;
alter table public.ratings drop column source;
alter table public.tickets drop column score, drop column score_source, drop column score_comment, drop column scored_at;
-- Messages already queued keep their own text; only the drafts and rules go.
delete from public.notification_rules where template_key in ('ticket_resolved', 'trip_rating_request');
delete from public.message_templates where key in ('ticket_resolved', 'trip_rating_request') and status = 'draft';
do $$
declare
  v_cols text;
begin
  select string_agg(quote_ident(attname), ', ') into v_cols from pg_attribute
  where attrelid = 'public.ratings'::regclass and attnum > 0 and not attisdropped
    and attname not in ('id', 'created_at', 'created_by', 'updated_at', 'updated_by');
  execute format('grant insert (%1$s), update (%1$s) on public.ratings to authenticated', v_cols);
end;
$$;
revoke update (client_account_id) on public.ratings from authenticated;
