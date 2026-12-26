-- The cashier-role migration introduced a permissive policy that allowed
-- every non-cashier workspace member to read full delivery-address snapshots.
-- PostgreSQL ORs permissive policies, so this broader policy overrides the
-- owner/admin/manager boundary installed by 20261213124008.
--
-- Remove only the overbroad policy. Keep the operator policy intact; later
-- migrations may replace it with an explicit assigned-supplier authorization
-- path after that permission is implemented.

drop policy if exists "non-cashier members read order delivery addresses"
  on public.commerce_order_addresses;
