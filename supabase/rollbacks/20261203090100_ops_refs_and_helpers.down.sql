-- Reverses 20261203090100_ops_refs_and_helpers.sql.
drop function if exists app.setup_ops_table(regclass, text, text[]);
drop function if exists app.mask_phone(text);
drop function if exists app.is_valid_vehicle_number(text);
drop function if exists app.normalize_vehicle_number(text);
drop function if exists app.is_valid_pan(text);
drop function if exists app.is_valid_gstin(text);
drop function if exists app.assign_ref();
drop function if exists app.next_ref(uuid, text);
drop table if exists public.ref_counters;
