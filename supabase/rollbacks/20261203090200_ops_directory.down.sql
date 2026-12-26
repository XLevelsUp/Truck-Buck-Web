-- Reverses 20261203090200_ops_directory.sql.
drop function if exists public.ops_reveal_phone(text, uuid, text);
drop function if exists app.truck_is_dispatchable(uuid, date);
drop table if exists public.attachments;
drop table if exists public.verifications;
drop table if exists public.documents;
drop table if exists public.truck_drivers;
drop table if exists public.drivers;
drop table if exists public.trucks;
drop table if exists public.transporter_contacts;
drop table if exists public.transporters;
drop table if exists public.shipper_addresses;
drop table if exists public.shipper_contacts;
drop table if exists public.shippers;
delete from public.ref_counters where prefix in ('SH', 'TR');
