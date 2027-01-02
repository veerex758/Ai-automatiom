-- Prevent browser roles from invoking the server-only guest-order creation RPCs.
-- Keep public status lookup available through its opaque, high-entropy token.
-- Restrict workspace membership directory reads to operators and self rows.
begin;

revoke all on function public.create_guest_commerce_order(
  text,text,text,text,text,jsonb,text,text,text,text
) from public, anon, authenticated;
grant execute on function public.create_guest_commerce_order(
  text,text,text,text,text,jsonb,text,text,text,text
) to service_role;

revoke all on function public.create_guest_commerce_order(
  text,text,text,text,text,jsonb,text,text,text,text,text
) from public, anon, authenticated;
grant execute on function public.create_guest_commerce_order(
  text,text,text,text,text,jsonb,text,text,text,text,text
) to service_role;

revoke all on function public.create_guest_commerce_order_with_shipping_quote_v2(
  text,text,text,text,text,jsonb,text,text,text,text,uuid,text,text,text,text,text
) from public, anon, authenticated;
grant execute on function public.create_guest_commerce_order_with_shipping_quote_v2(
  text,text,text,text,text,jsonb,text,text,text,text,uuid,text,text,text,text,text
) to service_role;

drop policy if exists "members read workspace memberships" on public.commerce_workspace_members;
drop policy if exists "operators read workspace memberships" on public.commerce_workspace_members;
create policy "operators read workspace memberships"
on public.commerce_workspace_members for select to authenticated
using (
  (select commerce_private.has_workspace_role(workspace_id,array['owner','admin','manager']))
  or user_id=(select auth.uid())
);

commit;
