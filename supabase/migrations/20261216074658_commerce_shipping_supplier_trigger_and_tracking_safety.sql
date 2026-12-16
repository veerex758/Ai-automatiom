-- Supplier-origin shipment release after payment and pack completion.
-- Provider events are idempotent and never downgrade terminal delivery states.

create or replace function commerce_private.activate_paid_commerce_shipments()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.payment_status='paid' and old.payment_status is distinct from 'paid' then
    update public.commerce_shipments s
    set status=case
      when s.origin_workspace_id=s.workspace_id then 'booking_pending'
      when not exists (
        select 1 from public.commerce_dropship_fulfilments f
        where f.order_id=new.id and f.reseller_workspace_id=s.workspace_id
          and f.supplier_workspace_id=s.origin_workspace_id
          and f.status not in ('packed','shipped','delivered')
      ) then 'booking_pending'
      else 'awaiting_supplier'
    end,
    next_attempt_at=case
      when s.origin_workspace_id=s.workspace_id then now()
      when not exists (
        select 1 from public.commerce_dropship_fulfilments f
        where f.order_id=new.id and f.reseller_workspace_id=s.workspace_id
          and f.supplier_workspace_id=s.origin_workspace_id
          and f.status not in ('packed','shipped','delivered')
      ) then now()
      else null
    end,
    updated_at=now()
    where s.order_id=new.id and s.status='awaiting_payment';
  end if;
  return new;
end;
$$;
drop trigger if exists zz_commerce_activate_paid_shipments on public.commerce_orders;
create trigger zz_commerce_activate_paid_shipments after update of payment_status on public.commerce_orders
for each row execute function commerce_private.activate_paid_commerce_shipments();

create or replace function commerce_private.request_dropship_shipment_booking_internal(
 p_supplier_workspace_id uuid,p_fulfilment_id uuid
)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_f public.commerce_dropship_fulfilments%rowtype; v_payment_status text;
begin
 if (select auth.uid()) is null or not commerce_private.has_workspace_role(p_supplier_workspace_id,array['owner','admin','manager']::text[]) then
  raise exception 'Only supplier operators can request shipment booking' using errcode='42501';
 end if;
 select * into v_f from public.commerce_dropship_fulfilments
 where id=p_fulfilment_id and supplier_workspace_id=p_supplier_workspace_id for update;
 if not found or v_f.status<>'packed' then raise exception 'Pack the supplier fulfilment before courier booking' using errcode='22023'; end if;
 select payment_status into v_payment_status from public.commerce_orders
 where id=v_f.order_id and workspace_id=v_f.reseller_workspace_id;
 if v_payment_status is distinct from 'paid' then return false; end if;
 if exists(
  select 1 from public.commerce_dropship_fulfilments f
  where f.order_id=v_f.order_id and f.reseller_workspace_id=v_f.reseller_workspace_id
   and f.supplier_workspace_id=p_supplier_workspace_id
   and f.status not in ('packed','shipped','delivered')
 ) then return false; end if;
 update public.commerce_shipments set status='booking_pending',next_attempt_at=now(),updated_at=now()
 where order_id=v_f.order_id and workspace_id=v_f.reseller_workspace_id
  and origin_workspace_id=p_supplier_workspace_id and status='awaiting_supplier';
 return found;
end;
$$;
revoke all on function commerce_private.request_dropship_shipment_booking_internal(uuid,uuid) from public,anon,authenticated;
grant execute on function commerce_private.request_dropship_shipment_booking_internal(uuid,uuid) to authenticated;

create or replace function commerce_private.complete_commerce_shipment_booking(
 p_shipment_id uuid,p_provider_shipment_id text,p_tracking_reference text,p_tracking_url text,
 p_courier_name text,p_provider_status text
)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_s public.commerce_shipments%rowtype; v_status text;
begin
 select * into v_s from public.commerce_shipments where id=p_shipment_id for update;
 if not found or v_s.status<>'booking' or v_s.provider_shipment_id is not null then return false; end if;
 v_status:=case lower(coalesce(p_provider_status,'')) when 'pending' then 'booked' when 'confirmed' then 'booked'
  when 'picked_up' then 'picked_up' when 'in_transit' then 'in_transit' when 'completed' then 'delivered'
  when 'cancelled' then 'cancelled' else 'exception' end;
 if p_provider_shipment_id is null or char_length(p_provider_shipment_id) not between 3 and 120
  or (p_tracking_url is not null and p_tracking_url !~ '^https://') then
  raise exception 'Provider shipment confirmation was incomplete' using errcode='22023';
 end if;
 update public.commerce_shipments set provider_shipment_id=p_provider_shipment_id,
  tracking_reference=nullif(btrim(coalesce(p_tracking_reference,'')),''),
  tracking_url=p_tracking_url,courier_name=coalesce(nullif(btrim(coalesce(p_courier_name,'')),''),courier_name),
  status=v_status,booked_at=now(),next_attempt_at=null,last_error=null,updated_at=now()
 where id=p_shipment_id;
 insert into public.commerce_shipment_events(workspace_id,origin_workspace_id,shipment_id,event_fingerprint,provider_event_id,
  provider_status,normalized_status,message,happened_at)
 values(v_s.workspace_id,v_s.origin_workspace_id,p_shipment_id,
  encode(extensions.digest(v_s.id::text||':booked:'||p_provider_shipment_id,'sha256'),'hex'),
  p_provider_shipment_id,p_provider_status,v_status,'Shipment booked with courier',now())
 on conflict(shipment_id,event_fingerprint) do nothing;
 update public.commerce_dropship_fulfilments set shipment_id=p_shipment_id,
  status=case when v_status='delivered' then 'delivered' else 'shipped' end,
  carrier=coalesce(nullif(btrim(coalesce(p_courier_name,'')),''),carrier),
  tracking_reference=nullif(btrim(coalesce(p_tracking_reference,'')),''),
  shipped_at=coalesce(shipped_at,now()),
  delivered_at=case when v_status='delivered' then coalesce(delivered_at,now()) else delivered_at end,
  updated_at=now()
 where order_id=v_s.order_id and reseller_workspace_id=v_s.workspace_id
  and supplier_workspace_id=v_s.origin_workspace_id and status='packed';
 return true;
