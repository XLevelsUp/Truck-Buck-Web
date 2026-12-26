-- Phase 3 directory and KYC tests: documents (upload, private files, access
-- log, maker-checker review, re-upload outbox), transporter status rules,
-- offer and truck guards, the expiry engine, quick create, bank details with
-- finance approval, KYC results, duplicates and merge. One transaction, rolled back.

begin;

-- The expiry engine counts days in India, so current_date below must be the
-- date there too. In UTC the two differ from midnight to 5:30 am IST.
set local time zone 'Asia/Kolkata';

insert into public.client_accounts (id, slug, name, is_sandbox) values
  ('0000003a-0000-4000-a000-000000000001', 'dir-a', 'Directory A', true);

create temporary table dir_users (user_id uuid, staff_id uuid, role_key text) on commit drop;
insert into dir_users values
  ('0000003b-0000-4000-a000-000000000001', '0000003c-0000-4000-a000-000000000001', 'super_admin'),
  ('0000003b-0000-4000-a000-000000000002', '0000003c-0000-4000-a000-000000000002', 'ops_manager'),
  ('0000003b-0000-4000-a000-000000000003', '0000003c-0000-4000-a000-000000000003', 'verification_agent'),
  ('0000003b-0000-4000-a000-000000000004', '0000003c-0000-4000-a000-000000000004', 'verification_agent'),
  ('0000003b-0000-4000-a000-000000000005', '0000003c-0000-4000-a000-000000000005', 'finance'),
  ('0000003b-0000-4000-a000-000000000006', '0000003c-0000-4000-a000-000000000006', 'shipper_agent'),
  ('0000003b-0000-4000-a000-000000000007', '0000003c-0000-4000-a000-000000000007', 'dispatch_agent');
grant select on dir_users to authenticated;

insert into auth.users (id, email, email_confirmed_at, aud, role, instance_id)
select user_id, 'dir-' || right(staff_id::text, 1) || '@dir.test', now(), 'authenticated', 'authenticated',
  '00000000-0000-0000-0000-000000000000'
from dir_users;
insert into public.staff (id, client_account_id, user_id, email, full_name, role_id)
select u.staff_id, '0000003a-0000-4000-a000-000000000001', u.user_id, 'dir-' || right(u.staff_id::text, 1) || '@dir.test',
  u.role_key, (select id from public.roles r where r.client_account_id = '0000003a-0000-4000-a000-000000000001' and r.key = u.role_key)
from dir_users u;

create function pg_temp.dir_as(p_staff text)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', (select user_id from dir_users where staff_id = ('0000003c-0000-4000-a000-00000000000' || p_staff)::uuid),
    'role', 'authenticated',
    'iat', extract(epoch from now())::bigint)::text, true);
  execute 'set local role authenticated';
end $$;

-- Fixtures: a lead transporter with one truck (valid docs) and one expired truck.
insert into public.transporters (id, client_account_id, name, pan) values
  ('0000003e-0000-4000-a000-000000000001', '0000003a-0000-4000-a000-000000000001', 'Dir Roadlines', 'ABCPE1234F');
insert into public.transporter_contacts (client_account_id, transporter_id, name, phone_e164, is_primary, preferred_language) values
  ('0000003a-0000-4000-a000-000000000001', '0000003e-0000-4000-a000-000000000001', 'Owner', '+919000090001', true, 'ta');
insert into public.trucks (id, client_account_id, transporter_id, vehicle_number, truck_type_slug,
  rc_expiry, insurance_expiry, permit_expiry, fitness_expiry) values
  ('0000003f-0000-4000-a000-000000000001', '0000003a-0000-4000-a000-000000000001', '0000003e-0000-4000-a000-000000000001',
   'TN01DR1111', 'lcv-14ft', current_date + 400, current_date + 400, current_date + 400, current_date + 400),
  ('0000003f-0000-4000-a000-000000000002', '0000003a-0000-4000-a000-000000000001', '0000003e-0000-4000-a000-000000000001',
   'TN01DR2222', 'lcv-14ft', current_date + 400, current_date - 1, current_date + 400, current_date + 400);
