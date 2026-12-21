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
