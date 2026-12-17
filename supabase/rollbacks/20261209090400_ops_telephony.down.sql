-- Rollback for 20261209090400_ops_telephony.sql (Phase 7 F5: calls).
-- Call history stays in `interactions` (party, duration, outcome, note); the
-- call_sessions rows and agents' calling numbers are deleted. Undeploy the
-- Edge Functions telephony-call and telephony-webhook too, and empty and
-- remove the bucket `call-recordings` from the Storage screen (SQL may not
-- delete stored files).

drop function if exists public.svc_call_incoming(text, text, text, text, text, text);
drop function if exists public.svc_call_event(text, uuid, text, text, timestamptz, text, text);
drop function if exists public.svc_call_to_place(uuid, text);
drop function if exists public.ops_agent_phones(uuid);
drop function if exists public.ops_set_agent_phone(uuid, text);
drop function if exists public.ops_call_recording_access(uuid);
drop function if exists public.ops_calls(uuid, text, integer);
drop function if exists public.ops_set_call_disposition(uuid, text, text, uuid, timestamptz);
drop function if exists public.ops_my_call(uuid);
drop function if exists public.ops_can_end_call(uuid);
drop function if exists public.ops_start_call(text, uuid, uuid);
drop function if exists app.call_names(public.call_sessions);
drop function if exists app.match_caller(text, uuid);
drop function if exists app.expire_calls(uuid);

drop table if exists public.call_sessions;
drop table if exists private.staff_phones;

select set_config('app.reason', 'Rollback of ops_telephony', true);
delete from public.settings where key = 'call_dispositions';
delete from public.role_permissions where permission_key = 'interactions.listen';
do $$
begin
  execute replace(replace(pg_get_functiondef('app.system_role_matrix()'::regprocedure),
    '''interactions.create'', ''interactions.listen''', '''interactions.create'''),
    '''%.view'', ''interactions.listen''', '''%.view''');
end;
$$;
delete from public.permissions where key = 'interactions.listen';
alter table public.permissions drop constraint permissions_action_check;
alter table public.permissions add constraint permissions_action_check
  check (action in ('view', 'create', 'edit', 'approve', 'export', 'see_phone', 'manage'));