insert into public.shippers (id, client_account_id, name) values
  ('0000003d-0000-4000-a000-000000000001', '0000003a-0000-4000-a000-000000000001', 'Kaveri Agro Traders'),
  ('0000003d-0000-4000-a000-000000000002', '0000003a-0000-4000-a000-000000000001', 'Kaveri Agro Trader');
insert into public.shipper_contacts (client_account_id, shipper_id, name, phone_e164) values
  ('0000003a-0000-4000-a000-000000000001', '0000003d-0000-4000-a000-000000000002', 'Dup Contact', '+919000090002');
insert into public.tickets (id, client_account_id, subject, category, side, party_id) values
  ('00000040-0000-4000-a000-000000000001', '0000003a-0000-4000-a000-000000000001', 'Dup ticket', 'other', 'shipper',
   '0000003d-0000-4000-a000-000000000002');

-- ---------------------------------------------------------------------------
-- 1. Truck block reason, offer and truck guards.
-- ---------------------------------------------------------------------------
do $$
declare v_booking uuid;
begin
  assert (select blocked_reason from public.trucks where id = '0000003f-0000-4000-a000-000000000002') = 'insurance missing or expired',
    'expired insurance shows as the block reason';
  assert (select blocked_reason from public.trucks where id = '0000003f-0000-4000-a000-000000000001') is null,
    'valid truck has no block reason';

  perform set_config('app.booking_transition', 'on', true);
  insert into public.bookings (client_account_id, shipper_id, truck_type_slug, pickup_window_start, shipper_fare_paise)
  values ('0000003a-0000-4000-a000-000000000001', '0000003d-0000-4000-a000-000000000001', 'lcv-14ft', now() + interval '1 day', 1500000)
  returning id into v_booking;
  perform set_config('app.booking_transition', 'off', true);

  begin
    insert into public.booking_offers (client_account_id, booking_id, transporter_id, offered_rate_paise)
    values ('0000003a-0000-4000-a000-000000000001', v_booking, '0000003e-0000-4000-a000-000000000001', 1200000);
    raise exception using errcode = 'TB001', message = 'offer to a lead transporter must be refused';
  exception when raise_exception then
    assert sqlerrm like 'Loads can only be offered to active%', sqlerrm;
  end;

  perform set_config('app.booking_transition', 'on', true);
  begin
    update public.bookings set truck_id = '0000003f-0000-4000-a000-000000000001' where id = v_booking;
    raise exception using errcode = 'TB001', message = 'truck of an inactive transporter must be refused';
  exception when raise_exception then
    assert sqlerrm like 'This truck cannot be dispatched%', sqlerrm;
  end;
  perform set_config('app.booking_transition', 'off', true);
end $$;

