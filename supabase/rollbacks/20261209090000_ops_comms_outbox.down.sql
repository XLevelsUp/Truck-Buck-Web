-- Rollback for 20261209090000_ops_comms_outbox.sql (Phase 7 F1: outbox and sending).
-- Removes the sender queue, cron job, rendering helpers, console RPCs and the
-- new interactions and drivers columns, and restores the Phase 3 delivery
-- statuses. Rows that are 'held' or 'cancelled' go back to 'failed' first.
-- The Vault secrets comms_send_url and comms_cron_secret are left in place
-- (delete them in the dashboard if no longer wanted). pg_net stays enabled.

select cron.unschedule('ops-comms-send')
where exists (select 1 from cron.job where jobname = 'ops-comms-send');

drop function if exists public.ops_can_send_message(uuid);
drop function if exists public.ops_cancel_message(uuid, text);
drop function if exists public.ops_retry_message(uuid, text);
drop function if exists public.ops_messages(uuid, uuid, text, uuid, integer);
drop function if exists public.svc_cron_secret_ok(text);
drop function if exists app.kick_comms_sender();
drop function if exists public.svc_record_send_result(uuid, text, text, text, text);
drop function if exists public.svc_claim_outbox(integer, uuid);

drop trigger if exists interactions_prepare_outbound on public.interactions;
drop function if exists app.interactions_prepare_outbound();
drop function if exists app.prepare_message(public.interactions);
drop function if exists app.message_media(public.interactions);
drop function if exists app.message_variables(public.interactions);
drop function if exists app.resolve_recipient(text, uuid, uuid);
drop function if exists app.try_render(uuid, text, text, text, jsonb);
drop function if exists app.render_template(uuid, text, text, text, jsonb);
drop function if exists app.fmt_rupees(bigint);
drop function if exists app.fmt_ist(timestamptz);

select set_config('app.reason', 'Rollback of Phase 7 F1: held and cancelled messages become failed', true);
update public.interactions set delivery_status = 'failed' where delivery_status in ('held', 'cancelled');

alter table public.interactions drop constraint interactions_delivery_status_check;
alter table public.interactions add constraint interactions_delivery_status_check check (
  delivery_status is null or delivery_status in ('queued', 'sent', 'delivered', 'read', 'failed'));

drop index if exists public.interactions_outbox_idx;

alter table public.interactions
  drop column if exists claimed_at,
  drop column if exists sent_at,
  drop column if exists last_error,
  drop column if exists next_attempt_at,
  drop column if exists attempts,
  drop column if exists media_path,
  drop column if exists recipient_id,
  drop column if exists recipient_table,
  drop column if exists variables,
  drop column if exists language,
  drop column if exists template_key;

alter table public.drivers drop column if exists whatsapp_opt_in;
