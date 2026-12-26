-- Invoice and payout templates: the declared order must match the text, or Meta
-- would put values in the wrong places (Hindi and Tamil word order differs).
-- 20261209090300 did this for the templates of its time; the ones added later
-- by finance were stored in the English order.
--
-- Rollback: supabase/rollbacks/20270103090000_template_value_order.down.sql
select set_config('app.reason', 'Template values in the order they appear', true);
update public.message_templates t set variables = app.template_placeholders(t.body)
where t.variables is distinct from app.template_placeholders(t.body);
