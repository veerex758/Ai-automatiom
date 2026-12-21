begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
('d6600000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-publish-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
('d6600000-0000-4000-8000-000000000002','authenticated','authenticated','commerce-publish-staff@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('d6600000-0000-4000-8000-000000000101','Publish Test','publish-test','d6600000-0000-4000-8000-000000000001','NGN');
insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
('d6600000-0000-4000-8000-000000000101','d6600000-0000-4000-8000-000000000001','owner'),
('d6600000-0000-4000-8000-000000000101','d6600000-0000-4000-8000-000000000002','staff');
insert into public.commerce_stores(id,workspace_id,name,slug,status)
values
('d6600000-0000-4000-8000-000000000201','d6600000-0000-4000-8000-000000000101','Main Store','main','draft'),
('d6600000-0000-4000-8000-000000000202','d6600000-0000-4000-8000-000000000101','Second Store','second','draft');
insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values ('d6600000-0000-4000-8000-000000000301','d6600000-0000-4000-8000-000000000101','online_store','Online Store','draft');
insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('d6600000-0000-4000-8000-000000000401','d6600000-0000-4000-8000-000000000101','Main');
insert into public.commerce_products(id,workspace_id,title,description,status)
values ('d6600000-0000-4000-8000-000000000501','d6600000-0000-4000-8000-000000000101','Publish Test Product','Description','active');
insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values ('d6600000-0000-4000-8000-000000000601','d6600000-0000-4000-8000-000000000101','d6600000-0000-4000-8000-000000000501','PUB-001','Default',10000,'NGN');
insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values ('d6600000-0000-4000-8000-000000000101','d6600000-0000-4000-8000-000000000601','d6600000-0000-4000-8000-000000000401',0,0);

set local role authenticated;
select set_config('request.jwt.claim.sub','d6600000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"d6600000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_channel_status text;
  v_catalog jsonb;
  v_publication_id uuid;
  v_deployment_status text;
  v_settings jsonb;
begin
  begin
    perform public.set_commerce_store_publication(
      'd6600000-0000-4000-8000-000000000101',
      'd6600000-0000-4000-8000-000000000201',
      true
    );
    raise exception 'Store published without available inventory';
  exception when check_violation then null;
  end;

  perform public.adjust_commerce_inventory(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000601',
    'd6600000-0000-4000-8000-000000000401',
    4,
    'seed inventory for publication test'
  );

  perform public.set_commerce_store_publication(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000201',
    true
  );
  perform public.set_commerce_store_publication(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000202',
    true
  );

  select status into v_channel_status from public.commerce_sales_channels
  where id='d6600000-0000-4000-8000-000000000301';
  if v_channel_status <> 'active' then raise exception 'Online channel did not activate'; end if;

  v_settings := jsonb_build_object(
    'storefronts', jsonb_build_object(
      'd6600000-0000-4000-8000-000000000201', jsonb_build_object('heroTitle', 'Published audit snapshot')
    ),
    'storefrontDrafts', jsonb_build_object(
      'd6600000-0000-4000-8000-000000000201', jsonb_build_object('heroTitle', 'Published audit snapshot')
    )
  );
  perform public.save_commerce_storefront_theme_draft(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000201',
    v_settings,
    '{}'::jsonb
  );
  begin
    perform public.save_commerce_storefront_theme_draft(
      'd6600000-0000-4000-8000-000000000101',
      'd6600000-0000-4000-8000-000000000201',
      jsonb_build_object('storefrontDrafts', jsonb_build_object(
        'd6600000-0000-4000-8000-000000000201', jsonb_build_object('heroTitle', 'Stale draft')
      )),
      '{}'::jsonb
    );
    raise exception 'Stale editor settings were allowed to overwrite a newer draft';
  exception when serialization_failure then null;
  end;

  v_publication_id := public.publish_commerce_storefront_theme(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000201',
    v_settings,
    v_settings,
    'd6600000-0000-4000-8000-000000000701'
  );
  select deployment_status into v_deployment_status
  from public.commerce_storefront_publications where id = v_publication_id;
  if v_deployment_status <> 'not_required' then
    raise exception 'Data-backed storefront publish incorrectly reported an application deployment';
  end if;
  if not exists (
    select 1 from public.commerce_sales_channels
    where id='d6600000-0000-4000-8000-000000000301'
      and settings #>> '{storefronts,d6600000-0000-4000-8000-000000000201,heroTitle}' = 'Published audit snapshot'
  ) then raise exception 'Published theme was not saved atomically with its audit event'; end if;

  perform public.set_commerce_store_publication(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000201',
    false
  );
  select status into v_channel_status from public.commerce_sales_channels
  where id='d6600000-0000-4000-8000-000000000301';
  if v_channel_status <> 'active' then raise exception 'Unpublishing one store disabled another active storefront'; end if;

  perform public.set_commerce_store_publication(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000202',
    false
  );
  select status into v_channel_status from public.commerce_sales_channels
  where id='d6600000-0000-4000-8000-000000000301';
  if v_channel_status <> 'draft' then raise exception 'Online channel remained active after all stores were unpublished'; end if;

  v_catalog := public.get_commerce_storefront('publish-test','main');
  if v_catalog is not null then raise exception 'Unpublished storefront remained publicly visible'; end if;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','d6600000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"d6600000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
begin
  begin
    perform public.publish_commerce_storefront_theme(
      'd6600000-0000-4000-8000-000000000101',
      'd6600000-0000-4000-8000-000000000201',
      jsonb_build_object('storefronts', jsonb_build_object(
        'd6600000-0000-4000-8000-000000000201', jsonb_build_object('heroTitle', 'Unauthorized publish')
      )),
      '{}'::jsonb,
      'd6600000-0000-4000-8000-000000000702'
    );
    raise exception 'Staff member was able to publish a storefront';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
rollback;