-- ---------------------------------------------------------------------------
-- 2. Documents: upload, private files, review, re-upload outbox.
-- ---------------------------------------------------------------------------
do $$
declare v_doc uuid; v_doc2 uuid; v_n integer; v_path text;
begin
  perform pg_temp.dir_as('3'); -- verification agent
  insert into public.documents (client_account_id, owner_type, owner_id, doc_type, storage_path, file_name, mime_type, size_bytes)
  values ('0000003a-0000-4000-a000-000000000001', 'transporter', '0000003e-0000-4000-a000-000000000001', 'pan',
    '0000003a-0000-4000-a000-000000000001/transporter/0000003e-0000-4000-a000-000000000001/pan.pdf', 'pan.pdf', 'application/pdf', 1000)
  returning id into v_doc;
  begin
    insert into public.documents (client_account_id, owner_type, owner_id, doc_type, storage_path)
    values ('0000003a-0000-4000-a000-000000000001', 'truck', '0000003f-0000-4000-a000-000000000001', 'pan',
      '0000003a-0000-4000-a000-000000000001/truck/x/pan.pdf');
    raise exception using errcode = 'TB001', message = 'a PAN is not a truck document';
  exception when invalid_parameter_value then null;
  end;
  begin
    insert into public.documents (client_account_id, owner_type, owner_id, doc_type, storage_path)
    values ('0000003a-0000-4000-a000-000000000001', 'truck', '0000003f-0000-4000-a000-000000000001', 'insurance',
      'someone-else/truck/x/ins.pdf');
    raise exception using errcode = 'TB001', message = 'file path outside the account must be refused';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.documents set status = 'approved' where id = v_doc;
    raise exception using errcode = 'TB001', message = 'status must not be writable directly';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.ops_review_document(v_doc, 'approved');
    raise exception using errcode = 'TB001', message = 'uploader must not approve their own document';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  assert (select status from public.documents where id = v_doc) = 'pending', 'new documents are pending';
  assert (select review_due_at from public.documents where id = v_doc) between now() + interval '23 hours' and now() + interval '25 hours',
    'review due in the SLA (24 h)';
  assert exists (select 1 from public.tasks where related_id = v_doc and kind = 'verification' and status = 'open'),
    'a verification task is created';

  -- Files: nobody reads storage objects directly.
  insert into storage.objects (bucket_id, name) values
    ('kyc-documents', '0000003a-0000-4000-a000-000000000001/transporter/0000003e-0000-4000-a000-000000000001/pan.pdf');
  perform pg_temp.dir_as('1'); -- even a super admin
  select count(*) into v_n from storage.objects where bucket_id = 'kyc-documents';
  assert v_n = 0, 'no direct reads of the kyc-documents bucket';
  execute 'reset role';

  -- Opening a file: shipper desk refused; dispatch (transporters.view) allowed and logged.
  perform pg_temp.dir_as('6');
  begin
    perform public.ops_document_access(v_doc);
    raise exception using errcode = 'TB001', message = 'shipper desk must not open transporter documents';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  perform pg_temp.dir_as('7');
  select storage_path into v_path from public.ops_document_access(v_doc);
  assert v_path like '0000003a-0000-4000-a000-000000000001/transporter/%', 'dispatch gets the path to sign';
  execute 'reset role';
  assert exists (select 1 from audit.log where table_name = 'documents' and row_id = v_doc::text and action = 'REVEAL'
                 and actor_staff_id = '0000003c-0000-4000-a000-000000000007'), 'file access is audited';

  -- A second agent reviews.
  perform pg_temp.dir_as('4');
  begin
    perform public.ops_review_document(v_doc, 'rejected', 'no');
    raise exception using errcode = 'TB001', message = 'rejection needs a reason';
  exception when raise_exception then null;
  end;
  perform public.ops_review_document(v_doc, 'approved', null, '{"PAN format valid": true}'::jsonb);
  execute 'reset role';
  assert (select status from public.documents where id = v_doc) = 'approved', 'approved by a second agent';
  assert exists (select 1 from public.verifications where document_id = v_doc and decision = 'approved'
                 and decided_by = '0000003c-0000-4000-a000-000000000004'), 'verification row records the reviewer';
  assert not exists (select 1 from public.tasks where related_id = v_doc and status = 'open'), 'task closed';
  perform set_config('request.jwt.claims', '{}', true); -- fixtures below have no uploader

  -- Insurance for the expired truck: approval needs an expiry and copies it onto the truck.
  insert into public.documents (client_account_id, owner_type, owner_id, doc_type, storage_path)
  values ('0000003a-0000-4000-a000-000000000001', 'truck', '0000003f-0000-4000-a000-000000000002', 'insurance',
    '0000003a-0000-4000-a000-000000000001/truck/0000003f-0000-4000-a000-000000000002/ins.jpg')
  returning id into v_doc2;
  perform pg_temp.dir_as('4');
  begin
    perform public.ops_review_document(v_doc2, 'approved');
    raise exception using errcode = 'TB001', message = 'insurance needs an expiry date';
  exception when raise_exception then
    assert sqlerrm like '%needs an expiry date', sqlerrm;
  end;
  perform public.ops_review_document(v_doc2, 'approved', null, '{}'::jsonb, current_date + 5, 'POL-123');
  execute 'reset role';
  assert (select insurance_expiry from public.trucks where id = '0000003f-0000-4000-a000-000000000002') = current_date + 5,
    'approval copies the expiry to the truck';
  assert (select blocked_reason from public.trucks where id = '0000003f-0000-4000-a000-000000000002') is null,
    'truck unblocked once insurance is valid';

  perform set_config('request.jwt.claims', '{}', true);
  -- Re-upload request queues a WhatsApp message in the contact's language.
  insert into public.documents (client_account_id, owner_type, owner_id, doc_type, storage_path)
  values ('0000003a-0000-4000-a000-000000000001', 'truck', '0000003f-0000-4000-a000-000000000001', 'puc',
    '0000003a-0000-4000-a000-000000000001/truck/0000003f-0000-4000-a000-000000000001/puc.jpg')
  returning id into v_doc2;
  perform pg_temp.dir_as('4');
  perform public.ops_review_document(v_doc2, 'reupload_requested', 'Photo is blurred');
  execute 'reset role';
  assert exists (select 1 from public.interactions where party_id = '0000003e-0000-4000-a000-000000000001'
                 and channel = 'whatsapp' and delivery_status in ('queued', 'held') -- held until the template is approved
                 and disposition = 'template:document_reupload:ta'), 'WhatsApp re-upload request queued in Tamil';
