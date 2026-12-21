-- Cross-tenant isolation regression coverage for every current Commerce RLS table.
-- Runs only in the disposable local PostgreSQL database created by Database CI.
-- All synthetic fixtures are rolled back; never run this file against a shared or production database.

begin;

insert into auth.users(
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
  ('d9900000-0000-4000-8000-000000000001', 'authenticated', 'authenticated',
   'commerce-tenant-a@example.invalid', '', now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('d9900000-0000-4000-8000-000000000002', 'authenticated', 'authenticated',
   'commerce-tenant-b@example.invalid', '', now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('d9900000-0000-4000-8000-000000000003', 'authenticated', 'authenticated',
   'commerce-tenant-a-staff@example.invalid', '', now(),
   '{"provider":"email","providers":["email"]}', '{}', now(), now());

insert into public.commerce_workspaces(id, name, slug, default_currency, created_by)
values
  ('d9900000-0000-4000-8000-000000000101', 'Tenant A', 'tenant-a-isolation', 'NGN',
   'd9900000-0000-4000-8000-000000000001'),
  ('d9900000-0000-4000-8000-000000000102', 'Tenant B', 'tenant-b-isolation', 'NGN',
   'd9900000-0000-4000-8000-000000000002');

insert into public.commerce_workspace_members(workspace_id, user_id, role)
values
  ('d9900000-0000-4000-8000-000000000101', 'd9900000-0000-4000-8000-000000000001', 'owner'),
  ('d9900000-0000-4000-8000-000000000102', 'd9900000-0000-4000-8000-000000000002', 'owner'),
  ('d9900000-0000-4000-8000-000000000101', 'd9900000-0000-4000-8000-000000000003', 'staff');

insert into public.commerce_stores(id, workspace_id, name, slug, status)
values
  ('d9900000-0000-4000-8000-000000000201', 'd9900000-0000-4000-8000-000000000101',
   'Tenant A Store', 'main', 'active'),
  ('d9900000-0000-4000-8000-000000000202', 'd9900000-0000-4000-8000-000000000102',
   'Tenant B Store', 'main', 'active');

insert into public.commerce_sales_channels(id, workspace_id, kind, display_name, status)
values
  ('d9900000-0000-4000-8000-000000000301', 'd9900000-0000-4000-8000-000000000101',
   'online_store', 'Tenant A Storefront', 'active'),
  ('d9900000-0000-4000-8000-000000000302', 'd9900000-0000-4000-8000-000000000102',
   'online_store', 'Tenant B Storefront', 'active');

insert into public.commerce_products(id, workspace_id, title, description, status)
values
  ('d9900000-0000-4000-8000-000000000401', 'd9900000-0000-4000-8000-000000000101',
   'Tenant A Product', 'Synthetic isolation fixture A', 'active'),
  ('d9900000-0000-4000-8000-000000000402', 'd9900000-0000-4000-8000-000000000102',
   'Tenant B Product', 'Synthetic isolation fixture B', 'active');

insert into public.commerce_product_variants(
  id, workspace_id, product_id, sku, title, price_minor, currency
)
values
  ('d9900000-0000-4000-8000-000000000501', 'd9900000-0000-4000-8000-000000000101',
   'd9900000-0000-4000-8000-000000000401', 'TENANT-A-SKU', 'A / Default', 25000, 'NGN'),
  ('d9900000-0000-4000-8000-000000000502', 'd9900000-0000-4000-8000-000000000102',
   'd9900000-0000-4000-8000-000000000402', 'TENANT-B-SKU', 'B / Default', 35000, 'NGN');

insert into public.commerce_inventory_locations(id, workspace_id, name)
values
  ('d9900000-0000-4000-8000-000000000601', 'd9900000-0000-4000-8000-000000000101', 'A Main'),
  ('d9900000-0000-4000-8000-000000000602', 'd9900000-0000-4000-8000-000000000102', 'B Main');

insert into public.commerce_inventory_levels(
  workspace_id, variant_id, location_id, quantity_on_hand, quantity_reserved
)
values
  ('d9900000-0000-4000-8000-000000000101',
   'd9900000-0000-4000-8000-000000000501',
   'd9900000-0000-4000-8000-000000000601', 8, 0),
  ('d9900000-0000-4000-8000-000000000102',
   'd9900000-0000-4000-8000-000000000502',
   'd9900000-0000-4000-8000-000000000602', 9, 0);

insert into public.commerce_inventory_adjustments(
  workspace_id, variant_id, location_id, delta, reason, actor_user_id
)
values
  ('d9900000-0000-4000-8000-000000000101',
   'd9900000-0000-4000-8000-000000000501',
   'd9900000-0000-4000-8000-000000000601', 8, 'Initial stock fixture A',
   'd9900000-0000-4000-8000-000000000001'),
  ('d9900000-0000-4000-8000-000000000102',
   'd9900000-0000-4000-8000-000000000502',
   'd9900000-0000-4000-8000-000000000602', 9, 'Initial stock fixture B',
   'd9900000-0000-4000-8000-000000000002');

insert into public.commerce_customers(id, workspace_id, full_name, email, phone)
values
  ('d9900000-0000-4000-8000-000000000701', 'd9900000-0000-4000-8000-000000000101',
   'Tenant A Buyer', 'buyer-a@example.invalid', '+2348000000001'),
  ('d9900000-0000-4000-8000-000000000702', 'd9900000-0000-4000-8000-000000000102',
   'Tenant B Buyer', 'buyer-b@example.invalid', '+2348000000002');

insert into public.commerce_orders(
  id, workspace_id, customer_id, channel_id, store_id, order_number,
  idempotency_key, status, payment_status, currency, subtotal_minor, total_minor
)
values
  ('d9900000-0000-4000-8000-000000000801', 'd9900000-0000-4000-8000-000000000101',
   'd9900000-0000-4000-8000-000000000701', 'd9900000-0000-4000-8000-000000000301',
   'd9900000-0000-4000-8000-000000000201', 'TENANT-A-ORDER', 'tenant-a-order-001',
   'pending', 'pending', 'NGN', 25000, 25000),
  ('d9900000-0000-4000-8000-000000000802', 'd9900000-0000-4000-8000-000000000102',
   'd9900000-0000-4000-8000-000000000702', 'd9900000-0000-4000-8000-000000000302',
   'd9900000-0000-4000-8000-000000000202', 'TENANT-B-ORDER', 'tenant-b-order-001',
   'pending', 'pending', 'NGN', 35000, 35000);

insert into public.commerce_order_items(
  workspace_id, order_id, variant_id, location_id, title_snapshot,
  sku_snapshot, quantity, unit_price_minor
)
values
  ('d9900000-0000-4000-8000-000000000101',
   'd9900000-0000-4000-8000-000000000801',
   'd9900000-0000-4000-8000-000000000501',
   'd9900000-0000-4000-8000-000000000601',
   'Tenant A Product', 'TENANT-A-SKU', 1, 25000),
  ('d9900000-0000-4000-8000-000000000102',
   'd9900000-0000-4000-8000-000000000802',
   'd9900000-0000-4000-8000-000000000502',
   'd9900000-0000-4000-8000-000000000602',
   'Tenant B Product', 'TENANT-B-SKU', 1, 35000);

insert into public.commerce_payment_attempts(
  workspace_id, order_id, provider, amount_minor, currency, status
)
values
  ('d9900000-0000-4000-8000-000000000101',
   'd9900000-0000-4000-8000-000000000801', 'bank_transfer', 25000, 'NGN', 'pending'),
  ('d9900000-0000-4000-8000-000000000102',
   'd9900000-0000-4000-8000-000000000802', 'bank_transfer', 35000, 'NGN', 'pending');

insert into public.commerce_storefront_publications(
  id, workspace_id, store_id, revision_id, published_theme, published_by,
  revision_name, change_summary
)
values
  ('d9900000-0000-4000-8000-000000000901',
   'd9900000-0000-4000-8000-000000000101',
   'd9900000-0000-4000-8000-000000000201',
   'd9900000-0000-4000-8000-000000000701',
   '{"heroTitle":"Tenant A live theme"}',
   'd9900000-0000-4000-8000-000000000001',
   'Tenant A release', '["Tenant A theme change"]'),
  ('d9900000-0000-4000-8000-000000000902',
   'd9900000-0000-4000-8000-000000000102',
   'd9900000-0000-4000-8000-000000000202',
   'd9900000-0000-4000-8000-000000000702',
   '{"heroTitle":"Tenant B live theme"}',
   'd9900000-0000-4000-8000-000000000002',
   'Tenant B release', '["Tenant B theme change"]');

insert into public.commerce_audit_logs(
  workspace_id, actor_user_id, action, entity_type, entity_id, metadata
)
values
  ('d9900000-0000-4000-8000-000000000101',
   'd9900000-0000-4000-8000-000000000001', 'tenant.isolation_fixture', 'workspace',
   'd9900000-0000-4000-8000-000000000101', '{"fixture":"a"}'),
  ('d9900000-0000-4000-8000-000000000102',
   'd9900000-0000-4000-8000-000000000002', 'tenant.isolation_fixture', 'workspace',
   'd9900000-0000-4000-8000-000000000102', '{"fixture":"b"}');

insert into public.commerce_order_addresses(
  workspace_id, order_id, recipient_name, phone, address_line1,
  city, region, postal_code, country_code
)
values
  ('d9900000-0000-4000-8000-000000000101',
   'd9900000-0000-4000-8000-000000000801', 'Tenant A Recipient',
   '+2348000000001', '1 Tenant A Avenue', 'Abuja', 'FCT', '900001', 'NG'),
  ('d9900000-0000-4000-8000-000000000102',
   'd9900000-0000-4000-8000-000000000802', 'Tenant B Recipient',
   '+2348000000002', '2 Tenant B Avenue', 'Lagos', 'Lagos', '100001', 'NG');

-- The webhook ledger intentionally has no workspace key; client roles must see no rows.
insert into public.commerce_payment_webhook_events(provider, event_id, payload_sha256)
values
  ('paystack', 'tenant-isolation-a', repeat('a', 64)),
  ('paystack', 'tenant-isolation-b', repeat('b', 64));

set local role authenticated;
select set_config('request.jwt.claim.sub', 'd9900000-0000-4000-8000-000000000001', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"d9900000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',
  true
);

do $$
declare
  v_table text;
  v_count integer;
  v_updated integer;
  v_workspace_a constant uuid := 'd9900000-0000-4000-8000-000000000101';
  v_workspace_b constant uuid := 'd9900000-0000-4000-8000-000000000102';
begin
  foreach v_table in array array[
    'commerce_workspaces',
    'commerce_workspace_members',
    'commerce_stores',
    'commerce_sales_channels',
    'commerce_products',
    'commerce_product_variants',
    'commerce_inventory_locations',
    'commerce_inventory_levels',
    'commerce_inventory_adjustments',
    'commerce_customers',
    'commerce_orders',
    'commerce_order_items',
    'commerce_payment_attempts',
    'commerce_audit_logs',
    'commerce_order_addresses',
    'commerce_storefront_publications'
  ] loop
    execute format('select count(*) from public.%I', v_table) into v_count;
    if v_table = 'commerce_workspace_members' then
      if v_count <> 2 then
        raise exception 'Tenant A sees % workspace memberships, expected its owner and staff rows', v_count;
      end if;
    elsif v_count <> 1 then
      raise exception 'Tenant A sees % rows in %, expected exactly its own 1 row', v_count, v_table;
    end if;
  end loop;

  begin
    select count(*) into v_count from public.commerce_payment_webhook_events;
    if v_count <> 0 then
      raise exception 'Tenant A can read the global payment webhook ledger';
    end if;
  exception when insufficient_privilege then
    -- No SELECT grant is also an acceptable client-denial boundary.
    null;
  end;

  update public.commerce_workspaces set name = 'Changed by tenant A'
  where id = v_workspace_b;
  get diagnostics v_updated = row_count;
  if v_updated <> 0 then raise exception 'Tenant A updated Tenant B workspace'; end if;

  update public.commerce_stores set name = 'Changed by tenant A'
  where workspace_id = v_workspace_b;
  get diagnostics v_updated = row_count;
  if v_updated <> 0 then raise exception 'Tenant A updated Tenant B store'; end if;

  update public.commerce_sales_channels set display_name = 'Changed by tenant A'
  where workspace_id = v_workspace_b;
  get diagnostics v_updated = row_count;
  if v_updated <> 0 then raise exception 'Tenant A updated Tenant B sales channel'; end if;

  update public.commerce_products set title = 'Changed by tenant A'
  where workspace_id = v_workspace_b;
  get diagnostics v_updated = row_count;
  if v_updated <> 0 then raise exception 'Tenant A updated Tenant B product'; end if;

  update public.commerce_product_variants set title = 'Changed by tenant A'
  where workspace_id = v_workspace_b;
  get diagnostics v_updated = row_count;
  if v_updated <> 0 then raise exception 'Tenant A updated Tenant B product variant'; end if;

  update public.commerce_inventory_locations set name = 'Changed by tenant A'
  where workspace_id = v_workspace_b;
  get diagnostics v_updated = row_count;
  if v_updated <> 0 then raise exception 'Tenant A updated Tenant B inventory location'; end if;

  update public.commerce_customers set full_name = 'Changed by tenant A'
  where workspace_id = v_workspace_b;
  get diagnostics v_updated = row_count;
  if v_updated <> 0 then raise exception 'Tenant A updated Tenant B customer'; end if;

  -- An owner must not move an owned row into another merchant's workspace.
  begin
    update public.commerce_products
    set workspace_id = v_workspace_b
    where id = 'd9900000-0000-4000-8000-000000000401';
    raise exception 'Tenant A transferred its product into Tenant B';
  exception when insufficient_privilege then
    null;
  end;

  begin
    insert into public.commerce_products(workspace_id, title, status)
    values (v_workspace_b, 'Forbidden cross-tenant product', 'draft');
    raise exception 'Tenant A inserted a product into Tenant B';
  exception when insufficient_privilege then
    null;
  end;

  begin
    insert into public.commerce_customers(workspace_id, full_name)
    values (v_workspace_b, 'Forbidden cross-tenant customer');
    raise exception 'Tenant A inserted a customer into Tenant B';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub', 'd9900000-0000-4000-8000-000000000002', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"d9900000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',
  true
);

do $$
declare
  v_table text;
  v_count integer;
begin
  foreach v_table in array array[
    'commerce_workspaces',
    'commerce_workspace_members',
    'commerce_stores',
    'commerce_sales_channels',
    'commerce_products',
    'commerce_product_variants',
    'commerce_inventory_locations',
    'commerce_inventory_levels',
    'commerce_inventory_adjustments',
    'commerce_customers',
    'commerce_orders',
    'commerce_order_items',
    'commerce_payment_attempts',
    'commerce_audit_logs',
    'commerce_order_addresses',
    'commerce_storefront_publications'
  ] loop
    execute format('select count(*) from public.%I', v_table) into v_count;
    if v_count <> 1 then
      raise exception 'Tenant B sees % rows in %, expected exactly its own 1 row', v_count, v_table;
    end if;
  end loop;

  begin
    select count(*) into v_count from public.commerce_payment_webhook_events;
    if v_count <> 0 then
      raise exception 'Tenant B can read the global payment webhook ledger';
    end if;
  exception when insufficient_privilege then
    -- No SELECT grant is also an acceptable client-denial boundary.
    null;
  end;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', 'd9900000-0000-4000-8000-000000000003', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"d9900000-0000-4000-8000-000000000003","role":"authenticated","aud":"authenticated"}',
  true
);

do $staff$
declare
  v_count integer;
begin
  select count(*) into v_count from public.commerce_storefront_publications;
  if v_count <> 0 then raise exception 'Workspace staff can read owner-only storefront publication history'; end if;

  select count(*) into v_count from public.commerce_audit_logs;
  if v_count <> 0 then raise exception 'Workspace staff can read owner/admin audit logs'; end if;

  begin
    insert into public.commerce_storefront_publications(
      workspace_id, store_id, revision_id, published_theme, published_by
    ) values (
      'd9900000-0000-4000-8000-000000000101',
      'd9900000-0000-4000-8000-000000000201',
      'd9900000-0000-4000-8000-000000000703',
      '{"heroTitle":"Staff attempted write"}',
      'd9900000-0000-4000-8000-000000000003'
    );
    raise exception 'Workspace staff inserted a storefront publication directly';
  exception when insufficient_privilege then null;
  end;
end;
$staff$;

reset role;
rollback;
