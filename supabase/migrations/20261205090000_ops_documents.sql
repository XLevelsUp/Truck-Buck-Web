-- Phase 3 directory and KYC (1/3): document files, document types and the
-- verification desk.
--
--   * Private bucket `kyc-documents`. Staff may upload into
--     <account>/<owner_type>/<owner_id>/... when they can create documents;
--     nobody reads objects directly. Files are opened through the
--     `document-url` Edge Function: it calls ops_document_access (permission
--     check + REVEAL audit row) with the caller's token, then signs a URL that
--     expires in 10 minutes.
--   * document_types: catalogue with label, owners, checklist, whether an
--     expiry is required and whether an expired document blocks dispatch.
--   * documents gain file metadata and a review due time (verification SLA).
--   * ops_review_document: approve / reject / request re-upload. Approval
--     copies the expiry onto the truck or driver. A re-upload request queues a
--     WhatsApp message (interactions row, delivery_status = 'queued') that the
--     communication hub (phase 7) sends. The uploader cannot approve their own
--     document (maker-checker) unless they are a super admin.
-- Rollback: supabase/rollbacks/20261205090000_ops_documents.down.sql

select set_config('app.reason', 'Phase 3 defaults (ops_documents migration)', true);

-- ---------------------------------------------------------------------------
-- Document types
-- ---------------------------------------------------------------------------
create table public.document_types (
  key               text primary key,
  label             text not null,
  owner_types       text[] not null,
  expiry_required   boolean not null default false,
  blocks_dispatch   boolean not null default false,
  expiry_column     text,
  checklist         text[] not null default '{}',
  sort              integer not null default 0
);
alter table public.document_types enable row level security;
revoke all on public.document_types from anon, authenticated;
grant select on public.document_types to authenticated;
grant all on public.document_types to service_role;
create policy document_types_read on public.document_types for select to authenticated using (true);

insert into public.document_types (key, label, owner_types, expiry_required, blocks_dispatch, expiry_column, checklist, sort) values
  ('rc', 'Registration certificate (RC)', array['truck'], true, true, 'rc_expiry',
    array['Vehicle number matches', 'Owner name matches transporter or has an NOC', 'Chassis and body type match', 'Not expired'], 10),
  ('insurance', 'Insurance', array['truck'], true, true, 'insurance_expiry',
    array['Vehicle number matches', 'Policy covers goods carriage', 'Not expired'], 20),
  ('permit', 'Permit', array['truck'], true, true, 'permit_expiry',
    array['Vehicle number matches', 'Permit type allows the lanes', 'Not expired'], 30),
  ('fitness', 'Fitness certificate', array['truck'], true, true, 'fitness_expiry',
    array['Vehicle number matches', 'Not expired'], 40),
  ('puc', 'Pollution certificate (PUC)', array['truck'], true, false, 'puc_expiry',
    array['Vehicle number matches', 'Not expired'], 50),
  ('licence', 'Driving licence', array['driver'], true, false, 'licence_expiry',
    array['Name matches driver', 'Class allows heavy goods vehicles', 'Photo is clear', 'Not expired'], 60),
  ('pan', 'PAN card', array['transporter', 'shipper'], false, false, null,
    array['PAN format valid', 'Name matches legal name'], 70),
  ('gst', 'GST certificate', array['transporter', 'shipper'], false, false, null,
    array['GSTIN matches the record', 'Legal name matches', 'Registration is active'], 80),
  ('aadhaar', 'Aadhaar (masked copy only)', array['transporter', 'driver'], false, false, null,
    array['Only the last 4 digits are visible', 'Name matches'], 90),
  ('bank_proof', 'Bank proof (cancelled cheque or statement)', array['transporter'], false, false, null,
    array['Account holder matches transporter', 'Account number and IFSC match the bank details'], 100),
  ('agreement', 'Signed agreement', array['transporter', 'shipper'], false, false, null,
    array['Signed and dated', 'Commission plan matches'], 110),
  ('other', 'Other', array['transporter', 'shipper', 'truck', 'driver'], false, false, null, '{}', 120);

