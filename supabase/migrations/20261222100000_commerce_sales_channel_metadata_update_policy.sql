-- Keep browser writes limited to the two explicitly granted metadata columns.
-- The RLS policy independently limits target rows to owner/admin memberships.
drop policy if exists "admins update sales channels" on public.commerce_sales_channels;
drop policy if exists "owners and admins update sales-channel metadata" on public.commerce_sales_channels;

create policy "owners and admins update sales-channel metadata"
  on public.commerce_sales_channels
  for update
  to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin'])))
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin'])));

-- Column-level UPDATE remains limited to display_name and status by the
-- preceding privacy migration. Do not grant UPDATE on settings.
