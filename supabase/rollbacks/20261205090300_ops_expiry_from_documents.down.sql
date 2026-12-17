-- Rollback of 20261205090300_ops_expiry_from_documents.sql
grant insert (rc_expiry, insurance_expiry, permit_expiry, fitness_expiry, puc_expiry),
      update (rc_expiry, insurance_expiry, permit_expiry, fitness_expiry, puc_expiry)
  on public.trucks to authenticated;
grant insert (licence_expiry), update (licence_expiry) on public.drivers to authenticated;
