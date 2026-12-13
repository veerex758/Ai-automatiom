
-- Reduce duplicate permissive SELECT policies while preserving role-based writes.
drop policy "admins manage stores" on public.commerce_stores;
create policy "admins insert stores" on public.commerce_stores for insert to authenticated
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin'])));
create policy "admins update stores" on public.commerce_stores for update to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin'])))
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin'])));
create policy "admins delete stores" on public.commerce_stores for delete to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin'])));

drop policy "admins manage sales channels" on public.commerce_sales_channels;
create policy "admins insert sales channels" on public.commerce_sales_channels for insert to authenticated
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin'])));
create policy "admins update sales channels" on public.commerce_sales_channels for update to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin'])))
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin'])));
create policy "admins delete sales channels" on public.commerce_sales_channels for delete to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin'])));

drop policy "catalog managers manage products" on public.commerce_products;
create policy "catalog managers insert products" on public.commerce_products for insert to authenticated
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager'])));
create policy "catalog managers update products" on public.commerce_products for update to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager'])))
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager'])));
create policy "catalog managers delete products" on public.commerce_products for delete to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager'])));

drop policy "catalog managers manage variants" on public.commerce_product_variants;
create policy "catalog managers insert variants" on public.commerce_product_variants for insert to authenticated
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager'])));
create policy "catalog managers update variants" on public.commerce_product_variants for update to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager'])))
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager'])));
create policy "catalog managers delete variants" on public.commerce_product_variants for delete to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager'])));

drop policy "managers manage inventory locations" on public.commerce_inventory_locations;
create policy "managers insert inventory locations" on public.commerce_inventory_locations for insert to authenticated
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager'])));
create policy "managers update inventory locations" on public.commerce_inventory_locations for update to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager'])))
  with check ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager'])));
create policy "managers delete inventory locations" on public.commerce_inventory_locations for delete to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager'])));

-- Client roles cannot read or write payment webhook payload metadata.
create policy "deny client access to payment webhook events"
  on public.commerce_payment_webhook_events
  for all to anon, authenticated
  using (false)
  with check (false);

-- Cover the foreign-key columns used during deletes, joins and tenant-scoped lookups.
create index commerce_workspaces_created_by_idx on public.commerce_workspaces(created_by);
create index commerce_inventory_locations_workspace_id_idx on public.commerce_inventory_locations(workspace_id);
create index commerce_inventory_levels_variant_workspace_idx on public.commerce_inventory_levels(variant_id, workspace_id);
create index commerce_inventory_levels_location_workspace_idx on public.commerce_inventory_levels(location_id, workspace_id);
create index commerce_inventory_adjustments_actor_user_idx on public.commerce_inventory_adjustments(actor_user_id);
create index commerce_inventory_adjustments_workspace_idx on public.commerce_inventory_adjustments(workspace_id);
create index commerce_inventory_adjustments_variant_workspace_idx on public.commerce_inventory_adjustments(variant_id, workspace_id);
create index commerce_inventory_adjustments_location_workspace_idx on public.commerce_inventory_adjustments(location_id, workspace_id);
create index commerce_orders_customer_workspace_idx on public.commerce_orders(customer_id, workspace_id);
create index commerce_orders_channel_workspace_idx on public.commerce_orders(channel_id, workspace_id);
create index commerce_order_items_order_workspace_fk_idx on public.commerce_order_items(order_id, workspace_id);
create index commerce_order_items_variant_workspace_idx on public.commerce_order_items(variant_id, workspace_id);
create index commerce_order_items_location_workspace_idx on public.commerce_order_items(location_id, workspace_id);
create index commerce_payment_attempts_order_workspace_idx on public.commerce_payment_attempts(order_id, workspace_id);
create index commerce_product_variants_product_workspace_idx on public.commerce_product_variants(product_id, workspace_id);
create index commerce_audit_logs_actor_user_idx on public.commerce_audit_logs(actor_user_id);
