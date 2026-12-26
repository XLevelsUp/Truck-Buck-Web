-- Rollback for 20261209090300_ops_templates_admin.sql (Phase 7 F4: template manager).
-- Removes the two functions and the proposal columns (unapproved changes are
-- lost; approved texts stay) and gives direct writes back to templates.create
-- and templates.edit, as setup_ops_table did. Placeholders stay in text order.

drop function if exists public.ops_set_template_status(uuid, text, text, text);
drop function if exists public.ops_save_template(uuid, text, text, text, text, text);
drop function if exists app.template_known_variables(text);
drop function if exists app.template_placeholders(text);

alter table public.message_templates
  drop column if exists proposed,
  drop column if exists reject_reason,
  drop column if exists edited_by;

grant insert (client_account_id, key, channel, language, body, variables, provider_template, status)
  on public.message_templates to authenticated;
grant update (key, channel, language, body, variables, provider_template, status)
  on public.message_templates to authenticated;
create policy "staff with templates.create insert" on public.message_templates for insert to authenticated
  with check (app.has_permission(client_account_id, 'templates.create'));
create policy "staff with templates.edit update" on public.message_templates for update to authenticated
  using (app.has_permission(client_account_id, 'templates.edit'))
  with check (app.has_permission(client_account_id, 'templates.edit'));
