-- Sales-channel metadata is visible to non-cashier workspace members.
-- Cashiers receive POS channel visibility only, and only while the POS channel is active.
begin;

drop policy if exists "members read sales channels" on public.commerce_sales_channels;
drop policy if exists "non-cashier members read sales channels" on public.commerce_sales_channels;
drop policy if exists "cashiers read active POS sales channels" on public.commerce_sales_channels;

create policy "non-cashier members read sales channels"
on public.commerce_sales_channels for select to authenticated
using (
  (select commerce_private.is_workspace_member(workspace_id))
  and not (select commerce_private.has_workspace_role(workspace_id,array['cashier']))
);

create policy "cashiers read active POS sales channels"
on public.commerce_sales_channels for select to authenticated
using (
  (select commerce_private.has_workspace_role(workspace_id,array['cashier']))
  and kind='pos' and status='active'
);

commit;
