-- Phase 3 directory and KYC (4/4): expiry dates come from verified documents.
--
-- Staff cannot type RC, insurance, permit, fitness, PUC or licence expiry
-- dates: they are set only when the verification desk approves the document
-- (ops_review_document). A new truck is therefore blocked for dispatch until
-- its documents are approved.
-- Rollback: supabase/rollbacks/20261205090300_ops_expiry_from_documents.down.sql

revoke insert (rc_expiry, insurance_expiry, permit_expiry, fitness_expiry, puc_expiry),
       update (rc_expiry, insurance_expiry, permit_expiry, fitness_expiry, puc_expiry)
  on public.trucks from authenticated;
revoke insert (licence_expiry), update (licence_expiry) on public.drivers from authenticated;
