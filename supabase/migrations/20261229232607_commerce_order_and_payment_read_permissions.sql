-- Restrict order and payment records to the roles that need them.
-- Membership-wide read policies expose customer/order and financial data to
-- ordinary staff and cashiers, bypassing Commerce's permission catalogue.
drop policy if exists "members read orders" on public.commerce_orders;
drop policy if exists "non-cashier members read orders" on public.commerce_orders;
drop policy if exists commerce_orders_permission_read on public.commerce_orders;
create policy commerce_orders_permission_read
  on public.commerce_orders for select to authenticated
  using (
    commerce_private.has_workspace_permission(workspace_id, 'orders.read')
    or commerce_private.has_workspace_permission(workspace_id, 'orders.manage')
    or commerce_private.has_workspace_permission(workspace_id, 'finance.read')
    or commerce_private.has_workspace_permission(workspace_id, 'finance.reconcile')
  );

drop policy if exists "members read order items" on public.commerce_order_items;
drop policy if exists commerce_order_items_permission_read on public.commerce_order_items;
create policy commerce_order_items_permission_read
  on public.commerce_order_items for select to authenticated
  using (
    commerce_private.has_workspace_permission(workspace_id, 'orders.read')
    or commerce_private.has_workspace_permission(workspace_id, 'orders.manage')
    or commerce_private.has_workspace_permission(workspace_id, 'finance.read')
    or commerce_private.has_workspace_permission(workspace_id, 'finance.reconcile')
  );

drop policy if exists "members read payment attempts" on public.commerce_payment_attempts;
drop policy if exists commerce_payment_attempts_finance_read on public.commerce_payment_attempts;
create policy commerce_payment_attempts_finance_read
  on public.commerce_payment_attempts for select to authenticated
  using (
    commerce_private.has_workspace_permission(workspace_id, 'finance.read')
    or commerce_private.has_workspace_permission(workspace_id, 'finance.manage')
    or commerce_private.has_workspace_permission(workspace_id, 'finance.approve')
    or commerce_private.has_workspace_permission(workspace_id, 'finance.reconcile')
  );
