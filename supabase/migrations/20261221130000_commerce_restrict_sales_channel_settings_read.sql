-- Storefront drafts and revision history share the online-store channel JSON.
-- Keep channel settings and channel mutations server-only. Privileged server
-- flows use guarded RPCs or a service-role client after their server-side
-- authorization checks; browser roles receive only safe channel metadata.
revoke all on public.commerce_sales_channels from public, anon, authenticated;

drop policy if exists "admins manage sales channels" on public.commerce_sales_channels;

grant select (
  id,
  workspace_id,
  kind,
  display_name,
  status,
  created_at
) on public.commerce_sales_channels to authenticated;

-- Preserve the existing owner/admin-only metadata update path. The cashier
-- role's UPDATE policy still filters their rows, while settings stays unwritable
-- through PostgREST for every browser role.
grant update (display_name, status) on public.commerce_sales_channels to authenticated;


-- Owners and admins still need a narrow authenticated read path for their own
-- drafts and revisions. This security-barrier view evaluates membership in the
-- view owner's context and filters rows using the caller's auth.uid(); it does
-- not grant access to the settings column on the base table.
create or replace view public.commerce_storefront_editor_settings
with (security_barrier = true)
as
select id, workspace_id, kind, settings
from public.commerce_sales_channels
where kind = 'online_store'
  and commerce_private.has_workspace_role(workspace_id, array['owner','admin']);

revoke all on public.commerce_storefront_editor_settings from public, anon;
grant select on public.commerce_storefront_editor_settings to authenticated;