end $$;

-- ---------------------------------------------------------------------------
-- 3. Transporter status.
-- ---------------------------------------------------------------------------
do $$ begin
  perform pg_temp.dir_as('3');
  begin
    update public.transporters set status = 'active' where id = '0000003e-0000-4000-a000-000000000001';
    raise exception using errcode = 'TB001', message = 'status must not be writable directly';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.trucks set insurance_expiry = current_date + 900 where id = '0000003f-0000-4000-a000-000000000002';
    raise exception using errcode = 'TB001', message = 'expiry dates come only from approved documents';
  exception when insufficient_privilege then null;
  end;
  perform public.ops_set_transporter_status('0000003e-0000-4000-a000-000000000001', 'under_review');
  begin
    perform public.ops_set_transporter_status('0000003e-0000-4000-a000-000000000001', 'active', 'Docs complete');
    raise exception using errcode = 'TB001', message = 'verification agent cannot activate (no transporters.approve)';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  perform pg_temp.dir_as('2'); -- ops manager
  perform public.ops_set_transporter_status('0000003e-0000-4000-a000-000000000001', 'active', 'PAN and truck docs verified');
  begin
    perform public.ops_set_transporter_status('0000003e-0000-4000-a000-000000000001', 'suspended', '');
    raise exception using errcode = 'TB001', message = 'suspension needs a reason';
  exception when raise_exception then null;
  end;
  execute 'reset role';
  assert (select status from public.transporters where id = '0000003e-0000-4000-a000-000000000001') = 'active', 'activated';
  assert exists (select 1 from audit.log where table_name = 'transporters' and action = 'UPDATE'
                 and row_id = '0000003e-0000-4000-a000-000000000001' and reason = 'PAN and truck docs verified'),
    'activation audited with the reason';
end $$;

-- A transporter without an approved PAN cannot be activated.
do $$ begin
  insert into public.transporters (id, client_account_id, name) values
    ('0000003e-0000-4000-a000-000000000002', '0000003a-0000-4000-a000-000000000001', 'No Pan Carriers');
  perform pg_temp.dir_as('2');
  begin
    perform public.ops_set_transporter_status('0000003e-0000-4000-a000-000000000002', 'active', 'Trying to activate');
    raise exception using errcode = 'TB001', message = 'activation without PAN must be refused';
  exception when raise_exception then
    assert sqlerrm like 'Approve the transporter''s PAN%', sqlerrm;
  end;
  execute 'reset role';
