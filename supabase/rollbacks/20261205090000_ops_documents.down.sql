-- Rollback of 20261205090000_ops_documents.sql
-- Files already uploaded to the kyc-documents bucket are kept; empty the
-- bucket in the dashboard first if it must go too.
drop function if exists public.ops_review_document(uuid, text, text, jsonb, date, text);
drop function if exists public.ops_document_access(uuid);
drop policy if exists documents_insert_owner_editors on public.documents;
drop policy if exists kyc_documents_upload on storage.objects;
drop trigger if exists client_accounts_document_defaults on public.client_accounts;
drop function if exists app.install_document_defaults();
drop trigger if exists documents_before_insert on public.documents;
drop function if exists app.documents_before_insert();
drop function if exists app.document_owner_module(text);
select set_config('app.reason', 'Rollback ops_documents', true);
delete from public.message_templates where key = 'document_reupload';
delete from public.settings where key = 'verification_sla_hours';
drop index if exists public.documents_queue_idx;
alter table public.documents
  drop constraint if exists documents_doc_type_fkey,
  drop column if exists file_name, drop column if exists mime_type, drop column if exists size_bytes,
  drop column if exists review_due_at, drop column if exists reviewed_at, drop column if exists reviewed_by,
  drop column if exists expiry_stage;
grant update (status, expires_on, storage_path, owner_type, owner_id, doc_type) on public.documents to authenticated;
drop table if exists public.document_types;
