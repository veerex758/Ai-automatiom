
create or replace function commerce_private.fail_commerce_payment_initialization_internal(
  p_workspace_id uuid,
  p_order_id uuid,
  p_provider text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_attempt_id uuid;
begin
  if v_user_id is null or not commerce_private.is_workspace_member(p_workspace_id) then
    raise exception 'Not permitted to update a payment attempt in this workspace' using errcode = '42501';
  end if;

  if p_provider is null or p_provider not in ('paystack', 'flutterwave') then
    raise exception 'Unsupported payment provider' using errcode = '22023';
  end if;

  select pa.id
  into v_attempt_id
  from public.commerce_payment_attempts pa
  where pa.workspace_id = p_workspace_id
    and pa.order_id = p_order_id
    and pa.provider = p_provider
    and pa.status = 'pending'
    and pa.provider_reference is not null
  order by pa.created_at desc
  limit 1
  for update;

  if v_attempt_id is null then
    return false;
  end if;

  update public.commerce_payment_attempts
  set status = 'failed'
  where id = v_attempt_id
    and workspace_id = p_workspace_id;

  update public.commerce_orders
  set payment_status = 'failed',
      updated_at = now()
  where id = p_order_id
    and workspace_id = p_workspace_id
    and payment_status <> 'paid';

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  )
  values (
    p_workspace_id,
    v_user_id,
    'payment.initialization_failed',
    'payment_attempt',
    v_attempt_id,
    jsonb_build_object('provider', p_provider, 'order_id', p_order_id)
  );

  return true;
end;
$$;

revoke all on function commerce_private.fail_commerce_payment_initialization_internal(uuid, uuid, text)
  from public, anon;
grant execute on function commerce_private.fail_commerce_payment_initialization_internal(uuid, uuid, text)
  to authenticated;

create or replace function public.fail_commerce_payment_initialization(
  p_workspace_id uuid,
  p_order_id uuid,
  p_provider text
)
returns boolean
language sql
set search_path = ''
as $$
  select commerce_private.fail_commerce_payment_initialization_internal(
    p_workspace_id, p_order_id, p_provider
  );
$$;

revoke all on function public.fail_commerce_payment_initialization(uuid, uuid, text)
  from public, anon;
grant execute on function public.fail_commerce_payment_initialization(uuid, uuid, text)
  to authenticated;
