-- Product creation is one database transaction across catalogue, variants, stock and audit.
begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values('f8800000-0000-4000-8000-000000000001','authenticated','authenticated',
  'product-atomic-owner@example.invalid','',now(),
  '{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict(id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub','f8800000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims','{"sub":"f8800000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $workspace$
declare
  v_workspace uuid;
  v_location uuid;
  v_category uuid;
  v_product uuid;
  v_duplicate_product uuid;
  v_variant uuid;
  v_count integer;
  v_stock integer;
  v_delta integer;
begin
  v_workspace:=public.create_commerce_workspace('Atomic Product Test','atomic-product-test','NGN');

  select id into v_location from public.commerce_inventory_locations
  where workspace_id=v_workspace and name='Main location' limit 1;
  if v_location is null then raise exception 'Onboarding did not create the main stock location'; end if;

  reset role;
  insert into public.commerce_product_categories(id,workspace_id,name,slug,is_active)
  values('f8800000-0000-4000-8000-000000000201',v_workspace,'Footwear','footwear',true)
  returning id into v_category;
  set local role authenticated;

  v_product:=public.create_commerce_product_atomic(
    v_workspace,'Atomic Test Trainers','Verified sample product description',
    'ATOMIC-TRAINER-001',250000,90000,12,v_location,
    null,array['new arrival','e2e']::text[],v_category,0.75,'active',null
  );

  select pv.id into v_variant
  from public.commerce_product_variants pv
  where pv.workspace_id=v_workspace and pv.product_id=v_product;

  if v_variant is null then raise exception 'Atomic product creation did not create its default variant'; end if;

  if not exists(
    select 1 from public.commerce_products p
    where p.id=v_product and p.workspace_id=v_workspace and p.status='active'
      and p.category_id=v_category and p.category='Footwear'
      and p.tags=array['new arrival','e2e']::text[]
  ) then raise exception 'Product details, category or tags were not saved together'; end if;

  if not exists(
    select 1 from public.commerce_product_variants pv
    where pv.id=v_variant and pv.workspace_id=v_workspace
      and pv.sku='ATOMIC-TRAINER-001' and pv.price_minor=250000
      and pv.cost_minor=90000 and pv.currency='NGN' and pv.shipping_weight_kg=0.75
  ) then raise exception 'Price, cost or shipping weight was not saved with the product'; end if;

  select quantity_on_hand into v_stock from public.commerce_inventory_levels
  where workspace_id=v_workspace and variant_id=v_variant and location_id=v_location;
  if v_stock<>12 then raise exception 'Opening stock was not persisted atomically'; end if;

  select delta into v_delta from public.commerce_inventory_adjustments
  where workspace_id=v_workspace and variant_id=v_variant and location_id=v_location;
  if v_delta<>12 then raise exception 'Opening stock adjustment ledger was not persisted'; end if;

  if not exists(
    select 1 from public.commerce_audit_logs
    where workspace_id=v_workspace and entity_id=v_product and action='product.created'
  ) then raise exception 'Product creation audit event is missing'; end if;

  select count(*) into v_count from public.commerce_products where workspace_id=v_workspace;
  begin
    v_duplicate_product:=public.create_commerce_product_atomic(
      v_workspace,'Duplicate SKU Product','This insert must fully roll back',
      'ATOMIC-TRAINER-001',100000,30000,1,v_location,
      null,'{}'::text[],null,null,'active',null
    );
    raise exception 'Duplicate SKU should reject the entire product transaction';
  exception when unique_violation then
    null;
  end;

  if (select count(*) from public.commerce_products where workspace_id=v_workspace)<>v_count then
    raise exception 'Failed product creation left an orphan product record';
  end if;
  if exists(
    select 1 from public.commerce_products p
    where p.workspace_id=v_workspace and p.title='Duplicate SKU Product'
  ) then raise exception 'Failed product creation left a partial catalogue row'; end if;

  if has_function_privilege('anon',
    'public.create_commerce_product_atomic(uuid,text,text,text,bigint,bigint,integer,uuid,text,text[],uuid,numeric,text,uuid)',
    'execute') then
    raise exception 'Anonymous callers must not execute product creation'; end if;
end;
$workspace$;

reset role;
rollback;
