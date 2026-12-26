-- Rollback for 20261216090400_ops_finance_close.sql (Phase 9 F5).
-- Locked months stay locked in finance_periods. Margins saved at settlement are
-- removed; they can be worked out again from the journal.

select set_config('app.reason', 'Rollback of ops_finance_close', true);

select app.patch_function('app.sync_finance_state(uuid)', $x$    if v_to = 'settled' then
      insert into public.commissions (client_account_id, booking_id, transporter_id, plan, amount_paise)
      select v_b.client_account_id, p_booking, v_b.transporter_id,
        jsonb_build_object('income_paise', m.income_paise, 'cost_paise', m.cost_paise), m.margin_paise
      from app.booking_margin(p_booking) m
      on conflict (booking_id) do update set plan = excluded.plan, amount_paise = excluded.amount_paise, transporter_id = excluded.transporter_id;
    end if;
$x$, '');
delete from public.commissions where plan ? 'income_paise';
delete from public.settings where key = 'tally_ledgers';

drop function if exists public.ops_finance_overview(uuid);
drop function if exists public.ops_tally_export(uuid, date, date);
drop function if exists public.ops_tds_register(uuid, date, date);
drop function if exists public.ops_gst_register(uuid, date, date);
drop function if exists app.log_finance_export(uuid, text, date, date, bigint);
drop function if exists public.ops_reopen_month(uuid, text);
drop function if exists public.ops_decide_month_lock(uuid, boolean, text);
drop function if exists public.ops_request_month_lock(uuid, date, text);
drop function if exists public.ops_month_end(uuid, date);
drop function if exists app.month_checks(uuid, date);
drop function if exists public.ops_margins(uuid, date, date);
drop function if exists app.booking_margin(uuid);