-- ---------------------------------------------------------------------------
-- Documents: file metadata, review SLA, expiry stage
-- ---------------------------------------------------------------------------
alter table public.documents
  add column file_name      text,
  add column mime_type      text check (mime_type is null or mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  add column size_bytes     bigint check (size_bytes is null or size_bytes between 1 and 10485760),
  add column review_due_at  timestamptz,
  add column reviewed_at    timestamptz,
  add column reviewed_by    uuid references public.staff (id),
  add column expiry_stage   integer check (expiry_stage is null or expiry_stage in (30, 15, 7, 0)),
  add constraint documents_doc_type_fkey foreign key (doc_type) references public.document_types (key);

create index documents_queue_idx on public.documents (client_account_id, review_due_at)
  where status = 'pending';

grant select (file_name, mime_type, size_bytes, review_due_at, reviewed_at, reviewed_by, expiry_stage)
  on public.documents to authenticated;
grant insert (file_name, mime_type, size_bytes) on public.documents to authenticated;
-- Status, expiry and the file change only through ops_review_document (or a new upload).
revoke update (status, expires_on, storage_path, owner_type, owner_id, doc_type)
  on public.documents from authenticated;

insert into public.settings (client_account_id, key, value, description)
select id, 'verification_sla_hours', '24'::jsonb, 'Hours to review a newly uploaded document.'
from public.client_accounts
on conflict (client_account_id, key) do nothing;

create or replace function app.documents_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type public.document_types;
begin
  select * into v_type from public.document_types where key = new.doc_type;
  if not (new.owner_type = any (v_type.owner_types)) then
    raise exception '% is not a % document', v_type.label, new.owner_type using errcode = '22023';
  end if;
  if new.storage_path is not null
     and split_part(new.storage_path, '/', 1) <> new.client_account_id::text then
    raise exception 'File path must start with the account id' using errcode = '42501';
  end if;
  new.status := 'pending';
  new.review_due_at := now() + make_interval(hours =>
    coalesce((app.setting(new.client_account_id, 'verification_sla_hours') #>> '{}')::integer, 24));
  return new;
end;
$$;
create trigger documents_before_insert before insert on public.documents
  for each row execute function app.documents_before_insert();

-- Install the SLA setting for accounts created later.
create or replace function app.install_document_defaults()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.settings (client_account_id, key, value, description)
  values (new.id, 'verification_sla_hours', '24'::jsonb, 'Hours to review a newly uploaded document.')
  on conflict (client_account_id, key) do nothing;
  return new;
end;
$$;
create trigger client_accounts_document_defaults after insert on public.client_accounts
  for each row execute function app.install_document_defaults();

-- Owner module for a document: who may see it besides the verification desk.
create or replace function app.document_owner_module(p_owner_type text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_owner_type when 'shipper' then 'shippers' else 'transporters' end
$$;

-- ---------------------------------------------------------------------------
-- Storage: private bucket, upload-only for staff
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kyc-documents', 'kyc-documents', false, 10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy kyc_documents_upload on storage.objects for insert to authenticated
  with check (
    bucket_id = 'kyc-documents'
    and (storage.foldername(name))[1] ~ '^[0-9a-f-]{36}$'
    and (storage.foldername(name))[2] in ('shipper', 'transporter', 'truck', 'driver')
    and (
      app.has_permission(((storage.foldername(name))[1])::uuid, 'verification.create')
      or app.has_permission(((storage.foldername(name))[1])::uuid,
           app.document_owner_module((storage.foldername(name))[2]) || '.edit')
    )
  );
-- No SELECT / UPDATE / DELETE policies: files are read through signed URLs only.

-- Documents can be added by the verification desk or whoever edits the owner.
create policy documents_insert_owner_editors on public.documents for insert to authenticated
  with check (app.has_permission(client_account_id, app.document_owner_module(owner_type) || '.edit'));

-- ---------------------------------------------------------------------------
-- Opening a file: permission check + audit row; the Edge Function signs it.
-- ---------------------------------------------------------------------------
create or replace function public.ops_document_access(p_document_id uuid)
returns table (bucket text, storage_path text, file_name text, mime_type text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents;
begin
  select * into v_doc from public.documents where id = p_document_id;
  if v_doc.id is null
     or not (app.has_permission(v_doc.client_account_id, 'verification.view')
             or app.has_permission(v_doc.client_account_id, app.document_owner_module(v_doc.owner_type) || '.view')) then
    raise exception 'Not found or you cannot open this document' using errcode = '42501';
  end if;
  if v_doc.storage_path is null then
    raise exception 'This document has no file yet' using errcode = 'P0002';
  end if;
  perform audit.record(v_doc.client_account_id, 'documents', v_doc.id::text, 'REVEAL',
    array['file'], null, jsonb_build_object('doc_type', v_doc.doc_type), 'Opened document file');
  return query select 'kyc-documents'::text, v_doc.storage_path, v_doc.file_name, v_doc.mime_type;
end;
$$;
revoke all on function public.ops_document_access(uuid) from public, anon;
grant execute on function public.ops_document_access(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Review: approve / reject / request re-upload
-- ---------------------------------------------------------------------------
create or replace function public.ops_review_document(
  p_document_id uuid,
  p_decision text,
  p_reason text default null,
  p_checklist jsonb default '{}'::jsonb,
  p_expires_on date default null,
  p_number text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_doc public.documents;
  v_type public.document_types;
  v_me uuid;
  v_expiry date;
  v_transporter uuid;
  v_contact record;
begin
  select * into v_doc from public.documents where id = p_document_id for update;
  if v_doc.id is null or not app.has_permission(v_doc.client_account_id, 'verification.approve') then
    raise exception 'Not found or you cannot review documents' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected', 'reupload_requested') then
    raise exception 'Unknown decision %', p_decision using errcode = '22023';
  end if;
  if p_decision <> 'approved' and coalesce(char_length(btrim(p_reason)), 0) < 5 then
    raise exception 'A reason is required to reject or ask for a re-upload'
      using errcode = 'P0001', hint = 'reason_required';
  end if;
  if v_doc.status not in ('pending', 'approved', 'expired') then
    raise exception 'This document was already %', replace(v_doc.status, '_', ' ') using errcode = 'P0001';
  end if;

  v_me := app.my_staff_id(v_doc.client_account_id);
  if p_decision = 'approved' and v_doc.created_by is not null
     and v_doc.created_by = (select auth.uid())
     and not exists (select 1 from public.staff s join public.roles r on r.id = s.role_id
                     where s.id = v_me and r.key = 'super_admin') then
    raise exception 'Someone else must approve a document you uploaded' using errcode = '42501';
  end if;

  select * into v_type from public.document_types where key = v_doc.doc_type;
  v_expiry := coalesce(p_expires_on, v_doc.expires_on);
  if p_decision = 'approved' then
    if v_type.expiry_required and v_expiry is null then
      raise exception '% needs an expiry date', v_type.label using errcode = 'P0001', hint = 'expiry_required';
    end if;
    if v_expiry is not null and v_expiry < current_date then
      raise exception 'This document has already expired' using errcode = 'P0001', hint = 'expired';
    end if;
  end if;

  perform set_config('app.reason', coalesce(btrim(p_reason), 'Document ' || p_decision), true);

  insert into public.verifications (client_account_id, document_id, decision, reason, checklist, decided_by)
  values (v_doc.client_account_id, v_doc.id, p_decision, nullif(btrim(p_reason), ''), coalesce(p_checklist, '{}'::jsonb), v_me);

  update public.documents
  set status = p_decision,
      expires_on = v_expiry,
      number = coalesce(nullif(btrim(p_number), ''), number),
      reviewed_at = now(),
      reviewed_by = v_me,
      expiry_stage = null
  where id = v_doc.id;

  if p_decision = 'approved' and v_type.expiry_column is not null then
    if v_doc.owner_type = 'truck' then
      execute format('update public.trucks set %I = $1 where id = $2 and client_account_id = $3', v_type.expiry_column)
        using v_expiry, v_doc.owner_id, v_doc.client_account_id;
    elsif v_doc.owner_type = 'driver' then
      update public.drivers set licence_expiry = v_expiry,
        licence_number = coalesce(nullif(btrim(p_number), ''), licence_number)
      where id = v_doc.owner_id and client_account_id = v_doc.client_account_id;
    end if;
  end if;

  if p_decision = 'reupload_requested' then
    v_transporter := case v_doc.owner_type
      when 'transporter' then v_doc.owner_id
      when 'truck' then (select transporter_id from public.trucks where id = v_doc.owner_id)
      when 'driver' then (select transporter_id from public.drivers where id = v_doc.owner_id)
    end;
    if v_transporter is not null then
      select c.id, c.preferred_language into v_contact
      from public.transporter_contacts c
      where c.transporter_id = v_transporter
      order by c.is_primary desc, c.whatsapp_opt_in desc, c.created_at
      limit 1;
      -- Outbox row: phase 7 sends queued WhatsApp messages with the
      -- 'document_reupload' template in the contact's language.
      insert into public.interactions (client_account_id, channel, direction, party_type, party_id,
        staff_id, summary, disposition, provider, delivery_status)
      values (v_doc.client_account_id, 'whatsapp', 'outbound', 'transporter', v_transporter, v_me,
        'Please re-upload your ' || v_type.label || ': ' || btrim(p_reason),
        'template:document_reupload:' || coalesce(v_contact.preferred_language, 'en'),
        null, 'queued');
    end if;
  end if;

  -- Close the verification task for this document, if any.
  update public.tasks set status = 'done', done_at = now()
  where client_account_id = v_doc.client_account_id and related_type = 'documents'
    and related_id = v_doc.id and kind = 'verification' and status in ('open', 'in_progress');
end;
$$;
revoke all on function public.ops_review_document(uuid, text, text, jsonb, date, text) from public, anon;
grant execute on function public.ops_review_document(uuid, text, text, jsonb, date, text) to authenticated, service_role;

-- Seed the WhatsApp templates the desk depends on (draft until the provider
-- approves them in phase 7).
insert into public.message_templates (client_account_id, key, channel, language, body, variables, status)
select a.id, 'document_reupload', 'whatsapp', l.lang, l.body, array['document', 'reason'], 'draft'
from public.client_accounts a
cross join (values
  ('en', 'TruckBuck: please re-upload your {{document}}. Reason: {{reason}}. Reply to this message with a clear photo or PDF.'),
  ('hi', 'TruckBuck: कृपया अपना {{document}} फिर से भेजें। कारण: {{reason}}। इस संदेश के जवाब में साफ़ फ़ोटो या PDF भेजें।'),
  ('ta', 'TruckBuck: உங்கள் {{document}} ஐ மீண்டும் அனுப்பவும். காரணம்: {{reason}}. தெளிவான புகைப்படம் அல்லது PDF ஐ இந்த செய்திக்கு பதிலாக அனுப்பவும்.')
) as l (lang, body)
on conflict (client_account_id, key, channel, language) do nothing;
