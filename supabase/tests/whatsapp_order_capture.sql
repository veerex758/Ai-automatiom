begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('f6600000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-whatsapp-test@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('f6600000-0000-4000-8000-000000000101','WhatsApp Capture Test','whatsapp-capture-test','f6600000-0000-4000-8000-000000000001','NGN');
insert into public.commerce_workspace_members(workspace_id,user_id,role)
values ('f6600000-0000-4000-8000-000000000101','f6600000-0000-4000-8000-000000000001','owner');
insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values ('f6600000-0000-4000-8000-000000000301','f6600000-0000-4000-8000-000000000101','whatsapp','WhatsApp','active');
insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('f6600000-0000-4000-8000-000000000401','f6600000-0000-4000-8000-000000000101','Main');
insert into public.commerce_products(id,workspace_id,title,status)
values ('f6600000-0000-4000-8000-000000000501','f6600000-0000-4000-8000-000000000101','WhatsApp product','active');
insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values ('f6600000-0000-4000-8000-000000000601','f6600000-0000-4000-8000-000000000101',
'f6600000-0000-4000-8000-000000000501','WA-001','Default',2500,'NGN');
insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values ('f6600000-0000-4000-8000-000000000101','f6600000-0000-4000-8000-000000000601',
'f6600000-0000-4000-8000-000000000401',5,0);

set local role authenticated;
select set_config('request.jwt.claim.sub','f6600000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"f6600000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_customer_one uuid;
  v_customer_two uuid;
  v_order_one uuid;
  v_order_two uuid;
  v_customer_count integer;
  v_reserved integer;
begin
  begin
    perform public.get_or_create_commerce_customer(
      'f6600000-0000-4000-8000-000000000102','Other workspace','outsider@example.invalid','+2348099999999'
    );
    raise exception 'Cross-workspace customer creation should be denied';
  exception when insufficient_privilege then
    null;
  end;

  v_customer_one := public.get_or_create_commerce_customer(
    'f6600000-0000-4000-8000-000000000101','First name','buyer@example.invalid','+2348012345678'
  );
  v_customer_two := public.get_or_create_commerce_customer(
    'f6600000-0000-4000-8000-000000000101','Updated name',null,'+2348012345678'
  );
  if v_customer_one <> v_customer_two then raise exception 'Repeated WhatsApp number created a duplicate customer'; end if;

  select count(*) into v_customer_count from public.commerce_customers
  where workspace_id='f6600000-0000-4000-8000-000000000101' and phone='+2348012345678';
  if v_customer_count <> 1 then raise exception 'Expected exactly one phone-matched customer'; end if;

  v_order_one := public.place_commerce_order(
    'f6600000-0000-4000-8000-000000000101','f6600000-0000-4000-8000-000000000601',
    'f6600000-0000-4000-8000-000000000401','f6600000-0000-4000-8000-000000000301',
    v_customer_one,2,'whatsapp-capture-order-1','bank_transfer'
  );
  v_order_two := public.place_commerce_order(
    'f6600000-0000-4000-8000-000000000101','f6600000-0000-4000-8000-000000000601',
    'f6600000-0000-4000-8000-000000000401','f6600000-0000-4000-8000-000000000301',
    v_customer_two,2,'whatsapp-capture-order-1','bank_transfer'
  );
  if v_order_one <> v_order_two then raise exception 'Repeated order submission created a second order'; end if;

  if not exists (select 1 from public.commerce_orders where id=v_order_one
    and customer_id=v_customer_one and channel_id='f6600000-0000-4000-8000-000000000301'
    and payment_status='pending') then
    raise exception 'WhatsApp order was not linked correctly or was incorrectly marked paid';
  end if;

  select quantity_reserved into v_reserved from public.commerce_inventory_levels
  where workspace_id='f6600000-0000-4000-8000-000000000101'
    and variant_id='f6600000-0000-4000-8000-000000000601'
    and location_id='f6600000-0000-4000-8000-000000000401';
  if v_reserved <> 2 then raise exception 'Repeated order submission reserved stock more than once'; end if;
end;
$$;

reset role;
rollback;
