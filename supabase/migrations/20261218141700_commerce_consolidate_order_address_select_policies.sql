-- Keep the two authorized address-reader paths while avoiding multiple
-- permissive SELECT policies that PostgreSQL must OR together for each row.
-- Existing behavior is preserved: workspace operators OR assigned supplier operators.

drop policy if exists "workspace operators read order delivery addresses"
  on public.commerce_order_addresses;

drop policy if exists "assigned supplier operators read dropship delivery addresses"
  on public.commerce_order_addresses;

-- The cashier-role migration introduced a broader non-cashier member policy.
-- Drop it too: the consolidated policy below intentionally limits address
-- access to owner/admin/manager operators and assigned supplier operators.
drop policy if exists "non-cashier members read order delivery addresses"
  on public.commerce_order_addresses;

create policy "authorized operators read order delivery addresses"
  on public.commerce_order_addresses
  for select to authenticated
  using (
    (select commerce_private.has_workspace_role(
      workspace_id,
      array['owner', 'admin', 'manager']::text[]
    ))
    or (select commerce_private.can_read_dropship_order_address(workspace_id, order_id))
  );
