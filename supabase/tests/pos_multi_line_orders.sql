begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('e9900000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-pos-test@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('e9900000-0000-4000-8000-000000000101','POS Test','pos-multi-test','e9900000-0000-4000-8000-000000000001','NGN');
insert into public.commerce_workspace_members(workspace_id,user_id,role)
values ('e9900000-0000-4000-8000-000000000101','e9900000-0000-4000-8000-000000000001','owner');
insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values ('e9900000-0000-4000-8000-000000000301','e9900000-0000-4000-8000-000000000101','pos','Counter','active');
insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('e9900000-0000-4000-8000-000000000401','e9900000-0000-4000-8000-000000000101','Counter');
insert into public.commerce_products(id,workspace_id,title,status)
values
 ('e9900000-0000-4000-8000-000000000501','e9900000-0000-4000-8000-000000000101','POS Item A','active'),
 ('e9900000-0000-4000-8000-000000000502','e9900000-0000-4000-8000-000000000101','POS Item B','active');
insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values
 ('e9900000-0000-4000-8000-000000000601','e9900000-0000-4000-8000-000000000101','e9900000-0000-4000-8000-000000000501','POS-A','Default',2500,'NGN'),
 ('e9900000-0000-4000-8000-000000000602','e9900000-0000-4000-8000-000000000101','e9900000-0000-4000-8000-000000000502','POS-B','Default',1000,'NGN');
insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values
 ('e9900000-0000-4000-8000-000000000101','e9900000-0000-4000-8000-000000000601','e9900000-0000-4000-8000-000000000401',5,0),
 ('e9900000-0000-4000-8000-000000000101','e9900000-0000-4000-8000-000000000602','e9900000-0000-4000-8000-000000000401',2,0);

set local role authenticated;
select set_config('request.jwt.claim.sub','e9900000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"e9900000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_failed boolean := false;
  v_order_id uuid;
  v_retry_id uuid;
  v_count integer;
  v_total bigint;
  v_reserved_a integer;
  v_reserved_b integer;
begin
  begin
    perform public.place_commerce_multi_line_order_with_cash_tender(
      'e9900000-0000-4000-8000-000000000101',
      '[{"variant_id":"e9900000-0000-4000-8000-000000000601","quantity":2},{"variant_id":"e9900000-0000-4000-8000-000000000602","quantity":3}]'::jsonb,
      'e9900000-0000-4000-8000-000000000401',
      'e9900000-0000-4000-8000-000000000301',
      null,
      'pos-atomic-failure-001',
      9000
    );
  exception when check_violation then
    v_failed := true;
  end;

  if not v_failed then raise exception 'Insufficient second item should fail the entire order'; end if;

  select coalesce(sum(quantity_reserved),0) into v_reserved_a
  from public.commerce_inventory_levels where variant_id='e9900000-0000-4000-8000-000000000601';
  select count(*) into v_count from public.commerce_orders where workspace_id='e9900000-0000-4000-8000-000000000101';
  if v_reserved_a <> 0 or v_count <> 0 then
    raise exception 'Failed multi-line order left a partial reservation or order';
  end if;

  v_order_id := public.place_commerce_multi_line_order_with_cash_tender(
    'e9900000-0000-4000-8000-000000000101',
    '[{"variant_id":"e9900000-0000-4000-8000-000000000601","quantity":2},{"variant_id":"e9900000-0000-4000-8000-000000000602","quantity":1}]'::jsonb,
    'e9900000-0000-4000-8000-000000000401',
    'e9900000-0000-4000-8000-000000000301',
    null,
    'pos-atomic-success-001',
    7000
  );

  v_retry_id := public.place_commerce_multi_line_order_with_cash_tender(
    'e9900000-0000-4000-8000-000000000101',
    '[{"variant_id":"e9900000-0000-4000-8000-000000000601","quantity":2},{"variant_id":"e9900000-0000-4000-8000-000000000602","quantity":1}]'::jsonb,
    'e9900000-0000-4000-8000-000000000401',
    'e9900000-0000-4000-8000-000000000301',
    null,
    'pos-atomic-success-001',
    7000
  );

  if v_retry_id <> v_order_id then raise exception 'Idempotent retry did not return the original order'; end if;

  begin
    perform public.place_commerce_multi_line_order_with_cash_tender(
      'e9900000-0000-4000-8000-000000000101',
      '[{"variant_id":"e9900000-0000-4000-8000-000000000601","quantity":2},{"variant_id":"e9900000-0000-4000-8000-000000000602","quantity":1}]'::jsonb,
      'e9900000-0000-4000-8000-000000000401',
      'e9900000-0000-4000-8000-000000000301',
      null,
      'pos-atomic-success-001',
      8000
    );
    raise exception 'A retry changed an already-recorded cash tender';
  exception when unique_violation then
    null;
  end;

  begin
    perform public.place_commerce_multi_line_order_with_cash_tender(
      'e9900000-0000-4000-8000-000000000101',
      '[{"variant_id":"e9900000-0000-4000-8000-000000000601","quantity":1},{"variant_id":"e9900000-0000-4000-8000-000000000602","quantity":1}]'::jsonb,
      'e9900000-0000-4000-8000-000000000401',
      'e9900000-0000-4000-8000-000000000301',
      null,
      'pos-cash-underpaid-001',
      3499
    );
    raise exception 'Cash underpayment should fail';
  exception when check_violation then
    null;
  end;

  select count(*), min(o.total_minor) into v_count, v_total
  from public.commerce_order_items oi
  join public.commerce_orders o on o.id=oi.order_id
  where o.id=v_order_id;
  if v_count <> 2 or v_total <> 6000 then raise exception 'Multi-line order total or item count is incorrect'; end if;

  select cash_tendered_minor, cash_change_minor into v_reserved_a, v_reserved_b
  from public.commerce_payment_attempts
  where order_id = v_order_id and provider = 'cash';
  if v_reserved_a <> 7000 or v_reserved_b <> 1000 then
    raise exception 'Cash tender or change was not recorded correctly';
  end if;

  if exists (select 1 from public.commerce_orders where idempotency_key = 'pos-cash-underpaid-001') then
    raise exception 'Underpaid cash order was persisted';
  end if;

  select quantity_reserved into v_reserved_a from public.commerce_inventory_levels
  where variant_id='e9900000-0000-4000-8000-000000000601';
  select quantity_reserved into v_reserved_b from public.commerce_inventory_levels
  where variant_id='e9900000-0000-4000-8000-000000000602';
  if v_reserved_a <> 2 or v_reserved_b <> 1 then raise exception 'Stock reservation is incorrect or was duplicated'; end if;
end;
$$;

reset role;
rollback;
