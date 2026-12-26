-- Undoes 20261229090000_least_privilege_internal: the default rights come back.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p where p.pronamespace = 'app'::regnamespace
    and p.proname = any (array['next_ref', 'notify_assignment', 'accept_offer', 'create_offers',
      'queue_transporter_message', 'queue_shipper_message', 'queue_assignment_messages', 'release_truck_on_cancel',
      'search_index_upsert', 'install_account_defaults', 'install_document_defaults', 'install_system_roles',
      'documents_verification_task', 'enquiry_from_lead', 'trip_milestones'])
  loop
    execute format('grant execute on function %s to public', f.sig);
  end loop;
  if to_regprocedure('public.rls_auto_enable()') is not null then
    grant execute on function public.rls_auto_enable() to public;
  end if;
end $$;
