
create or replace function commerce_private.update_commerce_order_status_internal(
  p_workspace_id uuid,
  p_order_id uuid,
  p_new_status text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_current_status text;
  v_payment_status text;
  v_item record;
begin
  if v_user_id is null or not commerce_private.has_workspace_role(p_workspace_id, array['owner', 'admin', 'manager', 'staff']) then
    raise exception 'Not permitted to update this order' using errcode = '42501';
  end if;
  if p_new_status is null or p_new_status not in ('confirmed', 'processing', 'fulfilled', 'cancelled') then
    raise exception 'Invalid order status' using errcode = '22023';
  end if;

  select o.status, o.payment_status
  into v_current_status, v_payment_status
  from public.commerce_orders o
  where o.id = p_order_id and o.workspace_id = p_workspace_id
  for update;

  if not found then raise exception 'Order not found' using errcode = '23503'; end if;

  if not (
    (v_current_status = 'pending' and p_new_status in ('confirmed', 'cancelled'))
    or (v_current_status = 'confirmed' and p_new_status in ('processing', 'cancelled'))
    or (v_current_status = 'processing' and p_new_status in ('fulfilled', 'cancelled'))
  ) then
    raise exception 'Invalid order status transition' using errcode = '22023';
  end if;

  if p_new_status = 'fulfilled' and v_payment_status <> 'paid' then
    raise exception 'Only paid orders can be fulfilled' using errcode = '23514';
  end if;

  if p_new_status = 'cancelled' and v_payment_status in ('paid', 'refunded') then
    raise exception 'Paid orders must be refunded through the payment provider before cancellation' using errcode = '23514';
  end if;

  for v_item in
    select oi.variant_id, oi.location_id, oi.quantity
    from public.commerce_order_items oi
    where oi.workspace_id = p_workspace_id and oi.order_id = p_order_id
  loop
    if p_new_status = 'fulfilled' then
      update public.commerce_inventory_levels
      set quantity_on_hand = quantity_on_hand - v_item.quantity,
          quantity_reserved = quantity_reserved - v_item.quantity,
          updated_at = now()
      where workspace_id = p_workspace_id
        and variant_id = v_item.variant_id
        and location_id = v_item.location_id
        and quantity_reserved >= v_item.quantity
        and quantity_on_hand >= v_item.quantity;
      if not found then raise exception 'Reserved stock could not be fulfilled' using errcode = '23514'; end if;
    elsif p_new_status = 'cancelled' then
      update public.commerce_inventory_levels
      set quantity_reserved = quantity_reserved - v_item.quantity,
          updated_at = now()
      where workspace_id = p_workspace_id
        and variant_id = v_item.variant_id
        and location_id = v_item.location_id
        and quantity_reserved >= v_item.quantity;
      if not found then raise exception 'Reserved stock could not be released' using errcode = '23514'; end if;
    end if;
  end loop;

  update public.commerce_orders
  set status = p_new_status, updated_at = now()
  where id = p_order_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, v_user_id, 'order.status_changed', 'order', p_order_id,
          jsonb_build_object('from', v_current_status, 'to', p_new_status));
end;
$$;

create or replace function commerce_private.create_commerce_payment_retry_internal(
  p_workspace_id uuid,
  p_order_id uuid,
  p_provider text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempt_id uuid;
  v_amount_minor bigint;
  v_currency char(3);
  v_order_status text;
  v_payment_status text;
begin
  if (select auth.uid()) is null or not commerce_private.is_workspace_member(p_workspace_id) then
    raise exception 'Not permitted to retry a payment for this workspace' using errcode = '42501';
  end if;
  if p_provider is null or p_provider not in ('paystack','flutterwave') then
    raise exception 'Only supported online providers can be retried' using errcode = '22023';
  end if;

  select o.total_minor, o.currency, o.status, o.payment_status
  into v_amount_minor, v_currency, v_order_status, v_payment_status
  from public.commerce_orders o
  where o.id = p_order_id and o.workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'Order not found' using errcode = '23503'; end if;
  if v_order_status in ('cancelled','fulfilled') or v_payment_status in ('paid','refunded') then
    raise exception 'This order is not eligible for another payment attempt' using errcode = '23514';
  end if;

  if exists (
    select 1 from public.commerce_payment_attempts pa
    where pa.workspace_id = p_workspace_id and pa.order_id = p_order_id and pa.status = 'pending'
  ) then
    raise exception 'A payment attempt is already pending for this order' using errcode = '55000';
  end if;

  insert into public.commerce_payment_attempts(workspace_id, order_id, provider, amount_minor, currency, status)
  values (p_workspace_id, p_order_id, p_provider, v_amount_minor, v_currency, 'pending')
  returning id into v_attempt_id;

  update public.commerce_orders set payment_status = 'pending', updated_at = now()
  where id = p_order_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, (select auth.uid()), 'payment.retry_created', 'payment_attempt', v_attempt_id,
    jsonb_build_object('provider', p_provider, 'order_id', p_order_id));

  return v_attempt_id;
end;
$$;
