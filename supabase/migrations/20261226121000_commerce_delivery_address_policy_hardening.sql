-- Delivery addresses contain customer PII. PostgreSQL ORs permissive
-- policies together, so the operator rule must also be enforced by a
-- restrictive policy that intersects every authenticated SELECT policy.
--
-- Keep the existing permissive operator policy for authorized reads, while
-- ensuring no additional permissive policy can grant ordinary staff access.

drop policy if exists "delivery address operator boundary"
  on public.commerce_order_addresses;

create policy "delivery address operator boundary"
  on public.commerce_order_addresses
  as restrictive
  for select
  to authenticated
  using (
    (select commerce_private.has_workspace_role(
      workspace_id,
      array['owner', 'admin', 'manager']::text[]
    ))
  );