end $$;

-- ---------------------------------------------------------------------------
-- 4. Expiry engine.
-- ---------------------------------------------------------------------------
do $$
declare v_n integer;
begin
  v_n := app.run_document_expiry();
  assert v_n >= 1, 'engine flags the insurance expiring in 5 days';
  assert exists (select 1 from public.tasks where kind = 'document_expiry' and priority = 'high'
                 and title like 'Insurance expires in 5 days: TN01DR2222'), 'high-priority task at the 7-day stage';
  assert app.run_document_expiry() = 0, 'no duplicate task on the same day';
  v_n := app.run_document_expiry(current_date + 6);
  assert (select status from public.documents where owner_id = '0000003f-0000-4000-a000-000000000002' and doc_type = 'insurance') = 'expired',
    'document marked expired after its date';
  assert exists (select 1 from public.tasks where kind = 'document_expiry' and priority = 'urgent'), 'urgent task on expiry';
  assert not app.truck_is_dispatchable('0000003f-0000-4000-a000-000000000002', current_date + 6), 'expired truck not dispatchable';
end $$;

-- ---------------------------------------------------------------------------
-- 5. Quick create from a call.
-- ---------------------------------------------------------------------------
do $$
declare v_id uuid; v_existing boolean;
begin
  perform pg_temp.dir_as('6');
  select shipper_id, existing into v_id, v_existing
  from public.ops_quick_create_shipper('0000003a-0000-4000-a000-000000000001', 'Salem Steels', '98400 12345', 'Salem');
  assert not v_existing, 'new shipper created';
  select shipper_id, existing into v_id, v_existing
  from public.ops_quick_create_shipper('0000003a-0000-4000-a000-000000000001', 'Salem Steel Co', '+91 98400-12345', 'Salem');
  assert v_existing, 'known phone returns the existing shipper';
  begin
    perform public.ops_quick_create_shipper('0000003a-0000-4000-a000-000000000001', 'Bad', '12345', 'Salem');
    raise exception using errcode = 'TB001', message = 'bad phone must be refused';
  exception when invalid_parameter_value then null;
  end;
  execute 'reset role';
  perform pg_temp.dir_as('7');
  begin
    perform public.ops_quick_create_shipper('0000003a-0000-4000-a000-000000000001', 'X Co', '9840012399', 'Salem');
    raise exception using errcode = 'TB001', message = 'dispatch cannot create shippers';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
end $$;

-- ---------------------------------------------------------------------------
-- 6. Bank details: request, masked, finance approval, failed check.
-- ---------------------------------------------------------------------------
do $$
declare v_req uuid; v_req2 uuid; v_masked text;
begin
  perform pg_temp.dir_as('2'); -- ops manager requests
  v_req := public.ops_request_bank_change('0000003e-0000-4000-a000-000000000001', 'Dir Roadlines', '123456789012',
    'sbin0001234', 'SBI', 'Owner shared cancelled cheque');
  select account_masked into v_masked from public.transporter_bank_accounts where id = v_req;
  assert v_masked = '•••• 9012', 'staff see the masked number';
  begin
    perform account_number from public.transporter_bank_accounts limit 1;
    raise exception using errcode = 'TB001', message = 'account number must not be readable';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.ops_decide_bank_change(v_req, true, 'Looks right to me');
    raise exception using errcode = 'TB001', message = 'ops manager has no finance.approve';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  perform pg_temp.dir_as('5'); -- finance approves
  perform public.ops_decide_bank_change(v_req, true, 'Cheque matches the entered details');
  execute 'reset role';
  assert (select status from public.transporter_bank_accounts where id = v_req) = 'active', 'bank account active';

  -- A failed check blocks approval of the next request.
  perform pg_temp.dir_as('3');
  v_req2 := public.ops_request_bank_change('0000003e-0000-4000-a000-000000000001', 'Dir Roadlines', '999999990000',
    'HDFC0000001', 'HDFC', 'Owner changed bank');
  -- Phase 7: staff cannot write a check result themselves; only the Edge Function can.
  begin
    perform public.ops_record_kyc_check('0000003a-0000-4000-a000-000000000001', 'bank_account', 'bank_account', v_req2,
      'mock', 'verified', '{}'::jsonb);
    raise exception using errcode = 'TB001', message = 'staff wrote their own KYC result';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  perform public.svc_record_kyc_check((current_setting('request.jwt.claims')::jsonb ->> 'sub')::uuid,
    '0000003a-0000-4000-a000-000000000001', 'bank_account', 'bank_account', v_req2,
    'mock', 'failed', '{"message": "Account does not exist"}'::jsonb);
  perform pg_temp.dir_as('5');
  begin
    perform public.ops_decide_bank_change(v_req2, true, 'Approving anyway');
    raise exception using errcode = 'TB001', message = 'failed bank check must block approval';
  exception when raise_exception then null;
  end;
  execute 'reset role';
  assert (select count(*) from public.transporter_bank_accounts
          where transporter_id = '0000003e-0000-4000-a000-000000000001' and status = 'active') = 1,
    'still exactly one active account';
