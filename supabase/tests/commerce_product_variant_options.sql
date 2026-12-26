begin;
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('fb000000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-options-test@example.invalid','',now(),
  '{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;
insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('fb000000-0000-4000-8000-000000000101','Options test','options-test','fb000000-0000-4000-8000-000000000001','NGN');
insert into public.commerce_workspace_members(workspace_id,user_id,role)
values ('fb000000-0000-4000-8000-000000000101','fb000000-0000-4000-8000-000000000001','owner');
insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('fb000000-0000-4000-8000-000000000201','fb000000-0000-4000-8000-000000000101','Main');
insert into public.commerce_products(id,workspace_id,title,status)
values ('fb000000-0000-4000-8000-000000000301','fb000000-0000-4000-8000-000000000101','T-shirt','active');
set local role authenticated;
select set_config('request.jwt.claim.sub','fb000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"fb000000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);
do $$
declare
  v_variant uuid;
  v_updated boolean;
begin
  v_variant := public.create_commerce_product_variant_with_options(
    'fb000000-0000-4000-8000-000000000101',
    'fb000000-0000-4000-8000-000000000301',
    'Blue / Large',
    'OPT-BL',
    4500,
    'fb000000-0000-4000-8000-000000000201',
    4,
    '{"Colour":"Blue","Size":"Large"}'::jsonb
  );
  if not exists (
    select 1 from public.commerce_product_variants
    where id = v_variant and option_values = '{"Colour":"Blue","Size":"Large"}'::jsonb
  ) then raise exception 'Variant option values were not saved'; end if;

  v_updated := public.update_commerce_product_variant_with_options(
    'fb000000-0000-4000-8000-000000000101',
    'fb000000-0000-4000-8000-000000000301',
    v_variant,
    'Blue / XL',
    'OPT-BXL',
    4700,
    '{"Colour":"Blue","Size":"XL"}'::jsonb
  );
  if v_updated is not true or not exists (
    select 1 from public.commerce_product_variants
    where id = v_variant and title = 'Blue / XL'
      and option_values = '{"Colour":"Blue","Size":"XL"}'::jsonb and price_minor = 4700
  ) then raise exception 'Variant option values were not updated'; end if;

  begin
    perform public.update_commerce_product_variant_with_options(
      'fb000000-0000-4000-8000-000000000101',
      'fb000000-0000-4000-8000-000000000301',
      v_variant,
      'Invalid',
      'OPT-INVALID',
      4000,
      '{"Colour":"<script>"}'::jsonb
    );
    raise exception 'Unsafe variant option value was accepted';
  exception when invalid_parameter_value then null;
  end;
end;
$$;
reset role;
rollback;
