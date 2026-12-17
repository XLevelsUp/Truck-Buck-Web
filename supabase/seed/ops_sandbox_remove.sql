-- Removes the Ops Console sandbox (supabase/seed/ops_sandbox.sql): its leads,
-- staff, teams, auth users and the account itself. Audit rows stay (the log is
-- append-only); they reference only sandbox ids and redacted values.
do $$
declare
  v_account uuid := (select id from public.client_accounts where slug = 'truckbuck-sandbox');
begin
  if v_account is null then
    return;
  end if;
  perform set_config('app.reason', 'Remove sandbox seed', true);
  delete from public.leads where client_account_id = v_account and is_test;
  delete from auth.users where id in (select user_id from public.staff where client_account_id = v_account);
  delete from public.staff where client_account_id = v_account;
  delete from public.teams where client_account_id = v_account;
  delete from public.client_accounts where id = v_account;
end $$;
