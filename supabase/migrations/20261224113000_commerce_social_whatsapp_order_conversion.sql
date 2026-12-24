-- Atomic WhatsApp conversation -> unpaid Commerce order conversion.
-- The caller may only capture a verified WhatsApp conversation. Order creation,
-- inventory reservation and the Social capture row commit in one transaction.

alter table public.commerce_social_order_captures
  add column idempotency_key text
    check (idempotency_key is null or char_length(idempotency_key) between 8 and 128);

create unique index commerce_social_order_captures_idempotency_uidx
  on public.commerce_social_order_captures(workspace_id,idempotency_key)
  where idempotency_key is not null;

create or replace function public.create_commerce_social_whatsapp_order_capture(
  p_workspace_id uuid,
  p_conversation_id uuid,
  p_items jsonb,
  p_location_id uuid,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_user_id uuid := (select auth.uid());
  v_conversation record;
  v_sales_channel_id uuid;
  v_capture public.commerce_social_order_captures%rowtype;
  v_order record;
  v_order_id uuid;
  v_capture_id uuid;
  v_expected_count integer;
  v_actual_count integer;
  v_cart_payload jsonb;
  v_customer_payload jsonb;
begin
  if v_user_id is null
    or not commerce_private.has_workspace_permission(p_workspace_id,'orders.manage') then
    raise exception 'Not permitted to convert a Social Commerce conversation into an order'
      using errcode='42501';
  end if;

  if p_workspace_id is null or p_conversation_id is null or p_location_id is null
    or p_idempotency_key is null
    or char_length(p_idempotency_key) not between 8 and 128 then
    raise exception 'Invalid Social Commerce order capture details' using errcode='22023';
  end if;

  if p_items is null or jsonb_typeof(p_items)<>'array' then
    raise exception 'Cart items must be a JSON array' using errcode='22023';
  end if;
  if jsonb_array_length(p_items) not between 1 and 50 then
    raise exception 'A Social Commerce order must contain between 1 and 50 lines' using errcode='22023';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(p_items) as requested(variant_id uuid,quantity integer)
    where requested.variant_id is null or requested.quantity is null
      or requested.quantity not between 1 and 10000
  ) then
    raise exception 'Each cart line requires a valid variant and quantity' using errcode='22023';
  end if;

  -- Serialize capture retries before checking either the order or capture ledger.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_workspace_id::text || ':' || p_idempotency_key,0)
  );

  select
    c.id as conversation_id,
    c.channel_id as social_channel_id,
    c.contact_id as social_contact_id,
    c.provider_conversation_id,
    c.status as conversation_status,
    ch.provider_account_id,
    ch.metadata as channel_metadata,
    ct.customer_id,
    ct.legacy_whatsapp_contact_id,
    ct.phone_e164,
    ct.display_name,
    customer.full_name as customer_name,
    customer.phone as customer_phone
  into v_conversation
  from public.commerce_social_conversations c
  join public.commerce_social_channels ch
    on ch.id=c.channel_id and ch.workspace_id=c.workspace_id
  join public.commerce_social_contacts ct
    on ct.id=c.contact_id and ct.workspace_id=c.workspace_id
  join public.commerce_customers customer
    on customer.id=ct.customer_id and customer.workspace_id=ct.workspace_id
  join public.commerce_whatsapp_contacts legacy_contact
    on legacy_contact.id=ct.legacy_whatsapp_contact_id
    and legacy_contact.workspace_id=ct.workspace_id
  join public.commerce_whatsapp_integrations integration
    on integration.workspace_id=c.workspace_id
  where c.id=p_conversation_id
    and c.workspace_id=p_workspace_id
    and c.status<>'archived'
    and ch.provider='whatsapp_business'
    and ch.connection_status='connected'
    and integration.status='active'
    and integration.phone_number_id=ch.provider_account_id
    and integration.waba_id=ch.metadata->>'waba_id'
    and ct.provider='whatsapp_business'
    and ct.phone_e164=c.provider_conversation_id
    and legacy_contact.phone_e164=ct.phone_e164
    and customer.phone=ct.phone_e164;

  if not found then
    raise exception 'A verified WhatsApp conversation and same-workspace CRM customer are required'
      using errcode='23503';
  end if;

  select sc.id into v_sales_channel_id
  from public.commerce_sales_channels sc
  where sc.workspace_id=p_workspace_id
    and sc.kind='whatsapp'
    and sc.status='active';
  if v_sales_channel_id is null then
    raise exception 'An active WhatsApp sales channel is required' using errcode='23503';
  end if;

  if not exists (
    select 1 from public.commerce_inventory_locations location
    where location.id=p_location_id and location.workspace_id=p_workspace_id
  ) then
    raise exception 'Inventory location does not belong to this workspace' using errcode='23503';
  end if;

  select * into v_capture
  from public.commerce_social_order_captures capture
  where capture.workspace_id=p_workspace_id
    and capture.idempotency_key=p_idempotency_key
  for update;

  if found then
    if v_capture.channel_id<>v_conversation.social_channel_id
      or v_capture.contact_id<>v_conversation.social_contact_id
      or v_capture.conversation_id<>p_conversation_id
      or v_capture.order_id is null
      or v_capture.capture_status<>'converted' then
      raise exception 'Social order idempotency key was already used for a different capture'
        using errcode='23505';
    end if;
    v_order_id:=v_capture.order_id;
  else
    -- This existing Commerce routine validates catalog, customer, channel and
    -- location, locks all inventory rows in stable order, reserves stock, and
    -- creates a pending bank-transfer payment attempt. It never marks payment paid.
    v_order_id:=public.place_commerce_multi_line_order(
      p_workspace_id,
      p_items,
      p_location_id,
      v_sales_channel_id,
      v_conversation.customer_id,
      p_idempotency_key,
      'bank_transfer'
    );
  end if;

  select
    o.id,
    o.order_number,
    o.customer_id,
    o.channel_id,
    o.payment_status,
    o.currency,
    o.total_minor,
    o.status
  into v_order
  from public.commerce_orders o
  where o.id=v_order_id and o.workspace_id=p_workspace_id;

  if not found
    or v_order.customer_id<>v_conversation.customer_id
    or v_order.channel_id<>v_sales_channel_id
    or v_order.currency<>'NGN'
    or v_order.payment_status not in ('pending','paid')
    or not exists (
      select 1 from public.commerce_payment_attempts payment
      where payment.workspace_id=p_workspace_id
        and payment.order_id=v_order_id
        and payment.provider='bank_transfer'
    ) then
    raise exception 'The idempotency key belongs to an incompatible order' using errcode='23505';
  end if;

  select count(*) into v_expected_count
  from (
    select requested.variant_id
    from jsonb_to_recordset(p_items) as requested(variant_id uuid,quantity integer)
    group by requested.variant_id
  ) requested_variants;

  select count(*) into v_actual_count
  from public.commerce_order_items item
  where item.workspace_id=p_workspace_id and item.order_id=v_order_id;

  if v_actual_count<>v_expected_count
    or exists (
      select 1
      from (
        select requested.variant_id,sum(requested.quantity)::integer as quantity
        from jsonb_to_recordset(p_items) as requested(variant_id uuid,quantity integer)
        group by requested.variant_id
      ) requested
      where not exists (
        select 1 from public.commerce_order_items item
        where item.workspace_id=p_workspace_id
          and item.order_id=v_order_id
          and item.variant_id=requested.variant_id
          and item.location_id=p_location_id
          and item.quantity=requested.quantity
      )
    ) then
    raise exception 'The idempotency key belongs to a different cart or inventory location'
      using errcode='23505';
  end if;

  if v_capture.id is null then
    select coalesce(jsonb_agg(jsonb_build_object(
      'variant_id',item.variant_id,
      'location_id',item.location_id,
      'quantity',item.quantity,
      'title',item.title_snapshot,
      'sku',item.sku_snapshot,
      'unit_price_minor',item.unit_price_minor
    ) order by item.created_at,item.id),'[]'::jsonb)
    into v_cart_payload
    from public.commerce_order_items item
    where item.workspace_id=p_workspace_id and item.order_id=v_order_id;

    v_customer_payload:=jsonb_build_object(
      'customer_id',v_conversation.customer_id,
      'full_name',v_conversation.customer_name,
      'phone',v_conversation.phone_e164
    );

    insert into public.commerce_social_order_captures(
      workspace_id,channel_id,contact_id,conversation_id,order_id,
      capture_status,customer_payload,cart_payload,currency,total_minor,
      created_by,converted_at,idempotency_key
    )
    values(
      p_workspace_id,v_conversation.social_channel_id,v_conversation.social_contact_id,
      p_conversation_id,v_order_id,'converted',v_customer_payload,v_cart_payload,
      v_order.currency::text,v_order.total_minor,v_user_id,now(),p_idempotency_key
    )
    returning id into v_capture_id;

    insert into public.commerce_audit_logs(
      workspace_id,actor_user_id,action,entity_type,entity_id,metadata
    )
    values(
      p_workspace_id,v_user_id,'social.whatsapp_order_captured','social_order_capture',v_capture_id,
      jsonb_build_object(
        'conversation_id',p_conversation_id,
        'order_id',v_order_id,
        'order_number',v_order.order_number,
        'payment_provider','bank_transfer',
        'payment_status',v_order.payment_status,
        'total_minor',v_order.total_minor
      )
    );
  else
    v_capture_id:=v_capture.id;
  end if;

  return jsonb_build_object(
    'capture_id',v_capture_id,
    'order_id',v_order_id,
    'order_number',v_order.order_number,
    'payment_status',v_order.payment_status,
    'currency',v_order.currency,
    'total_minor',v_order.total_minor
  );
end;
$function$;

revoke all on function public.create_commerce_social_whatsapp_order_capture(uuid,uuid,jsonb,uuid,text)
  from public,anon,service_role;
grant execute on function public.create_commerce_social_whatsapp_order_capture(uuid,uuid,jsonb,uuid,text)
  to authenticated;

comment on column public.commerce_social_order_captures.idempotency_key is
  'Per-workspace idempotency key for a transactional Social Commerce order conversion.';
comment on function public.create_commerce_social_whatsapp_order_capture(uuid,uuid,jsonb,uuid,text) is
  'Converts a verified WhatsApp conversation into an unpaid bank-transfer order with atomic stock reservation and an idempotent Social capture record.';
