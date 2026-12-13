
create or replace function commerce_private.set_commerce_store_publication_internal(
  p_workspace_id uuid,
  p_store_id uuid,
  p_publish boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_store_slug text;
  v_store_name text;
  v_channel_id uuid;
begin
  if v_user_id is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin']
  ) then
    raise exception 'Only workspace owners and admins can publish stores' using errcode = '42501';
  end if;

  select s.slug, s.name
  into v_store_slug, v_store_name
  from public.commerce_stores s
  where s.id = p_store_id and s.workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception 'Store not found in this workspace' using errcode = 'P0002';
  end if;

  select sc.id into v_channel_id
  from public.commerce_sales_channels sc
  where sc.workspace_id = p_workspace_id and sc.kind = 'online_store'
  limit 1
  for update;

  if v_channel_id is null then
    raise exception 'Online store channel is not configured' using errcode = 'P0002';
  end if;

  if p_publish then
    if not exists (
      select 1
      from public.commerce_products p
      join public.commerce_product_variants pv
        on pv.product_id = p.id and pv.workspace_id = p.workspace_id
      join public.commerce_inventory_levels il
        on il.variant_id = pv.id and il.workspace_id = pv.workspace_id
      where p.workspace_id = p_workspace_id
        and p.status = 'active'
        and pv.currency = (
          select w.default_currency from public.commerce_workspaces w where w.id = p_workspace_id
        )
        and il.quantity_on_hand > il.quantity_reserved
    ) then
      raise exception 'Add an active product with available stock before publishing' using errcode = '23514';
    end if;

    update public.commerce_stores
    set status = 'active'
    where id = p_store_id and workspace_id = p_workspace_id;

    update public.commerce_sales_channels
    set status = 'active'
    where id = v_channel_id and workspace_id = p_workspace_id;
  else
    update public.commerce_stores
    set status = 'draft'
    where id = p_store_id and workspace_id = p_workspace_id;

    update public.commerce_sales_channels
    set status = case
      when exists (
        select 1 from public.commerce_stores other_store
        where other_store.workspace_id = p_workspace_id
          and other_store.status = 'active'
          and other_store.id <> p_store_id
      ) then 'active'
      else 'draft'
    end
    where id = v_channel_id and workspace_id = p_workspace_id;
  end if;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  )
  values (
    p_workspace_id,
    v_user_id,
    case when p_publish then 'store.published' else 'store.unpublished' end,
    'store',
    p_store_id,
    jsonb_build_object('slug', v_store_slug, 'name', v_store_name)
  );
end;
$$;
revoke all on function commerce_private.set_commerce_store_publication_internal(uuid,uuid,boolean)
  from public, anon;
grant execute on function commerce_private.set_commerce_store_publication_internal(uuid,uuid,boolean)
  to authenticated;

create or replace function public.set_commerce_store_publication(
  p_workspace_id uuid,
  p_store_id uuid,
  p_publish boolean
)
returns void
language sql
set search_path = ''
as $$
  select commerce_private.set_commerce_store_publication_internal(
    p_workspace_id, p_store_id, p_publish
  );
$$;
revoke all on function public.set_commerce_store_publication(uuid,uuid,boolean)
  from public, anon;
grant execute on function public.set_commerce_store_publication(uuid,uuid,boolean)
  to authenticated;
