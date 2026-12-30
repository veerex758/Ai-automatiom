-- Restrict operational audit history to workspace owners and administrators.
-- Membership-wide audit access can expose security, financial and integration
-- activity to staff members who should not see administrative history.
drop policy if exists "members read audit logs" on public.commerce_audit_logs;
drop policy if exists "non-cashier members read audit logs" on public.commerce_audit_logs;
drop policy if exists commerce_audit_logs_owner_admin_read on public.commerce_audit_logs;

create policy commerce_audit_logs_owner_admin_read
  on public.commerce_audit_logs
  for select to authenticated
  using (commerce_private.has_workspace_role(workspace_id, array['owner','admin']));
