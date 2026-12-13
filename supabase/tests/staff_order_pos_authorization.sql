begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
  ('d9900000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-role-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('d9900000-0000-4000-8000-000000000002','authenticated','authenticated','commerce-role-staff@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('d9900000-0000-4000-8000-000000000101','Role Gate Test','role-gate-test','d9900000-0000-4000-8000-000000000001','NGN');
insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
  ('d9900000-0000-4000-8000-000000000101','d9900000-0000-4000-8000-000000000001','owner'),
  ('d9900000-0000-4000-8000-000000000101','d9900000-0000-4000-8000-000000000002','staff');
insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values ('d9900000-0000-4000-8000-000000000301','d9900000-0000-4000-8000-000000000101','pos','Counter','active');
insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('d9900000-0000-4000-8000-000000000401','d9900000-0000-4000-8000-000000000101','Counter');
insert into public.commerce_products(id,workspace_id,title,status)
values ('d9900000-0000-4000-8000-000000000501','d9900000-0000-4000-8000-000000000101','POS Test Item','active');
insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values ('d9900000-0000-4000-8000-000000000601','d9900000-0000-4000-8000-000000000101','d9900000-0000-4000-8000-000000000501','ROLE-POS-001','Default',1000,'NGN');
insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values ('d9900000-0000-4000-8000-000000000101','d9900000-0000-4000-8000-000000000601','d9900000-0000-4000-8000-000000000401',5,0);


insert into public.commerce_orders(
  id,workspace_id,order_number,idempotency_key,status,payment_status,currency,subtotal_minor,total_minor
)
values (
  'd9900000-0000-4000-8000-000000000701',
  'd9900000-0000-4000-8000-000000000101',
  'ROLE-ORDER-01',
  'role-guard-order-01',
  'pending',
  'pending',
  'NGN',
  1000,
  1000
);
insert into public.commerce_payment_attempts(
  id,workspace_id,order_id,provider,amount_minor,currency,status
)
values (
  'd9900000-0000-4000-8000-000000000801',
  'd9900000-0000-4000-8000-000000000101',
  'd9900000-0000-4000-8000-000000000701',
  'paystack',
  1000,
  'NGN',
  'pending'
);

set local role authenticated;
select set_config('request.jwt.claim.sub','d9900000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"d9900000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_denied boolean;
begin
  v_denied := false;
  begin
    perform public.place_commerce_order(
      'd9900000-0000-4000-8000-000000000101',
      'd9900000-0000-4000-8000-000000000601',
      'd9900000-0000-4000-8000-000000000401',
      'd9900000-0000-4000-8000-000000000301',
      null,
      1,
      'staff-pos-single-01',
      'cash'
    );
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'Ordinary staff can create a single-line POS sale'; end if;

  v_denied := false;
  begin
    perform public.place_commerce_multi_line_order_with_cash_tender(
      'd9900000-0000-4000-8000-000000000101',
      '[{"variant_id":"d9900000-0000-4000-8000-000000000601","quantity":1}]'::jsonb,
      'd9900000-0000-4000-8000-000000000401',
      'd9900000-0000-4000-8000-000000000301',
      null,
      'staff-pos-multi-01',
      1000
    );
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'Ordinary staff can create a multi-line POS sale'; end if;

  v_denied := false;
  begin
    perform public.update_commerce_order_status(
      'd9900000-0000-4000-8000-000000000101',
      'd9900000-0000-4000-8000-000000000701',
      'confirmed'
    );
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'Ordinary staff can transition an order'; end if;

  v_denied := false;
  begin
    perform public.create_commerce_payment_retry(
      'd9900000-0000-4000-8000-000000000101',
      'd9900000-0000-4000-8000-000000000701',
      'paystack'
    );
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'Ordinary staff can create a payment retry'; end if;

  v_denied := false;
  begin
    perform public.attach_commerce_payment_reference(
      'd9900000-0000-4000-8000-000000000101',
      'd9900000-0000-4000-8000-000000000701',
      'paystack',
      'commerce-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
    );
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'Ordinary staff can attach a provider reference'; end if;

  v_denied := false;
  begin
    perform public.fail_commerce_payment_initialization(
      'd9900000-0000-4000-8000-000000000101',
      'd9900000-0000-4000-8000-000000000701',
      'paystack'
    );
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'Ordinary staff can alter payment initialization status'; end if;
end;
$$;

reset role;
rollback;
