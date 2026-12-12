begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
  ('f7700000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-variants-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('f7700000-0000-4000-8000-000000000002','authenticated','authenticated','commerce-variants-staff@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('f7700000-0000-4000-8000-000000000003','authenticated','authenticated','commerce-variants-other-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values
  ('f7700000-0000-4000-8000-000000000101','Variant Test','variant-test','f7700000-0000-4000-8000-000000000001','NGN'),
  ('f7700000-0000-4000-8000-000000000102','Other Merchant','variant-other','f7700000-0000-4000-8000-000000000003','GHS');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
  ('f7700000-0000-4000-8000-000000000101','f7700000-0000-4000-8000-000000000001','owner'),
  ('f7700000-0000-4000-8000-000000000101','f7700000-0000-4000-8000-000000000002','staff'),
  ('f7700000-0000-4000-8000-000000000102','f7700000-0000-4000-8000-000000000003','owner');

insert into public.commerce_inventory_locations(id,workspace_id,name)
values
  ('f7700000-0000-4000-8000-000000000201','f7700000-0000-4000-8000-000000000101','Main'),
  ('f7700000-0000-4000-8000-000000000202','f7700000-0000-4000-8000-000000000102','Other Main');

insert into public.commerce_products(id,workspace_id,title,status)
values
  ('f7700000-0000-4000-8000-000000000301','f7700000-0000-4000-8000-000000000101','Variant Parent','active'),
  ('f7700000-0000-4000-8000-000000000302','f7700000-0000-4000-8000-000000000102','Other Product','active');

set local role authenticated;
select set_config('request.jwt.claim.sub','f7700000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"f7700000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_variant_id uuid;
  v_second_variant_id uuid;
  v_count integer;
  v_quantity integer;
  v_currency text;
  v_audit_count integer;
begin
  v_variant_id := public.create_commerce_product_variant(
    'f7700000-0000-4000-8000-000000000101',
    'f7700000-0000-4000-8000-000000000301',
    'Blue / Large',
    'VAR-BLUE-L',
    129900,
    'f7700000-0000-4000-8000-000000000201',
    6
  );

  v_second_variant_id := public.create_commerce_product_variant(
    'f7700000-0000-4000-8000-000000000101',
    'f7700000-0000-4000-8000-000000000301',
    'Blue / Medium',
    'VAR-BLUE-M',
    119900,
    'f7700000-0000-4000-8000-000000000201',
    0
  );

  select count(*), min(currency)
  into v_count, v_currency
  from public.commerce_product_variants
  where id=v_variant_id
    and workspace_id='f7700000-0000-4000-8000-000000000101'
    and product_id='f7700000-0000-4000-8000-000000000301'
    and title='Blue / Large'
    and sku='VAR-BLUE-L'
    and price_minor=129900;

  if v_count <> 1 or v_currency <> 'NGN' then
    raise exception 'Variant was not created with the correct parent, price or workspace currency';
  end if;

  select quantity_on_hand into v_quantity
  from public.commerce_inventory_levels
  where workspace_id='f7700000-0000-4000-8000-000000000101'
    and variant_id=v_variant_id
    and location_id='f7700000-0000-4000-8000-000000000201';

  if v_quantity <> 6 then
    raise exception 'Variant opening stock was not created atomically';
  end if;

  select count(*) into v_count
  from public.commerce_inventory_adjustments
  where workspace_id='f7700000-0000-4000-8000-000000000101'
    and variant_id=v_variant_id
    and location_id='f7700000-0000-4000-8000-000000000201'
    and delta=6
    and reason='Initial stock for newly created product variant'
    and actor_user_id='f7700000-0000-4000-8000-000000000001';

  if v_count <> 1 then
    raise exception 'Opening stock is missing from the inventory adjustment ledger';
  end if;

  select count(*) into v_audit_count
  from public.commerce_audit_logs
  where workspace_id='f7700000-0000-4000-8000-000000000101'
    and action='product.variant_created'
    and entity_id=v_variant_id;

  if v_audit_count <> 1 then
    raise exception 'Variant creation audit event was not recorded';
  end if;

  if public.update_commerce_product_variant(
    'f7700000-0000-4000-8000-000000000101',
    'f7700000-0000-4000-8000-000000000301',
    v_variant_id,
    'Blue / Large / Updated',
    'VAR-BLUE-L-UPDATED',
    134900
  ) is not true then
    raise exception 'Variant update returned false';
  end if;

  if not exists (
    select 1 from public.commerce_product_variants
    where id=v_variant_id
      and title='Blue / Large / Updated'
      and sku='VAR-BLUE-L-UPDATED'
      and price_minor=134900
      and currency='NGN'
  ) then
    raise exception 'Variant details were not updated independently';
  end if;

  select count(*) into v_audit_count
  from public.commerce_audit_logs
  where workspace_id='f7700000-0000-4000-8000-000000000101'
    and action='product.variant_updated'
    and entity_id=v_variant_id;
  if v_audit_count <> 1 then
    raise exception 'Variant update audit event was not recorded';
  end if;

  begin
    perform public.update_commerce_product_variant(
      'f7700000-0000-4000-8000-000000000101',
      'f7700000-0000-4000-8000-000000000301',
      v_variant_id,
      'Duplicate SKU update',
      'VAR-BLUE-M',
      1000
    );
    raise exception 'Variant update accepted a duplicate SKU';
  exception when unique_violation then
    null;
  end;

  begin
    perform public.update_commerce_product_variant(
      'f7700000-0000-4000-8000-000000000101',
      'f7700000-0000-4000-8000-000000000302',
      v_variant_id,
      'Cross-workspace update',
      'VAR-CROSS-UPDATE',
      1000
    );
    raise exception 'A workspace updated another merchant product variant';
  exception when no_data_found then
    null;
  end;

  begin
    perform public.create_commerce_product_variant(
      'f7700000-0000-4000-8000-000000000101',
      'f7700000-0000-4000-8000-000000000301',
      'Duplicate SKU variant',
      'VAR-BLUE-L-UPDATED',
      1000,
      'f7700000-0000-4000-8000-000000000201',
      0
    );
    raise exception 'Duplicate SKU was accepted within a workspace';
  exception when unique_violation then
    null;
  end;

  begin
    perform public.create_commerce_product_variant(
      'f7700000-0000-4000-8000-000000000101',
      'f7700000-0000-4000-8000-000000000302',
      'Cross-workspace product variant',
      'VAR-CROSS-1',
      1000,
      'f7700000-0000-4000-8000-000000000201',
      0
    );
    raise exception 'A workspace created a variant for another merchant product';
  exception when foreign_key_violation then
    null;
  end;

  begin
    perform public.create_commerce_product_variant(
      'f7700000-0000-4000-8000-000000000101',
      'f7700000-0000-4000-8000-000000000301',
      'Wrong location variant',
      'VAR-WRONG-LOCATION',
      1000,
      'f7700000-0000-4000-8000-000000000202',
      0
    );
    raise exception 'A workspace used another merchant stock location';
  exception when foreign_key_violation then
    null;
  end;

  begin
    perform public.create_commerce_product_variant(
      'f7700000-0000-4000-8000-000000000101',
      'f7700000-0000-4000-8000-000000000301',
      'Invalid price',
      'VAR-NEGATIVE',
      -1,
      'f7700000-0000-4000-8000-000000000201',
      0
    );
    raise exception 'Negative variant price was accepted';
  exception when sqlstate '22023' then
    null;
  end;

  begin
    perform public.create_commerce_product_variant(
      'f7700000-0000-4000-8000-000000000101',
      'f7700000-0000-4000-8000-000000000301',
      'Invalid stock',
      'VAR-NEGATIVE-STOCK',
      1000,
      'f7700000-0000-4000-8000-000000000201',
      -1
    );
    raise exception 'Negative opening inventory was accepted';
  exception when sqlstate '22023' then
    null;
  end;

  perform set_config('request.jwt.claim.sub','f7700000-0000-4000-8000-000000000002',true);
  perform set_config('request.jwt.claims','{"sub":"f7700000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

  begin
    perform public.update_commerce_product_variant(
      'f7700000-0000-4000-8000-000000000101',
      'f7700000-0000-4000-8000-000000000301',
      v_variant_id,
      'Staff forbidden update',
      'VAR-STAFF-UPDATE',
      1000
    );
    raise exception 'Ordinary staff updated a product variant';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform public.create_commerce_product_variant(
      'f7700000-0000-4000-8000-000000000101',
      'f7700000-0000-4000-8000-000000000301',
      'Staff forbidden variant',
      'VAR-STAFF',
      1000,
      'f7700000-0000-4000-8000-000000000201',
      0
    );
    raise exception 'Ordinary staff created a product variant';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

reset role;
rollback;
