-- Apply explicit least-privilege ACLs after the feature migration chain.
-- RLS remains enabled; these revokes also remove direct PUBLIC/anon grants
-- that would otherwise allow anonymous roles to query sensitive tables/RPCs.
begin;

revoke all on table
  public.commerce_orders,
  public.commerce_customers,
  public.commerce_store_delivery_rates,
  public.commerce_order_addresses
from public, anon;

revoke all on function public.attach_guest_commerce_delivery_address(uuid,text,jsonb)
  from public, anon, authenticated;
grant execute on function public.attach_guest_commerce_delivery_address(uuid,text,jsonb)
  to service_role;

revoke all on function public.save_commerce_store_delivery_rate(uuid,uuid,text,bigint,integer,integer,boolean)
  from public, anon;
grant execute on function public.save_commerce_store_delivery_rate(uuid,uuid,text,bigint,integer,integer,boolean)
  to authenticated, service_role;

revoke all on function public.get_commerce_store_delivery_rates(text,text)
  from public;
grant execute on function public.get_commerce_store_delivery_rates(text,text)
  to anon, authenticated, service_role;

commit;
