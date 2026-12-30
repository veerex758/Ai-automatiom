-- The staged cashier role migration introduced permissive non-cashier member
-- policies. PostgreSQL ORs permissive policies, so the later orders permission
-- policy alone did not narrow access to order items and payment attempts.
drop policy if exists "non-cashier members read order items"
  on public.commerce_order_items;
drop policy if exists "non-cashier members read payment attempts"
  on public.commerce_payment_attempts;
