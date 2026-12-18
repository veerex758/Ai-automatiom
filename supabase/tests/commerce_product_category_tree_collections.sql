begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
  ('fa190000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-taxonomy-manager@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('fa190000-0000-4000-8000-000000000002','authenticated','authenticated','commerce-taxonomy-outsider@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values
  ('fa190000-0000-4000-8000-000000000101','Taxonomy Test','taxonomy-test','fa190000-0000-4000-8000-000000000001','NGN'),
  ('fa190000-0000-4000-8000-000000000102','Other Taxonomy','other-taxonomy','fa190000-0000-4000-8000-000000000002','NGN');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values ('fa190000-0000-4000-8000-000000000101','fa190000-0000-4000-8000-000000000001','manager');

insert into public.commerce_products(id,workspace_id,title,status)
values ('fa190000-0000-4000-8000-000000000501','fa190000-0000-4000-8000-000000000101','Taxonomy Test Product','active');

set local role authenticated;
select set_config('request.jwt.claim.sub','fa190000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"fa190000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_root uuid;
  v_child uuid;
  v_collection uuid;
  v_deep_root uuid;
  v_deep_2 uuid;
  v_deep_3 uuid;
  v_deep_4 uuid;
  v_deep_5 uuid;
  v_outer_root uuid;
  v_denied boolean;
begin
  v_root := public.create_commerce_product_category(
    'fa190000-0000-4000-8000-000000000101','Footwear','footwear',null,'Shoes and footwear',10
  );
  v_child := public.create_commerce_product_category(
    'fa190000-0000-4000-8000-000000000101','Trainers','trainers',v_root,'Everyday sports and casual trainers',20
  );

  if not exists (
    select 1 from public.commerce_product_categories
    where id=v_child and parent_id=v_root and workspace_id='fa190000-0000-4000-8000-000000000101'
  ) then raise exception 'Nested category was not stored in the workspace tree'; end if;

  v_denied := false;
  begin
    perform public.create_commerce_product_category(
      'fa190000-0000-4000-8000-000000000101','Foreign child','foreign-child',
      'fa190000-0000-4000-8000-000000000102'::uuid,null,0
    );
  exception when foreign_key_violation or no_data_found then
    v_denied := true;
  when others then
    if sqlstate in ('23503','42501','22023') then v_denied := true; else raise; end if;
  end;
  if not v_denied then raise exception 'Category tree accepted a parent from another workspace'; end if;

  v_denied := false;
  begin
    perform public.update_commerce_product_category(
      'fa190000-0000-4000-8000-000000000101',v_root,'Footwear','footwear',v_child,'',10,true
    );
  exception when check_violation then
    v_denied := true;
  end;
  if not v_denied then raise exception 'Category tree accepted a cycle'; end if;

  v_outer_root := public.create_commerce_product_category(
    'fa190000-0000-4000-8000-000000000101','Outdoor','outdoor',null,'',30
  );
  v_deep_root := public.create_commerce_product_category(
    'fa190000-0000-4000-8000-000000000101','Clearance','clearance',null,'',40
  );
  v_deep_2 := public.create_commerce_product_category(
    'fa190000-0000-4000-8000-000000000101','Clearance 2','clearance-2',v_deep_root,'',41
  );
  v_deep_3 := public.create_commerce_product_category(
    'fa190000-0000-4000-8000-000000000101','Clearance 3','clearance-3',v_deep_2,'',42
  );
  v_deep_4 := public.create_commerce_product_category(
    'fa190000-0000-4000-8000-000000000101','Clearance 4','clearance-4',v_deep_3,'',43
  );
  v_deep_5 := public.create_commerce_product_category(
    'fa190000-0000-4000-8000-000000000101','Clearance 5','clearance-5',v_deep_4,'',44
  );
  v_denied := false;
  begin
    perform public.update_commerce_product_category(
      'fa190000-0000-4000-8000-000000000101',v_deep_root,'Clearance','clearance',
      v_outer_root,'',40,true
    );
  exception when check_violation then
    v_denied := true;
  end;
  if not v_denied then raise exception 'Moving a nested category beyond five levels was not rejected'; end if;

  perform public.set_commerce_product_category(
    'fa190000-0000-4000-8000-000000000101',
    'fa190000-0000-4000-8000-000000000501',
    v_child
  );
  if not exists (
    select 1 from public.commerce_products
    where id='fa190000-0000-4000-8000-000000000501'
      and category_id=v_child and category='Trainers'
  ) then raise exception 'Product category assignment did not update the legacy category label'; end if;

  v_collection := public.create_commerce_product_collection(
    'fa190000-0000-4000-8000-000000000101','Back to school','back-to-school','School-ready products',false,5
  );
  perform public.set_commerce_product_collection_membership(
    'fa190000-0000-4000-8000-000000000101',v_collection,
    'fa190000-0000-4000-8000-000000000501',true,1
  );
  if not exists (
    select 1 from public.commerce_product_collection_products
    where workspace_id='fa190000-0000-4000-8000-000000000101'
      and collection_id=v_collection and product_id='fa190000-0000-4000-8000-000000000501'
  ) then raise exception 'Product was not added to the collection'; end if;

  perform public.set_commerce_product_collection_membership(
    'fa190000-0000-4000-8000-000000000101',v_collection,
    'fa190000-0000-4000-8000-000000000501',false,1
  );
  if exists (
    select 1 from public.commerce_product_collection_products
    where workspace_id='fa190000-0000-4000-8000-000000000101'
      and collection_id=v_collection and product_id='fa190000-0000-4000-8000-000000000501'
  ) then raise exception 'Product was not removed from the collection'; end if;

  v_denied := false;
  begin
    perform public.set_commerce_product_category(
      'fa190000-0000-4000-8000-000000000102',
      'fa190000-0000-4000-8000-000000000501',
      v_child
    );
  exception when insufficient_privilege or foreign_key_violation then
    v_denied := true;
  when others then
    if sqlstate in ('23503','42501') then v_denied := true; else raise; end if;
  end;
  if not v_denied then raise exception 'Product taxonomy action crossed a workspace boundary'; end if;
end;
$$;

reset role;

do $$
begin
  if (select count(*) from public.commerce_audit_logs where workspace_id='fa190000-0000-4000-8000-000000000101' and action like 'catalogue.%') < 6 then
    raise exception 'Taxonomy and collection audit events are missing';
  end if;
end;
$$;

rollback;
