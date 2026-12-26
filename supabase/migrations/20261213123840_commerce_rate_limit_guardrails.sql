
create index if not exists commerce_orders_store_workspace_idx
  on public.commerce_orders(store_id, workspace_id);

drop policy if exists "deny guest checkout rate limit client access"
  on commerce_private.guest_checkout_rate_limits;

create policy "deny guest checkout rate limit client access"
  on commerce_private.guest_checkout_rate_limits
  for all to anon, authenticated, service_role
  using (false)
  with check (false);
