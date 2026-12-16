-- Keep the PostgREST-exposed RPC as SECURITY INVOKER.
-- Privileged work remains in the private, role-checking implementation.
create or replace function commerce_private.place_commerce_multi_line_order_with_cash_tender_internal(
  p_workspace_id uuid,
  p_items jsonb,
  p_location_id uuid,
  p_channel_id uuid,
  p_customer_id uuid,
  p_idempotency_key text,
  p_cash_tendered_minor bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_order_id uuid;
  v_payment_attempt_id uuid;
  v_amount_minor bigint;
  v_existing_tender bigint;
begin
  if v_user_id is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']) then
    raise exception 'Not permitted to record a POS cash sale in this workspace' using errcode = '42501';
  end if;

  if p_cash_tendered_minor is null or p_cash_tendered_minor < 0 then
    raise exception 'Cash tender amount is invalid' using errcode = '22023';
  end if;

  v_order_id := commerce_private.place_commerce_multi_line_order_internal(
    p_workspace_id, p_items, p_location_id, p_channel_id, p_customer_id,
    p_idempotency_key, 'cash'
  );

  select pa.id, pa.amount_minor, pa.cash_tendered_minor
    into v_payment_attempt_id, v_amount_minor, v_existing_tender
  from public.commerce_payment_attempts pa
  where pa.workspace_id = p_workspace_id
    and pa.order_id = v_order_id
    and pa.provider = 'cash'
  order by pa.created_at desc
  limit 1
  for update;

  if v_payment_attempt_id is null then
    raise exception 'Cash payment attempt was not created' using errcode = '23503';
  end if;

  if p_cash_tendered_minor < v_amount_minor then
    raise exception 'Cash tender amount is below the server-calculated order total' using errcode = '23514';
  end if;

  if v_existing_tender is null then
    update public.commerce_payment_attempts
    set cash_tendered_minor = p_cash_tendered_minor,
        cash_change_minor = p_cash_tendered_minor - v_amount_minor
    where id = v_payment_attempt_id;

    insert into public.commerce_audit_logs(
      workspace_id, actor_user_id, action, entity_type, entity_id, metadata
    )
    values (
      p_workspace_id, v_user_id, 'pos.cash_tender_recorded', 'payment_attempt', v_payment_attempt_id,
      jsonb_build_object(
        'order_id', v_order_id,
        'amount_minor', v_amount_minor,
        'cash_tendered_minor', p_cash_tendered_minor,
        'cash_change_minor', p_cash_tendered_minor - v_amount_minor
      )
    );
  elsif v_existing_tender <> p_cash_tendered_minor then
    raise exception 'Cash tender conflicts with the original idempotent POS request' using errcode = '23505';
  end if;

  return v_order_id;
end;
$$;

revoke all on function commerce_private.place_commerce_multi_line_order_with_cash_tender_internal(uuid,jsonb,uuid,uuid,uuid,text,bigint) from public, anon;
grant execute on function commerce_private.place_commerce_multi_line_order_with_cash_tender_internal(uuid,jsonb,uuid,uuid,uuid,text,bigint) to authenticated;

create or replace function public.place_commerce_multi_line_order_with_cash_tender(
  p_workspace_id uuid,
  p_items jsonb,
  p_location_id uuid,
  p_channel_id uuid,
  p_customer_id uuid,
  p_idempotency_key text,
  p_cash_tendered_minor bigint
)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select commerce_private.place_commerce_multi_line_order_with_cash_tender_internal(
    p_workspace_id, p_items, p_location_id, p_channel_id, p_customer_id,
    p_idempotency_key, p_cash_tendered_minor
  );
$$;

revoke all on function public.place_commerce_multi_line_order_with_cash_tender(uuid,jsonb,uuid,uuid,uuid,text,bigint) from public, anon;
grant execute on function public.place_commerce_multi_line_order_with_cash_tender(uuid,jsonb,uuid,uuid,uuid,text,bigint) to authenticated;
