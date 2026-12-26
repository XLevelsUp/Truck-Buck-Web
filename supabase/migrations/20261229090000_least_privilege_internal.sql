-- FR8 parity phase 7 security review: least privilege for internal functions.
--
-- These write without a permission check of their own, because the public
-- function that calls them has checked already. The app schema is not reachable
-- through the API, so nobody could call them directly; signed-in users still
-- held the default right to, and now do not. Every caller is a security definer
-- function or a trigger, so nothing else changes.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'app'::regnamespace
    and p.proname = any (array['next_ref', 'notify_assignment', 'accept_offer', 'create_offers',
      'queue_transporter_message', 'queue_shipper_message', 'queue_assignment_messages', 'release_truck_on_cancel',
      'search_index_upsert', 'install_account_defaults', 'install_document_defaults', 'install_system_roles',
      'documents_verification_task', 'enquiry_from_lead', 'trip_milestones'])
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
  -- Supabase's own helper (turns RLS on for new tables); an event trigger needs no caller rights.
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end $$;
