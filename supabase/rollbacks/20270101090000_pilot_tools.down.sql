-- Undoes 20270101090000_pilot_tools. Problem reports and the invited numbers are lost.
do $$
declare
  fn text;
begin
  foreach fn in array array['public.portal_register_shipper(text, text, text)',
    'public.portal_register_transporter(jsonb)', 'public.portal_quote_inputs(text, text, text)'] loop
    execute regexp_replace(pg_get_functiondef(fn::regprocedure), '  perform app\.pilot_[a-z_]+\([^;]*\);\n', '');
  end loop;
end $$;
drop function public.ops_update_problem_report(uuid, text, text, text);
drop function public.ops_remove_pilot_number(uuid, text);
drop function public.ops_add_pilot_number(uuid, text, text, text);
drop function public.ops_save_pilot(uuid, boolean, jsonb, text);
drop function public.ops_pilot(uuid);
drop function public.portal_report_problem(text, text, text);
drop function app.pilot_lane_check(uuid, text, text);
drop function app.pilot_check(text);
drop table public.problem_reports;
drop table public.pilot_numbers;
select set_config('app.reason', 'Pilot tools removed', false);
delete from public.settings where key = 'pilot';
