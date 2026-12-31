-- Require the inventory.read permission before exposing replenishment,
-- stock-on-hand, supplier preference and reorder information.
-- The service-role worker path remains available for internal automation.
create or replace function public.get_commerce_inventory_replenishment(p_workspace_id uuid)
returns table(
  rule_id uuid,
  variant_id uuid,
  product_title text,
  variant_title text,
  sku text,
  location_id uuid,
  location_name text,
  quantity_on_hand integer,
  quantity_reserved integer,
  available_quantity integer,
  reorder_point integer,
  target_quantity integer,
  recommended_quantity integer,
  lead_time_days integer,
  preferred_supplier_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $function$
begin
  if coalesce(
    current_setting('request.jwt.claims', true)::jsonb ->> 'role',
    ''
  ) <> 'service_role' then
    perform commerce_private.require_workspace_permission(
      p_workspace_id,
      'inventory.read'
    );
  end if;

  return query
  select
    r.id,
    pv.id,
    p.title,
    pv.title,
    pv.sku,
    l.id,
    l.name,
    il.quantity_on_hand,
    il.quantity_reserved,
    (il.quantity_on_hand - il.quantity_reserved),
    r.reorder_point,
    r.target_quantity,
    greatest(0, r.target_quantity - (il.quantity_on_hand - il.quantity_reserved)),
    r.lead_time_days,
    r.preferred_supplier_name
  from public.commerce_inventory_reorder_rules r
  join public.commerce_product_variants pv
    on pv.id = r.variant_id and pv.workspace_id = r.workspace_id
  join public.commerce_products p
    on p.id = pv.product_id and p.workspace_id = pv.workspace_id
  join public.commerce_inventory_locations l
    on l.id = r.location_id and l.workspace_id = r.workspace_id
  join public.commerce_inventory_levels il
    on il.workspace_id = r.workspace_id
    and il.variant_id = r.variant_id
    and il.location_id = r.location_id
  where r.workspace_id = p_workspace_id
    and r.is_active
    and il.quantity_on_hand - il.quantity_reserved <= r.reorder_point
  order by (il.quantity_on_hand - il.quantity_reserved) asc, p.title, pv.title;
end;
$function$;

revoke all on function public.get_commerce_inventory_replenishment(uuid) from public, anon;
grant execute on function public.get_commerce_inventory_replenishment(uuid) to authenticated, service_role;
