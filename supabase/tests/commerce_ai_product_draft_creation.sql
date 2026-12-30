begin;

insert into auth.users(
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
)
values(
  'a1500000-0000-4000-8000-000000000001',
  'authenticated','authenticated','ai-draft-owner@example.invalid','',now(),
  '{"provider":"email","providers":["email"]}','{}',now(),now()
)
on conflict(id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values(
  'a1500000-0000-4000-8000-000000000002',
  'AI Draft Test','ai-draft-test','a1500000-0000-4000-8000-000000000001','NGN'
)
on conflict(id) do nothing;

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values(
  'a1500000-0000-4000-8000-000000000002',
  'a1500000-0000-4000-8000-000000000001','owner'
)
on conflict(workspace_id,user_id) do update set role='owner';

insert into public.commerce_inventory_locations(id,workspace_id,name)
values(
  'a1500000-0000-4000-8000-000000000003',
  'a1500000-0000-4000-8000-000000000002','Main'
)
on conflict(id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub','a1500000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claim.role','authenticated',true);

do $$
declare
  v_product_id uuid;
  v_status text;
  v_variant_count integer;
  v_stock integer;
  v_audit_count integer;
begin
  if not has_function_privilege(
    'authenticated',
    'public.create_commerce_product_draft(uuid,text,text,text,bigint,integer,uuid)',
    'execute'
  ) then
    raise exception 'Workspace members must be able to submit reviewed AI product drafts';
  end if;
  if has_function_privilege(
    'anon',
    'public.create_commerce_product_draft(uuid,text,text,text,bigint,integer,uuid)',
    'execute'
  ) then
    raise exception 'Anonymous users must not create AI product drafts';
  end if;

  v_product_id := public.create_commerce_product_draft(
    'a1500000-0000-4000-8000-000000000002',
    'Photo-grounded sample product',
    'A neutral description reviewed by the merchant before activation.',
    'AI-DRAFT-001',
    1250000,
    4,
    'a1500000-0000-4000-8000-000000000003'
  );

  select status into v_status
  from public.commerce_products
  where id=v_product_id
    and workspace_id='a1500000-0000-4000-8000-000000000002';

  if v_status is distinct from 'draft' then
    raise exception 'AI-assisted product creation must remain draft until explicit activation';
  end if;

  select count(*) into v_variant_count
  from public.commerce_product_variants
  where product_id=v_product_id
    and workspace_id='a1500000-0000-4000-8000-000000000002';

  if v_variant_count <> 1 then
    raise exception 'AI-assisted product review must create one default variant';
  end if;

  select il.quantity_on_hand into v_stock
  from public.commerce_inventory_levels il
  join public.commerce_product_variants pv on pv.id=il.variant_id
  where pv.product_id=v_product_id
    and il.workspace_id='a1500000-0000-4000-8000-000000000002';

  if v_stock <> 4 then
    raise exception 'Merchant-confirmed opening stock must be recorded with the draft product';
  end if;

  select count(*) into v_audit_count
  from public.commerce_audit_logs
  where entity_type='product'
    and entity_id=v_product_id
    and action='product.created_draft'
    and workspace_id='a1500000-0000-4000-8000-000000000002';

  if v_audit_count <> 1 then
    raise exception 'Draft product creation must emit one audit event';
  end if;
end;
$$;

reset role;
rollback;
