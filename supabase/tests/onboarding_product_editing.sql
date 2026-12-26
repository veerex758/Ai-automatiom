begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('f9900000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-onboarding-edit@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

set local role authenticated;
select set_config('request.jwt.claim.sub','f9900000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"f9900000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_first uuid;
  v_retry uuid;
begin
  v_first := public.create_commerce_workspace('Idempotent test','idempotent-test','NGN');
  v_retry := public.create_commerce_workspace('Another name','another-slug','NGN');
  if v_first <> v_retry then raise exception 'Onboarding retry created a second workspace'; end if;
  if (select count(*) from public.commerce_workspace_members where user_id='f9900000-0000-4000-8000-000000000001') <> 1 then
    raise exception 'Onboarding retry created duplicate membership';
  end if;
  if (select count(*) from public.commerce_stores where workspace_id=v_first) <> 1 then
    raise exception 'Onboarding retry duplicated starter store';
  end if;
  if (select count(*) from public.commerce_sales_channels where workspace_id=v_first) <> 4 then
    raise exception 'Onboarding retry duplicated or missed sales channels';
  end if;
end;
$$;

do $$
declare
  v_product uuid;
  v_variant uuid;
begin
  insert into public.commerce_products(workspace_id,title,status)
  select wm.workspace_id,'Editable product','draft'
  from public.commerce_workspace_members wm
  where wm.user_id='f9900000-0000-4000-8000-000000000001'
  returning id into v_product;

  insert into public.commerce_product_variants(workspace_id,product_id,title,price_minor,currency)
  select p.workspace_id,p.id,'Default',5000,'NGN'
  from public.commerce_products p where p.id=v_product
  returning id into v_variant;

  if public.update_commerce_product(
    (select workspace_id from public.commerce_products where id=v_product),
    v_product,v_variant,'Updated product','New description','active','SKU-UPDATED',12500
  ) is not true then raise exception 'Product update returned false'; end if;

  if not exists (
    select 1
    from public.commerce_products p
    join public.commerce_product_variants pv on pv.product_id=p.id
    where p.id=v_product and p.title='Updated product' and p.status='active'
      and p.description='New description' and pv.sku='SKU-UPDATED' and pv.price_minor=12500
  ) then raise exception 'Product and variant fields were not updated atomically'; end if;

  begin
    perform public.update_commerce_product(
      (select workspace_id from public.commerce_products where id=v_product),
      v_product,'f9900000-0000-4000-8000-000000000999','Wrong target','', 'active',null,1000
    );
    raise exception 'Mismatched product variant should fail';
  exception when foreign_key_violation then
    null;
  end;
end;
$$;

reset role;
rollback;
