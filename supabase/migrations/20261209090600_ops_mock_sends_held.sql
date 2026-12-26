-- Phase 7: a real account's message is never marked sent by the mock.
--
-- Until a WhatsApp or SMS provider is connected, comms-send uses a mock that
-- sends nothing and answers "sent". That suits the sandbox. For a real
-- account the message is held instead, so an agent knows the customer was not
-- told and can phone them. Once a provider is connected, Send again works.
-- Rollback: supabase/rollbacks/20261209090600_ops_mock_sends_held.down.sql
do $do$
declare
  d text := pg_get_functiondef('public.svc_record_send_result(uuid, text, text, text, text)'::regprocedure);
  anchor constant text := '  perform set_config(''app.reason'', ''Send result: '' || p_status, true);';
  n text;
begin
  n := replace(d, anchor, '  if p_status = ''sent'' and p_provider = ''mock''
     and not (select a.is_sandbox from public.client_accounts a where a.id = v_i.client_account_id) then
    p_status := ''held'';
    p_error := ''Not sent: no '' || case v_i.channel when ''sms'' then ''SMS'' else ''WhatsApp'' end
      || '' provider is connected yet. Tell them by phone.'';
  end if;
' || anchor);
  if n = d then
    raise exception 'svc_record_send_result has changed: add the mock check by hand';
  end if;
  execute n;
end;
$do$;
