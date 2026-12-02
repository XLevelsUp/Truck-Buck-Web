# Rollbacks

One `<migration>.down.sql` per Ops Console migration. Each reverses its migration exactly.
Run them newest first, then delete the matching row from
`supabase_migrations.schema_migrations`:

```sql
-- e.g. undo the whole Ops Console phase 1
\i 20261202090400_ops_global_search.down.sql
\i 20261202090300_ops_leads_access.down.sql
\i 20261202090200_ops_leads_standard_columns.down.sql
\i 20261202090100_ops_audit_log.down.sql
\i 20261202090000_ops_tenancy_and_staff.down.sql
```

Rolling back `ops_audit_log` drops the audit history. Export `audit.log` first.
