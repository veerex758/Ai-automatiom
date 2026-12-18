-- A bank transfer is never considered paid because a customer supplied a screenshot or claimed to have sent funds.
-- An authorized merchant operator must match the incoming credit in the bank's own app or statement.
create or replace function commerce_private.confirm_commerce_bank_transfer_payment_internal(
  p_workspace_id uuid,
  p_order_id uuid,
  p_payment_attempt_id uuid,
  p_bank_reference text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_order public.commerce_orders%rowtype;
  v_attempt public.commerce_payment_attempts%rowtype;
  v_reference text := btrim(coalesce(p_bank_reference, ''));
begin
  if v_actor is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']) then
    raise exception 'Not permitted to confirm bank transfers' using errcode = '42501';
  end if;

  if p_workspace_id is null or p_order_id is null or p_payment_attempt_id is null
    or char_length(v_reference) not between 6 and 180
    or v_reference !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{5,179}$' then
    raise exception 'Invalid bank transfer confirmation' using errcode = '22023';
  end if;

  select o.* into v_order
  from public.commerce_orders o
  where o.id = p_order_id and o.workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'Order not found in this workspace' using errcode = 'P0002';
  end if;

  select pa.* into v_attempt
  from public.commerce_payment_attempts pa
  where pa.id = p_payment_attempt_id
    and pa.order_id = p_order_id
    and pa.workspace_id = p_workspace_id
  for update;
  if not found then
    raise exception 'Bank transfer attempt not found for this order' using errcode = 'P0002';
  end if;

  -- A repeated submission for the same already-confirmed bank credit is safe and idempotent.
  if v_order.payment_status = 'paid' and v_attempt.provider = 'bank_transfer'
    and v_attempt.status = 'succeeded' and v_attempt.provider_reference = v_reference then
    return true;
  end if;

  if v_order.status = 'cancelled' or v_order.payment_status <> 'pending'
    or v_attempt.provider <> 'bank_transfer' or v_attempt.status <> 'pending' then
    raise exception 'Order is not awaiting this bank transfer' using errcode = '23514';
  end if;

  if v_order.total_minor <= 0 or v_attempt.amount_minor <> v_order.total_minor
    or upper(btrim(v_attempt.currency::text)) <> upper(btrim(v_order.currency::text)) then
    raise exception 'Bank transfer amount or currency does not match the order' using errcode = '23514';
  end if;

  -- The existing provider/reference uniqueness index also prevents one bank reference
  -- from being used to settle a different order.
  update public.commerce_payment_attempts
  set provider_reference = v_reference,
      status = 'succeeded',
      verified_at = now()
  where id = p_payment_attempt_id and workspace_id = p_workspace_id;

  update public.commerce_orders
  set payment_status = 'paid', updated_at = now()
  where id = p_order_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (
    p_workspace_id,
    v_actor,
    'payment.bank_transfer_confirmed',
    'payment_attempt',
    p_payment_attempt_id,
    jsonb_build_object('order_id', p_order_id, 'amount_minor', v_attempt.amount_minor, 'currency', v_attempt.currency)
  );

  return true;
exception
  when unique_violation then
    raise exception 'Bank transaction reference has already been recorded' using errcode = '23505';
end;
$$;

revoke all on function commerce_private.confirm_commerce_bank_transfer_payment_internal(uuid,uuid,uuid,text)
  from public, anon;
grant execute on function commerce_private.confirm_commerce_bank_transfer_payment_internal(uuid,uuid,uuid,text) to authenticated;

create or replace function public.confirm_commerce_bank_transfer_payment(
  p_workspace_id uuid,
  p_order_id uuid,
  p_payment_attempt_id uuid,
  p_bank_reference text
)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  select commerce_private.confirm_commerce_bank_transfer_payment_internal(
    p_workspace_id, p_order_id, p_payment_attempt_id, p_bank_reference
  );
$$;

revoke all on function public.confirm_commerce_bank_transfer_payment(uuid,uuid,uuid,text) from public, anon;
grant execute on function public.confirm_commerce_bank_transfer_payment(uuid,uuid,uuid,text) to authenticated;
