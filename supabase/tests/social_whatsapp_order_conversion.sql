-- End-to-end Social WhatsApp conversation -> bank-transfer order conversion.
-- Entire test rolls back; all identities and business records are synthetic.

begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
 ('ec110000-0000-4000-8000-000000000001','authenticated','authenticated','social-order-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('ec110000-0000-4000-8000-000000000002','authenticated','authenticated','social-order-sales@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict(id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('ec100000-0000-4000-8000-000000000001','Social Order Conversion','social-order-conversion','ec110000-0000-4000-8000-000000000001','NGN');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
 ('ec100000-0000-4000-8000-000000000001','ec110000-0000-4000-8000-000000000001','owner'),
 ('ec100000-0000-4000-8000-000000000001','ec110000-0000-4000-8000-000000000002','sales_agent');

insert into public.commerce_whatsapp_integrations(
  workspace_id,waba_id,phone_number_id,display_phone_number,verified_name,
  access_token_ciphertext,access_token_iv,access_token_tag,status,connected_by
)
values(
 'ec100000-0000-4000-8000-000000000001','123456789012345','123456789012346',
 '+1 555 0100','Social Order Test','synthetic-ciphertext','synthetic-iv','synthetic-tag',
 'active','ec110000-0000-4000-8000-000000000001'
);

insert into public.commerce_social_channels(
 workspace_id,provider,provider_account_id,display_name,connection_status,connected_at,metadata
)
values(
 'ec100000-0000-4000-8000-000000000001','whatsapp_business','123456789012346',
 'Social Order Test','connected',now(),jsonb_build_object('waba_id','123456789012345')
);

insert into public.commerce_sales_channels(workspace_id,kind,display_name,status)
values('ec100000-0000-4000-8000-000000000001','whatsapp','WhatsApp Business','active');

insert into public.commerce_whatsapp_contacts(workspace_id,phone_e164,display_name,last_inbound_at,service_window_expires_at)
values('ec100000-0000-4000-8000-000000000001','+2348012345678','Social Buyer',now(),now()+interval '24 hours');

insert into public.commerce_customers(workspace_id,full_name,phone)
values('ec100000-0000-4000-8000-000000000001','Social Buyer','+2348012345678');

insert into public.commerce_social_contacts(
 workspace_id,provider,provider_contact_id,customer_id,legacy_whatsapp_contact_id,display_name,phone_e164
)
select
 'ec100000-0000-4000-8000-000000000001','whatsapp_business','+2348012345678',
 customer.id,legacy.id,'Social Buyer','+2348012345678'
from public.commerce_customers customer
join public.commerce_whatsapp_contacts legacy
  on legacy.workspace_id=customer.workspace_id and legacy.phone_e164=customer.phone
where customer.workspace_id='ec100000-0000-4000-8000-000000000001';

insert into public.commerce_social_conversations(
 workspace_id,channel_id,contact_id,provider_conversation_id,status,last_message_at
)
select 'ec100000-0000-4000-8000-000000000001',channel.id,contact.id,
 '+2348012345678','open',now()
from public.commerce_social_channels channel
join public.commerce_social_contacts contact on contact.workspace_id=channel.workspace_id
where channel.workspace_id='ec100000-0000-4000-8000-000000000001'
  and channel.provider='whatsapp_business'
  and contact.provider='whatsapp_business';

insert into public.commerce_inventory_locations(id,workspace_id,name)
values('ec150000-0000-4000-8000-000000000001','ec100000-0000-4000-8000-000000000001','Main stock room');

insert into public.commerce_products(id,workspace_id,title,status)
values
 ('ec120000-0000-4000-8000-000000000001','ec100000-0000-4000-8000-000000000001','Social Product A','active'),
 ('ec120000-0000-4000-8000-000000000002','ec100000-0000-4000-8000-000000000001','Social Product B','active');

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,cost_minor,currency)
values
 ('ec130000-0000-4000-8000-000000000001','ec100000-0000-4000-8000-000000000001','ec120000-0000-4000-8000-000000000001','SOCIAL-A-001','Default',1000,500,'NGN'),
 ('ec130000-0000-4000-8000-000000000002','ec100000-0000-4000-8000-000000000001','ec120000-0000-4000-8000-000000000002','SOCIAL-B-001','Default',500,200,'NGN');

insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values
 ('ec100000-0000-4000-8000-000000000001','ec130000-0000-4000-8000-000000000001','ec150000-0000-4000-8000-000000000001',8,0),
 ('ec100000-0000-4000-8000-000000000001','ec130000-0000-4000-8000-000000000002','ec150000-0000-4000-8000-000000000001',4,0);

set local role authenticated;
select set_config('request.jwt.claim.sub','ec110000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"ec110000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_conversation_id uuid;
  v_first jsonb;
  v_second jsonb;
  v_order_id uuid;
  v_capture_id uuid;
  v_count integer;
  v_reserved_a integer;
  v_reserved_b integer;
  v_denied boolean;
begin
  select id into v_conversation_id
  from public.commerce_social_conversations
  where workspace_id='ec100000-0000-4000-8000-000000000001'
    and provider_conversation_id='+2348012345678';

  v_first:=public.create_commerce_social_whatsapp_order_capture(
    'ec100000-0000-4000-8000-000000000001',
    v_conversation_id,
    jsonb_build_array(
      jsonb_build_object('variant_id','ec130000-0000-4000-8000-000000000001','quantity',2),
      jsonb_build_object('variant_id','ec130000-0000-4000-8000-000000000002','quantity',1)
    ),
    'ec150000-0000-4000-8000-000000000001',
    'social-wa-order-idempotency-0001'
  );
  v_order_id:=(v_first->>'order_id')::uuid;
  v_capture_id:=(v_first->>'capture_id')::uuid;
  if v_order_id is null or v_capture_id is null then
    raise exception 'Social order conversion did not return order and capture IDs';
  end if;
  if v_first->>'payment_status'<>'pending'
    or v_first->>'currency'<>'NGN'
    or (v_first->>'total_minor')::bigint<>2500 then
    raise exception 'Social order conversion did not create the expected unpaid NGN order';
  end if;

  if not exists (
    select 1 from public.commerce_orders
    where id=v_order_id
      and workspace_id='ec100000-0000-4000-8000-000000000001'
      and payment_status='pending'
      and status='pending'
      and total_minor=2500
  ) then raise exception 'Order was not left pending'; end if;

  if (select count(*) from public.commerce_payment_attempts
      where workspace_id='ec100000-0000-4000-8000-000000000001'
        and order_id=v_order_id and provider='bank_transfer' and status='pending')<>1 then
    raise exception 'Social order conversion did not create one pending bank-transfer attempt';
  end if;

  if (select count(*) from public.commerce_order_items
      where workspace_id='ec100000-0000-4000-8000-000000000001'
        and order_id=v_order_id)<>2 then
    raise exception 'Social order conversion did not preserve both cart lines';
  end if;

  select quantity_reserved into v_reserved_a
  from public.commerce_inventory_levels
  where workspace_id='ec100000-0000-4000-8000-000000000001'
    and variant_id='ec130000-0000-4000-8000-000000000001'
    and location_id='ec150000-0000-4000-8000-000000000001';
  select quantity_reserved into v_reserved_b
  from public.commerce_inventory_levels
  where workspace_id='ec100000-0000-4000-8000-000000000001'
    and variant_id='ec130000-0000-4000-8000-000000000002'
    and location_id='ec150000-0000-4000-8000-000000000001';
  if v_reserved_a<>2 or v_reserved_b<>1 then
    raise exception 'Social conversion did not reserve exactly the requested quantities';
  end if;

  if not exists (
    select 1 from public.commerce_social_order_captures
    where id=v_capture_id
      and workspace_id='ec100000-0000-4000-8000-000000000001'
      and conversation_id=v_conversation_id
      and order_id=v_order_id
      and capture_status='converted'
      and idempotency_key='social-wa-order-idempotency-0001'
      and total_minor=2500
      and currency='NGN'
      and jsonb_array_length(cart_payload)=2
  ) then raise exception 'Social capture ledger record was not persisted'; end if;

  v_second:=public.create_commerce_social_whatsapp_order_capture(
    'ec100000-0000-4000-8000-000000000001',
    v_conversation_id,
    jsonb_build_array(
      jsonb_build_object('variant_id','ec130000-0000-4000-8000-000000000001','quantity',2),
      jsonb_build_object('variant_id','ec130000-0000-4000-8000-000000000002','quantity',1)
    ),
    'ec150000-0000-4000-8000-000000000001',
    'social-wa-order-idempotency-0001'
  );
  if (v_second->>'order_id')::uuid<>v_order_id
    or (v_second->>'capture_id')::uuid<>v_capture_id then
    raise exception 'Duplicate Social conversion did not return the original order and capture';
  end if;

  select count(*) into v_count
  from public.commerce_orders
  where workspace_id='ec100000-0000-4000-8000-000000000001'
    and idempotency_key='social-wa-order-idempotency-0001';
  if v_count<>1 then raise exception 'Idempotent Social conversion created duplicate orders'; end if;
  select quantity_reserved into v_reserved_a
  from public.commerce_inventory_levels
  where workspace_id='ec100000-0000-4000-8000-000000000001'
    and variant_id='ec130000-0000-4000-8000-000000000001'
    and location_id='ec150000-0000-4000-8000-000000000001';
  if v_reserved_a<>2 then raise exception 'Idempotent Social retry reserved stock twice'; end if;

  v_denied:=false;
  begin
    perform public.create_commerce_social_whatsapp_order_capture(
      'ec100000-0000-4000-8000-000000000001',
      v_conversation_id,
      jsonb_build_array(jsonb_build_object('variant_id','ec130000-0000-4000-8000-000000000001','quantity',3)),
      'ec150000-0000-4000-8000-000000000001',
      'social-wa-order-idempotency-0001'
    );
  exception when unique_violation then v_denied:=true;
  end;
  if not v_denied then raise exception 'Social conversion allowed idempotency key reuse with a different cart'; end if;

  select count(*) into v_count
  from public.commerce_orders
  where workspace_id='ec100000-0000-4000-8000-000000000001';
  if v_count<>1 then raise exception 'Mismatched idempotency retry created another order'; end if;
end;
$$;

select set_config('request.jwt.claim.sub','ec110000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"ec110000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_denied boolean:=false;
begin
  begin
    perform public.create_commerce_social_whatsapp_order_capture(
      'ec100000-0000-4000-8000-000000000001',
      (select id from public.commerce_social_conversations
        where workspace_id='ec100000-0000-4000-8000-000000000001'
          and provider_conversation_id='+2348012345678'),
      jsonb_build_array(jsonb_build_object('variant_id','ec130000-0000-4000-8000-000000000001','quantity',1)),
      'ec150000-0000-4000-8000-000000000001',
      'sales-agent-social-order'
    );
  exception when insufficient_privilege then v_denied:=true;
  end;
  if not v_denied then raise exception 'Sales agent without orders.manage created a Social order'; end if;
end;
$$;

reset role;
rollback;
