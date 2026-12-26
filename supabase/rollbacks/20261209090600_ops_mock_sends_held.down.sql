-- Rollback for 20261209090600_ops_mock_sends_held.sql: the mock marks every
-- account's messages sent again.
do $do$
declare
  d text := pg_get_functiondef('public.svc_record_send_result(uuid, text, text, text, text)'::regprocedure);
begin
  execute replace(d, '  if p_status = ''sent'' and p_provider = ''mock''
     and not (select a.is_sandbox from public.client_accounts a where a.id = v_i.client_account_id) then
    p_status := ''held'';
    p_error := ''Not sent: no '' || case v_i.channel when ''sms'' then ''SMS'' else ''WhatsApp'' end
      || '' provider is connected yet. Tell them by phone.'';
  end if;
', '');
end;
$do$;
