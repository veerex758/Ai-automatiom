-- Keep retry-created payment attempts bound to the configured gateway environment.
create or replace function commerce_private.create_guest_commerce_payment_retry(
  p_public_token text,
  p_provider text,
  p_rate_limit_key text,
  p_payment_reference text,
  p_provider_environment text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order_id uuid;
  v_workspace_id uuid;
  v_order_status text;
  v_payment_status text;
  v_order_number text;
  v_total_minor bigint;
  v_currency char(3);
  v_customer_email text;
  v_customer_name text;
  v_customer_phone text;
  v_existing_attempt_id uuid;
  v_existing_environment text;
  v_attempt_id uuid;
  v_rate_window timestamptz;
  v_rate_attempts integer;
begin
  if p_public_token is null or p_public_token !~ '^[0-9a-f]{32}$'
    or p_provider is null or p_provider not in ('paystack','flutterwave')
    or p_rate_limit_key is null or p_rate_limit_key !~ '^[0-9a-f]{64}$'
    or p_payment_reference is null or p_payment_reference !~ '^commerce[-_][0-9a-f]{32}$'
    or p_provider_environment is null or p_provider_environment not in ('sandbox','production') then
    raise exception 'Invalid payment retry request' using errcode = '22023';
  end if;

  select o.id, o.workspace_id, o.status, o.payment_status, o.order_number,
    o.total_minor, o.currency, c.email, c.full_name, c.phone
  into v_order_id, v_workspace_id, v_order_status, v_payment_status, v_order_number,
    v_total_minor, v_currency, v_customer_email, v_customer_name, v_customer_phone
  from public.commerce_orders o
  join public.commerce_customers c on c.id=o.customer_id and c.workspace_id=o.workspace_id
  where o.public_token=p_public_token
  for update of o;

  if not found then return jsonb_build_object('error','not_found'); end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_order_id::text || ':guest-payment-retry',0)
  );

  select pa.id, pa.provider_environment
  into v_existing_attempt_id, v_existing_environment
  from public.commerce_payment_attempts pa
  where pa.workspace_id=v_workspace_id and pa.order_id=v_order_id and pa.status='pending'
  order by pa.created_at desc limit 1 for update;

  if v_existing_attempt_id is not null then
    if v_existing_environment is distinct from p_provider_environment then
      return jsonb_build_object('error','payment_environment_mismatch');
    end if;
    return jsonb_build_object(
      'existing',true,'order_id',v_order_id,'order_number',v_order_number,
      'public_token',p_public_token,'payment_attempt_id',v_existing_attempt_id,
      'provider_environment',v_existing_environment
    );
  end if;

  if v_order_status <> 'pending' or v_payment_status <> 'failed' then
    return jsonb_build_object('error','not_retryable');
  end if;

  if exists (
    select 1 from public.commerce_order_items oi
    left join public.commerce_inventory_levels il
      on il.workspace_id=oi.workspace_id and il.variant_id=oi.variant_id and il.location_id=oi.location_id
    where oi.workspace_id=v_workspace_id and oi.order_id=v_order_id
      and (il.id is null or il.quantity_reserved < oi.quantity)
  ) then return jsonb_build_object('error','stock_reservation_missing'); end if;

  delete from commerce_private.guest_checkout_rate_limits
  where updated_at < now()-interval '2 days';

  insert into commerce_private.guest_checkout_rate_limits(rate_key,window_started_at,attempt_count,updated_at)
  values(p_rate_limit_key,now(),1,now())
  on conflict(rate_key) do update
  set attempt_count=case
        when commerce_private.guest_checkout_rate_limits.window_started_at < now()-interval '15 minutes' then 1
        else commerce_private.guest_checkout_rate_limits.attempt_count+1 end,
      window_started_at=case
        when commerce_private.guest_checkout_rate_limits.window_started_at < now()-interval '15 minutes' then now()
        else commerce_private.guest_checkout_rate_limits.window_started_at end,
      updated_at=now()
  returning window_started_at,attempt_count into v_rate_window,v_rate_attempts;

  if v_rate_attempts > 10 then return jsonb_build_object('error','rate_limited'); end if;

  insert into public.commerce_payment_attempts(
    workspace_id,order_id,provider,provider_reference,amount_minor,currency,status,provider_environment
  ) values (
    v_workspace_id,v_order_id,p_provider,p_payment_reference,v_total_minor,v_currency,'pending',p_provider_environment
  ) returning id into v_attempt_id;

  update public.commerce_orders set payment_status='pending',updated_at=now()
  where id=v_order_id and workspace_id=v_workspace_id;

  insert into public.commerce_audit_logs(workspace_id,action,entity_type,entity_id,metadata)
  values(v_workspace_id,'guest_payment.retry_created','payment_attempt',v_attempt_id,
    jsonb_build_object('provider',p_provider,'order_number',v_order_number,'provider_environment',p_provider_environment));

  return jsonb_build_object(
    'existing',false,'order_id',v_order_id,'order_number',v_order_number,
    'public_token',p_public_token,'payment_attempt_id',v_attempt_id,
    'provider_reference',p_payment_reference,'amount_minor',v_total_minor,
    'currency',v_currency,'customer_email',v_customer_email,
    'customer_name',v_customer_name,'customer_phone',v_customer_phone,
    'provider_environment',p_provider_environment
  );
end;
$function$;

revoke all on function commerce_private.create_guest_commerce_payment_retry(text,text,text,text,text) from public, anon, authenticated;
grant execute on function commerce_private.create_guest_commerce_payment_retry(text,text,text,text,text) to service_role;

drop function if exists public.create_guest_commerce_payment_retry(text,text,text,text);
create or replace function public.create_guest_commerce_payment_retry(
  p_public_token text,
  p_provider text,
  p_rate_limit_key text,
  p_payment_reference text,
  p_provider_environment text
)
returns jsonb
language sql
set search_path = ''
as $function$
  select commerce_private.create_guest_commerce_payment_retry(
    p_public_token,p_provider,p_rate_limit_key,p_payment_reference,p_provider_environment
  );
$function$;

revoke all on function public.create_guest_commerce_payment_retry(text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.create_guest_commerce_payment_retry(text,text,text,text,text) to service_role;
