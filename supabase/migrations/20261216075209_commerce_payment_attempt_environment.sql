-- Record the environment in which each online payment attempt was created.
-- Preview and Production share the same database, so the worker must select a
-- gateway verification key based on the attempt, not the runtime environment.

alter table public.commerce_payment_attempts
  add column if not exists provider_environment text not null default 'unknown';
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname='commerce_payment_attempts_provider_environment_check'
      and conrelid='public.commerce_payment_attempts'::regclass
  ) then
    alter table public.commerce_payment_attempts
      add constraint commerce_payment_attempts_provider_environment_check
      check (provider_environment in ('sandbox','production','unknown')) not valid;
  end if;
end;
$$;

create or replace function public.create_guest_commerce_order_with_shipping_quote_v2(
 p_workspace_slug text,p_store_slug text,p_customer_name text,p_customer_email text,p_customer_phone text,p_items jsonb,
 p_idempotency_key text,p_rate_limit_key text,p_payment_provider text,p_payment_reference text,p_shipping_quote_id uuid,
 p_cart_fingerprint text,p_destination_fingerprint text,p_selected_courier_id text,p_selected_service_code text,
 p_provider_environment text
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_order jsonb; v_attempt public.commerce_payment_attempts%rowtype; v_attempt_id uuid;
begin
 if p_provider_environment not in ('sandbox','production') then
  raise exception 'A valid payment environment is required' using errcode='22023';
 end if;
 v_order:=public.create_guest_commerce_order_with_shipping_quote(
  p_workspace_slug,p_store_slug,p_customer_name,p_customer_email,p_customer_phone,p_items,p_idempotency_key,
  p_rate_limit_key,p_payment_provider,p_payment_reference,p_shipping_quote_id,p_cart_fingerprint,
  p_destination_fingerprint,p_selected_courier_id,p_selected_service_code
 );
 if v_order is null or v_order ? 'error' then return coalesce(v_order,jsonb_build_object('error','shipping_order_unavailable')); end if;
 v_attempt_id:=nullif(v_order->>'payment_attempt_id','')::uuid;
 if v_attempt_id is null then raise exception 'Payment attempt could not be resolved' using errcode='55000'; end if;
 select * into v_attempt from public.commerce_payment_attempts where id=v_attempt_id for update;
 if not found then raise exception 'Payment attempt could not be loaded' using errcode='55000'; end if;
 if coalesce((v_order->>'existing')::boolean,false) then
  if v_attempt.provider_environment not in (p_provider_environment,'unknown') then
   return jsonb_build_object('error','payment_environment_mismatch');
  end if;
  if v_attempt.provider_environment='unknown' then
   update public.commerce_payment_attempts set provider_environment=p_provider_environment
   where id=v_attempt_id and status='pending';
  end if;
 else
  update public.commerce_payment_attempts set provider_environment=p_provider_environment
  where id=v_attempt_id and status='pending';
  if not found then raise exception 'Payment environment could not be attached to the new attempt' using errcode='55000'; end if;
 end if;
 return v_order || jsonb_build_object('provider_environment',p_provider_environment);
end;
$$;
revoke all on function public.create_guest_commerce_order_with_shipping_quote_v2(text,text,text,text,text,jsonb,text,text,text,text,uuid,text,text,text,text,text)
 from public,anon,authenticated;
grant execute on function public.create_guest_commerce_order_with_shipping_quote_v2(text,text,text,text,text,jsonb,text,text,text,text,uuid,text,text,text,text,text)
 to service_role;
