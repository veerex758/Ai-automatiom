-- Cash POS must record actual tender and change in the same transaction as the sale.
alter table public.commerce_payment_attempts
  add column cash_tendered_minor bigint,
  add column cash_change_minor bigint,
  add constraint commerce_payment_attempts_cash_tender_check
    check (
      (cash_tendered_minor is null and cash_change_minor is null)
      or (
        cash_tendered_minor is not null
        and cash_change_minor is not null
        and provider = 'cash'
        and status = 'succeeded'
        and cash_tendered_minor >= amount_minor
        and cash_change_minor = cash_tendered_minor - amount_minor
      )
    );

-- Keep the legacy multi-line RPC for bank transfer/provider checkout only.
-- Cash must use the tender-capturing wrapper below.
create or replace function public.place_commerce_multi_line_order(
  p_workspace_id uuid,
  p_items jsonb,
  p_location_id uuid,
  p_channel_id uuid,
  p_customer_id uuid,
  p_idempotency_key text,
  p_payment_provider text
)
returns uuid
language plpgsql
set search_path = ''
as $$
begin
  if p_payment_provider = 'cash' then
    raise exception 'Cash POS orders must use cash tender capture' using errcode = '22023';
  end if;

  return commerce_private.place_commerce_multi_line_order_internal(
    p_workspace_id, p_items, p_location_id, p_channel_id, p_customer_id, p_idempotency_key, p_payment_provider
  );
end;
$$;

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

  -- Order creation, stock reservation and payment-attempt creation happen
  -- in the same transaction as recording the received cash and change.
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

revoke all on function public.place_commerce_multi_line_order_with_cash_tender(uuid,jsonb,uuid,uuid,uuid,text,bigint) from public, anon;
grant execute on function public.place_commerce_multi_line_order_with_cash_tender(uuid,jsonb,uuid,uuid,uuid,text,bigint) to authenticated;