end;
$$;
revoke all on function commerce_private.complete_commerce_shipment_booking(uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function commerce_private.complete_commerce_shipment_booking(uuid,text,text,text,text,text) to service_role;
create or replace function public.complete_commerce_shipment_booking(
 p_shipment_id uuid,p_provider_shipment_id text,p_tracking_reference text,p_tracking_url text,p_courier_name text,p_provider_status text
)
returns boolean language sql security definer set search_path='' as $$
 select commerce_private.complete_commerce_shipment_booking(p_shipment_id,p_provider_shipment_id,p_tracking_reference,p_tracking_url,p_courier_name,p_provider_status);
$$;
revoke all on function public.complete_commerce_shipment_booking(uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.complete_commerce_shipment_booking(uuid,text,text,text,text,text) to service_role;

create or replace function commerce_private.record_commerce_shipment_event(
 p_shipment_id uuid,p_event_fingerprint text,p_provider_event_id text,p_provider_status text,p_normalized_status text,
 p_location text,p_message text,p_happened_at timestamptz,p_tracking_reference text,p_tracking_url text,p_courier_name text
)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_s public.commerce_shipments%rowtype; v_current_rank integer; v_next_rank integer; v_inserted integer;
begin
 if p_event_fingerprint is null or p_event_fingerprint !~ '^[0-9a-f]{64}$'
  or p_normalized_status not in ('booked','picked_up','in_transit','out_for_delivery','delivered','delivery_failed','cancelled','exception') then
  raise exception 'Invalid shipment event' using errcode='22023';
 end if;
 select * into v_s from public.commerce_shipments where id=p_shipment_id for update;
 if not found or v_s.provider_shipment_id is null then return false; end if;
 insert into public.commerce_shipment_events(workspace_id,origin_workspace_id,shipment_id,event_fingerprint,provider_event_id,
  provider_status,normalized_status,location,message,happened_at)
 values(v_s.workspace_id,v_s.origin_workspace_id,p_shipment_id,p_event_fingerprint,p_provider_event_id,p_provider_status,
  p_normalized_status,left(p_location,180),left(p_message,500),p_happened_at)
 on conflict(shipment_id,event_fingerprint) do nothing;
 get diagnostics v_inserted = row_count;
 if v_inserted=0 then return true; end if;
 v_current_rank:=case v_s.status when 'awaiting_payment' then 0 when 'awaiting_supplier' then 0
  when 'booking_pending' then 0 when 'booking' then 0 when 'retry_scheduled' then 0
  when 'booked' then 1 when 'picked_up' then 2 when 'in_transit' then 3 when 'out_for_delivery' then 4
  when 'delivered' then 5 else -1 end;
 v_next_rank:=case p_normalized_status when 'booked' then 1 when 'picked_up' then 2 when 'in_transit' then 3
  when 'out_for_delivery' then 4 when 'delivered' then 5 else -1 end;
 if v_s.status not in ('delivered','cancelled')
  and (v_next_rank>=v_current_rank or p_normalized_status in ('delivery_failed','cancelled','exception')) then
  update public.commerce_shipments set status=p_normalized_status,
   tracking_reference=coalesce(nullif(btrim(coalesce(p_tracking_reference,'')),''),tracking_reference),
   tracking_url=coalesce(p_tracking_url,tracking_url),
   courier_name=coalesce(nullif(btrim(coalesce(p_courier_name,'')),''),courier_name),
   last_synced_at=now(),updated_at=now() where id=p_shipment_id;
 end if;
 if p_normalized_status='delivered' then
  update public.commerce_dropship_fulfilments set status='delivered',
   delivered_at=coalesce(delivered_at,now()),updated_at=now()
  where shipment_id=p_shipment_id and status='shipped';
 end if;
 return true;
end;
$$;
revoke all on function commerce_private.record_commerce_shipment_event(uuid,text,text,text,text,text,text,timestamptz,text,text,text)
 from public,anon,authenticated;
grant execute on function commerce_private.record_commerce_shipment_event(uuid,text,text,text,text,text,text,timestamptz,text,text,text)
 to service_role;
create or replace function public.record_commerce_shipment_event(
 p_shipment_id uuid,p_event_fingerprint text,p_provider_event_id text,p_provider_status text,p_normalized_status text,
 p_location text,p_message text,p_happened_at timestamptz,p_tracking_reference text,p_tracking_url text,p_courier_name text
)
returns boolean language sql security definer set search_path='' as $$
 select commerce_private.record_commerce_shipment_event(p_shipment_id,p_event_fingerprint,p_provider_event_id,p_provider_status,
  p_normalized_status,p_location,p_message,p_happened_at,p_tracking_reference,p_tracking_url,p_courier_name);
$$;
revoke all on function public.record_commerce_shipment_event(uuid,text,text,text,text,text,text,timestamptz,text,text,text) from public,anon,authenticated;
grant execute on function public.record_commerce_shipment_event(uuid,text,text,text,text,text,text,timestamptz,text,text,text) to service_role;