end $$;

-- ---------------------------------------------------------------------------
-- 7. Duplicates and merge.
-- ---------------------------------------------------------------------------
do $$
declare v_moved jsonb;
begin
  perform pg_temp.dir_as('6');
  assert exists (select 1 from public.ops_find_duplicates('0000003a-0000-4000-a000-000000000001', 'shipper')
                 where reason = 'Similar name'), 'similar shipper names are listed';
  begin
    perform public.ops_merge_records('shipper', '0000003d-0000-4000-a000-000000000001',
      '0000003d-0000-4000-a000-000000000002', '');
    raise exception using errcode = 'TB001', message = 'merge needs a reason';
  exception when raise_exception then null;
  end;
  v_moved := public.ops_merge_records('shipper', '0000003d-0000-4000-a000-000000000001',
    '0000003d-0000-4000-a000-000000000002', 'Same company entered twice');
  execute 'reset role';
  assert (v_moved ->> 'public.shipper_contacts.shipper_id')::int = 1, 'contact moved to the kept shipper: ' || v_moved::text;
  assert (select party_id from public.tickets where id = '00000040-0000-4000-a000-000000000001')
         = '0000003d-0000-4000-a000-000000000001', 'ticket moved to the kept shipper (side + party_id)';
  assert (select merged_into from public.shippers where id = '0000003d-0000-4000-a000-000000000002')
         = '0000003d-0000-4000-a000-000000000001', 'merged shipper points at the kept one';
  assert not exists (select 1 from public.search_index where source_id = '0000003d-0000-4000-a000-000000000002'),
    'merged shipper left the search index';

  perform pg_temp.dir_as('6');
  begin
    perform public.ops_merge_records('transporter', '0000003e-0000-4000-a000-000000000001',
      '0000003e-0000-4000-a000-000000000002', 'Duplicate transporter');
    raise exception using errcode = 'TB001', message = 'shipper desk cannot merge transporters';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
end $$;

-- ---------------------------------------------------------------------------
-- 8. Daily limit of KYC checks (phase 7).
-- ---------------------------------------------------------------------------
do $$ begin
  update public.settings set value = '{"daily": 1}'
  where client_account_id = '0000003a-0000-4000-a000-000000000001' and key = 'kyc_limits';
  if not found then
    insert into public.settings (client_account_id, key, value)
    values ('0000003a-0000-4000-a000-000000000001', 'kyc_limits', '{"daily": 1}');
  end if;
  assert public.svc_kyc_slot('0000003a-0000-4000-a000-000000000001'), 'first check allowed';
  assert not public.svc_kyc_slot('0000003a-0000-4000-a000-000000000001'), 'second refused at the daily limit';
end $$;
select 'all directory tests passed' as result;

rollback;
