-- Throttle billable provider address-validation/rate-quote calls.
-- Also keep the authenticated merchant RPCs invoker-scoped and the customer tracking
-- capability server-only; the order-status page uses the service-role client.

create or replace function commerce_private.consume_commerce_shipping_quote_rate_limit_internal(p_rate_limit_key text)
returns boolean language plpgsql security definer set search_path=''
as $$
declare v_attempts integer;
begin
 if p_rate_limit_key is null or p_rate_limit_key !~ '^[0-9a-f]{64}$' then
  raise exception 'Invalid shipping quote rate-limit key' using errcode='22023';
 end if;
 delete from commerce_private.guest_checkout_rate_limits where updated_at < now()-interval '2 days';
 insert into commerce_private.guest_checkout_rate_limits(rate_key,window_started_at,attempt_count,updated_at)
 values ('shipping:'||p_rate_limit_key,now(),1,now())
 on conflict(rate_key) do update
 set attempt_count=case when commerce_private.guest_checkout_rate_limits.window_started_at < now()-interval '15 minutes'
      then 1 else commerce_private.guest_checkout_rate_limits.attempt_count+1 end,
     window_started_at=case when commerce_private.guest_checkout_rate_limits.window_started_at < now()-interval '15 minutes'
      then now() else commerce_private.guest_checkout_rate_limits.window_started_at end,
     updated_at=now()
 returning attempt_count into v_attempts;
 return v_attempts <= 5;
end;
$$;
revoke all on function commerce_private.consume_commerce_shipping_quote_rate_limit_internal(text) from public,anon,authenticated;
grant execute on function commerce_private.consume_commerce_shipping_quote_rate_limit_internal(text) to service_role;

create or replace function public.consume_commerce_shipping_quote_rate_limit(p_rate_limit_key text)
returns boolean language sql security definer set search_path=''
as $$ select commerce_private.consume_commerce_shipping_quote_rate_limit_internal(p_rate_limit_key); $$;
revoke all on function public.consume_commerce_shipping_quote_rate_limit(text) from public,anon,authenticated;
grant execute on function public.consume_commerce_shipping_quote_rate_limit(text) to service_role;

create or replace function public.save_commerce_shipping_origin(
 p_workspace_id uuid,p_store_id uuid,p_contact_name text,p_phone text,p_email text,p_address_line1 text,p_address_line2 text,
 p_city text,p_region text,p_postal_code text,p_package_category_id integer,p_package_length_cm numeric,p_package_width_cm numeric,p_package_height_cm numeric
)
returns uuid language sql security invoker set search_path=''
as $$
 select commerce_private.save_shipping_origin_internal(p_workspace_id,p_store_id,p_contact_name,p_phone,p_email,p_address_line1,p_address_line2,
  p_city,p_region,p_postal_code,p_package_category_id,p_package_length_cm,p_package_width_cm,p_package_height_cm);
$$;
revoke all on function public.save_commerce_shipping_origin(uuid,uuid,text,text,text,text,text,text,text,text,integer,numeric,numeric,numeric) from public,anon;
grant execute on function public.save_commerce_shipping_origin(uuid,uuid,text,text,text,text,text,text,text,text,integer,numeric,numeric,numeric) to authenticated;

create or replace function public.request_commerce_dropship_shipment_booking(p_supplier_workspace_id uuid,p_fulfilment_id uuid)
returns boolean language sql security invoker set search_path=''
as $$ select commerce_private.request_dropship_shipment_booking_internal(p_supplier_workspace_id,p_fulfilment_id); $$;
revoke all on function public.request_commerce_dropship_shipment_booking(uuid,uuid) from public,anon;
grant execute on function public.request_commerce_dropship_shipment_booking(uuid,uuid) to authenticated;

create or replace function public.get_guest_commerce_shipment_tracking(p_public_token text)
returns jsonb language sql stable security invoker set search_path=''
as $$
 select coalesce(jsonb_agg(jsonb_build_object('status',s.status,'courier_name',s.courier_name,'tracking_reference',s.tracking_reference,
  'tracking_url',s.tracking_url,'created_at',s.created_at,'events',coalesce((select jsonb_agg(jsonb_build_object('status',e.normalized_status,
   'message',e.message,'location',e.location,'happened_at',e.happened_at) order by e.happened_at nulls last,e.received_at)
   from public.commerce_shipment_events e where e.shipment_id=s.id),'[]'::jsonb)) order by s.created_at),'[]'::jsonb)
 from public.commerce_shipments s join public.commerce_orders o on o.id=s.order_id and o.workspace_id=s.workspace_id
 where o.public_token=p_public_token and p_public_token ~ '^[0-9a-f]{32}$' and o.payment_status='paid';
$$;
revoke all on function public.get_guest_commerce_shipment_tracking(text) from public,anon,authenticated;
grant execute on function public.get_guest_commerce_shipment_tracking(text) to service_role;
