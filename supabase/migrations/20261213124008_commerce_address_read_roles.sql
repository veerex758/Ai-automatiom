-- Full delivery addresses are restricted to merchant workspace operators.
-- Ordinary staff are denied until explicit order/fulfilment assignment permissions
-- are implemented. Public tracking and guest address attachment remain separate.
drop policy if exists "workspace members read order delivery addresses"
  on public.commerce_order_addresses;

create policy "workspace operators read order delivery addresses"
  on public.commerce_order_addresses
  for select to authenticated
  using (
    (select commerce_private.has_workspace_role(
      workspace_id,
      array['owner', 'admin', 'manager']::text[]
    ))
  );
