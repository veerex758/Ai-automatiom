-- Cashiers are point-of-sale operators, not store or inventory administrators.
-- Preserve workspace-member visibility for non-cashiers while denying these
-- administration surfaces to cashier-only memberships.
drop policy if exists "members read stores" on public.commerce_stores;
drop policy if exists "non-cashier members read stores" on public.commerce_stores;
create policy "non-cashier members read stores"
  on public.commerce_stores for select to authenticated
  using (
    (select commerce_private.is_workspace_member(workspace_id))
    and not (select commerce_private.has_workspace_role(workspace_id,array['cashier']::text[]))
  );

drop policy if exists "managers read inventory adjustments" on public.commerce_inventory_adjustments;
drop policy if exists "non-cashier members read inventory adjustments" on public.commerce_inventory_adjustments;
create policy "non-cashier members read inventory adjustments"
  on public.commerce_inventory_adjustments for select to authenticated
  using (
    (select commerce_private.is_workspace_member(workspace_id))
    and not (select commerce_private.has_workspace_role(workspace_id,array['cashier']::text[]))
  );
