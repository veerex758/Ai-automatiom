begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
 ('d9980000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-finance-owner-a@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d9980000-0000-4000-8000-000000000002','authenticated','authenticated','commerce-finance-staff-a@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d9980000-0000-4000-8000-000000000003','authenticated','authenticated','commerce-finance-support-a@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d9980000-0000-4000-8000-000000000004','authenticated','authenticated','commerce-finance-manager-a@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d9980000-0000-4000-8000-000000000005','authenticated','authenticated','commerce-finance-manager-role-a@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d9980000-0000-4000-8000-000000000006','authenticated','authenticated','commerce-finance-owner-b@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict(id) do nothing;

set local role service_role;
insert into public.commerce_workspaces(id,name,slug,created_by,default_currency,public_id)
values
 ('d9980000-0000-4000-8000-000000000101','Finance Workspace A','finance-workspace-a','d9980000-0000-4000-8000-000000000001','NGN','BIZ-D998000000004000'),
 ('d9980000-0000-4000-8000-000000000102','Finance Workspace B','finance-workspace-b','d9980000-0000-4000-8000-000000000006','NGN','BIZ-D998000000004000');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
 ('d9980000-0000-4000-8000-000000000101','d9980000-0000-4000-8000-000000000001','owner'),
 ('d9980000-0000-4000-8000-000000000101','d9980000-0000-4000-8000-000000000002','staff'),
 ('d9980000-0000-4000-8000-000000000101','d9980000-0000-4000-8000-000000000003','customer_support'),
 ('d9980000-0000-4000-8000-000000000101','d9980000-0000-4000-8000-000000000004','finance_manager'),
 ('d9980000-0000-4000-8000-000000000101','d9980000-0000-4000-8000-000000000005','manager'),
 ('d9980000-0000-4000-8000-000000000102','d9980000-0000-4000-8000-000000000006','owner');

insert into public.commerce_products(id,workspace_id,title,status)
values
 ('d9980000-0000-4000-8000-000000000201','d9980000-0000-4000-8000-000000000101','A Product','active'),
 ('d9980000-0000-4000-8000-000000000202','d9980000-0000-4000-8000-000000000102','B Product','active');

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values
 ('d9980000-0000-4000-8000-000000000301','d9980000-0000-4000-8000-000000000101','d9980000-0000-4000-8000-000000000201','A-SKU','A Variant',25000,'NGN'),
 ('d9980000-0000-4000-8000-000000000302','d9980000-0000-4000-8000-000000000102','d9980000-0000-4000-8000-000000000202','B-SKU','B Variant',35000,'NGN');

insert into public.commerce_inventory_locations(id,workspace_id,name)
values
 ('d9980000-0000-4000-8000-000000000401','d9980000-0000-4000-8000-000000000101','A Main'),
 ('d9980000-0000-4000-8000-000000000402','d9980000-0000-4000-8000-000000000102','B Main');

insert into public.commerce_orders(id,workspace_id,order_number,idempotency_key,status,payment_status,currency,subtotal_minor,total_minor)
values
 ('d9980000-0000-4000-8000-000000000501','d9980000-0000-4000-8000-000000000101','FIN-A-001','fin-a-001','pending','pending','NGN',25000,25000),
 ('d9980000-0000-4000-8000-000000000502','d9980000-0000-4000-8000-000000000102','FIN-B-001','fin-b-001','pending','pending','NGN',35000,35000);

insert into public.commerce_order_items(workspace_id,order_id,variant_id,location_id,title_snapshot,quantity,unit_price_minor)
values
 ('d9980000-0000-4000-8000-000000000101','d9980000-0000-4000-8000-000000000501','d9980000-0000-4000-8000-000000000301','d9980000-0000-4000-8000-000000000401','A Variant',1,25000),
 ('d9980000-0000-4000-8000-000000000102','d9980000-0000-4000-8000-000000000502','d9980000-0000-4000-8000-000000000302','d9980000-0000-4000-8000-000000000402','B Variant',1,35000);

insert into public.commerce_payment_attempts(workspace_id,order_id,provider,amount_minor,currency,status,provider_environment)
values
 ('d9980000-0000-4000-8000-000000000101','d9980000-0000-4000-8000-000000000501','paystack',25000,'NGN','pending','sandbox'),
 ('d9980000-0000-4000-8000-000000000102','d9980000-0000-4000-8000-000000000502','paystack',35000,'NGN','pending','sandbox');

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','d9980000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"d9980000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v integer;
begin
 select count(*) into v from public.commerce_orders; if v<>0 then raise exception 'Ordinary staff can read orders'; end if;
 select count(*) into v from public.commerce_order_items; if v<>0 then raise exception 'Ordinary staff can read order items'; end if;
 select count(*) into v from public.commerce_payment_attempts; if v<>0 then raise exception 'Ordinary staff can read payment attempts'; end if;
end;
$$;

select set_config('request.jwt.claim.sub','d9980000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"d9980000-0000-4000-8000-000000000003","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v integer;
begin
 select count(*) into v from public.commerce_orders; if v<>1 then raise exception 'Support should see its workspace order only'; end if;
 select count(*) into v from public.commerce_order_items; if v<>1 then raise exception 'Support should see its workspace order item only'; end if;
 select count(*) into v from public.commerce_payment_attempts; if v<>0 then raise exception 'Support can read payment attempts'; end if;
end;
$$;

select set_config('request.jwt.claim.sub','d9980000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"sub":"d9980000-0000-4000-8000-000000000004","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v integer;
begin
 select count(*) into v from public.commerce_orders; if v<>1 then raise exception 'Finance manager should see own workspace order only'; end if;
 select count(*) into v from public.commerce_order_items; if v<>1 then raise exception 'Finance manager should see own order item only'; end if;
 select count(*) into v from public.commerce_payment_attempts; if v<>1 then raise exception 'Finance manager should see own payment attempt only'; end if;
end;
$$;

select set_config('request.jwt.claim.sub','d9980000-0000-4000-8000-000000000005',true);
select set_config('request.jwt.claims','{"sub":"d9980000-0000-4000-8000-000000000005","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v integer;
begin
 select count(*) into v from public.commerce_orders; if v<>1 then raise exception 'Manager should see own workspace order only'; end if;
 select count(*) into v from public.commerce_payment_attempts; if v<>0 then raise exception 'Manager can read payment attempts without finance permission'; end if;
end;
$$;

reset role;
rollback;
