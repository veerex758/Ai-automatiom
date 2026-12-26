-- Replace the SECURITY DEFINER editor settings view with a workspace-scoped
-- SECURITY DEFINER RPC. The function explicitly checks the caller's role and
-- returns no rows to non-owner/admin authenticated users.
drop view if exists public.commerce_storefront_editor_settings;

create or replace function public.get_commerce_storefront_editor_settings(
  p_workspace_id uuid
)
returns table(
  id uuid,
  workspace_id uuid,
  kind text,
  settings jsonb
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null
    or not commerce_private.has_workspace_role(p_workspace_id,array['owner','admin']) then
    return;
  end if;
  return query
  select channel.id,channel.workspace_id,channel.kind,channel.settings
  from public.commerce_sales_channels channel
  where channel.workspace_id=p_workspace_id and channel.kind='online_store'
  order by channel.created_at;
end;
$$;
revoke all on function public.get_commerce_storefront_editor_settings(uuid) from public,anon;
grant execute on function public.get_commerce_storefront_editor_settings(uuid) to authenticated;
