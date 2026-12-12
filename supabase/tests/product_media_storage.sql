begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
  ('d8800000-0000-4000-8000-000000000001','authenticated','authenticated','media-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('d8800000-0000-4000-8000-000000000002','authenticated','authenticated','media-staff@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('d8800000-0000-4000-8000-000000000003','authenticated','authenticated','media-other@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values
  ('d8800000-0000-4000-8000-000000000101','Media Workspace','media-workspace','d8800000-0000-4000-8000-000000000001','NGN'),
  ('d8800000-0000-4000-8000-000000000102','Other Workspace','other-media-workspace','d8800000-0000-4000-8000-000000000003','NGN');
insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
  ('d8800000-0000-4000-8000-000000000101','d8800000-0000-4000-8000-000000000001','owner'),
  ('d8800000-0000-4000-8000-000000000101','d8800000-0000-4000-8000-000000000002','staff'),
  ('d8800000-0000-4000-8000-000000000102','d8800000-0000-4000-8000-000000000003','owner');
insert into public.commerce_products(id,workspace_id,title,status)
values
  ('d8800000-0000-4000-8000-000000000501','d8800000-0000-4000-8000-000000000101','Media test product','draft'),
  ('d8800000-0000-4000-8000-000000000502','d8800000-0000-4000-8000-000000000102','Other test product','draft');

-- Owner may store media under this exact workspace/product folder.
set local role authenticated;
select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

insert into storage.objects(bucket_id,name)
values ('commerce-product-media','d8800000-0000-4000-8000-000000000101/d8800000-0000-4000-8000-000000000501/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png');

do $$
declare
  v_previous text;
begin
  v_previous := public.set_commerce_product_media(
    'd8800000-0000-4000-8000-000000000101',
    'd8800000-0000-4000-8000-000000000501',
    'd8800000-0000-4000-8000-000000000101/d8800000-0000-4000-8000-000000000501/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png'
  );
  if v_previous is not null then raise exception 'New product unexpectedly had previous media'; end if;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_count integer;
begin
  select count(*) into v_count from storage.objects
  where bucket_id='commerce-product-media'
    and name='d8800000-0000-4000-8000-000000000101/d8800000-0000-4000-8000-000000000501/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png';
  if v_count <> 1 then raise exception 'Workspace member could not read its private product media object'; end if;

  begin
    perform public.set_commerce_product_media(
      'd8800000-0000-4000-8000-000000000101',
      'd8800000-0000-4000-8000-000000000501',
      'd8800000-0000-4000-8000-000000000101/d8800000-0000-4000-8000-000000000501/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png'
    );
    raise exception 'Ordinary staff could change product media';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into storage.objects(bucket_id,name)
    values ('commerce-product-media','d8800000-0000-4000-8000-000000000101/d8800000-0000-4000-8000-000000000501/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.png');
    raise exception 'Ordinary staff could upload product media';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000003","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_count integer;
begin
  select count(*) into v_count from storage.objects
  where bucket_id='commerce-product-media'
    and name='d8800000-0000-4000-8000-000000000101/d8800000-0000-4000-8000-000000000501/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png';
  if v_count <> 0 then raise exception 'Unrelated workspace owner can read another workspace media'; end if;

  begin
    perform public.set_commerce_product_media(
      'd8800000-0000-4000-8000-000000000101',
      'd8800000-0000-4000-8000-000000000501',
      'd8800000-0000-4000-8000-000000000101/d8800000-0000-4000-8000-000000000501/cccccccc-cccc-4ccc-8ccc-cccccccccccc.png'
    );
    raise exception 'Unrelated workspace owner changed another workspace product media';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
rollback;
