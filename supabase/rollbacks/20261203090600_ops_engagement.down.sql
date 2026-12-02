-- Reverses 20261203090600_ops_engagement.sql.
drop table if exists public.message_templates;
drop table if exists public.tasks;
drop table if exists public.ratings;
drop table if exists public.ticket_events;
alter table if exists public.interactions drop constraint if exists interactions_ticket_fk;
drop table if exists public.tickets;
drop table if exists public.interactions;
delete from public.ref_counters where prefix = 'TK';
