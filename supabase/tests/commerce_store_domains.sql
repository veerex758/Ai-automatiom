begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('d4500000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-domains-test@example.invalid','',now(),
  '{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by)
values ('d4500000-0000-4000-8000-000000000101','Domain Test Workspace','domain-test-workspace','d4500000-0000-4000-8000-000000000001');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values ('d4500000-0000-4000-8000-000000000101','d4500000-0000-4000-8000-000000000001','owner');

insert into public.commerce_stores(id,workspace_id,name,slug,status)
values ('d4500000-0000-4000-8000-000000000201','d4500000-0000-4000-8000-000000000101','Domain Test Store','domain-test-store','active');

set local role service_role;
insert into public.commerce_store_domains(
  id,workspace_id,store_id,domain,workspace_slug,store_slug,status,vercel_verified,dns_verified
)
values
 ('d4500000-0000-4000-8000-000000000301','d4500000-0000-4000-8000-000000000101',
  'd4500000-0000-4000-8000-000000000201','shop.domain-test.example','domain-test-workspace','domain-test-store','active',true,true),
 ('d4500000-0000-4000-8000-000000000302','d4500000-0000-4000-8000-000000000101',
  'd4500000-0000-4000-8000-000000000201','pending.domain-test.example','domain-test-workspace','domain-test-store','pending_dns',false,false);

reset role;
set local role anon;

do $$
declare
  v_count integer;
  v_status text;
  v_workspace_slug text;
  v_store_slug text;
begin
  select count(*) into v_count from public.commerce_store_domains
  where domain = 'shop.domain-test.example';
  if v_count <> 1 then raise exception 'Anonymous storefront routing could not find the active host'; end if;

  select workspace_slug, store_slug into v_workspace_slug, v_store_slug
  from public.resolve_commerce_storefront_domain('shop.domain-test.example');
  if v_workspace_slug <> 'domain-test-workspace' or v_store_slug <> 'domain-test-store' then
    raise exception 'Public host-resolution RPC did not return the active storefront route';
  end if;
  select count(*) into v_count from public.resolve_commerce_storefront_domain('pending.domain-test.example');
  if v_count <> 0 then raise exception 'Pending custom domain was resolved publicly'; end if;

  begin
    perform ssl_expires_at from public.commerce_store_domains limit 1;
    raise exception 'Anonymous role can read internal SSL monitoring details';
  exception when insufficient_privilege then null;
  end;

  select status into v_status from public.commerce_store_domains
  where domain = 'pending.domain-test.example';
  if v_status is not null then raise exception 'Anonymous routing exposed a pending domain'; end if;

  begin
    perform required_dns_records from public.commerce_store_domains limit 1;
    raise exception 'Anonymous role can read internal DNS verification details';
  exception when insufficient_privilege then null;
  end;

  begin
    perform id from public.commerce_storefront_publications limit 1;
    raise exception 'Anonymous role can read private storefront publication history';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','d4500000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"d4500000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_count integer;
begin
  select count(*) into v_count from public.commerce_store_domains
  where workspace_id = 'd4500000-0000-4000-8000-000000000101';
  if v_count <> 2 then raise exception 'Workspace admin could not read its own domain records'; end if;

  begin
    insert into public.commerce_store_domains(workspace_id,store_id,domain,workspace_slug,store_slug)
    values ('d4500000-0000-4000-8000-000000000101','d4500000-0000-4000-8000-000000000201',
      'unauthorized.domain-test.example','domain-test-workspace','domain-test-store');
    raise exception 'Authenticated role can write custom domain records directly';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
set local role service_role;
update public.commerce_stores set status='paused'
where id='d4500000-0000-4000-8000-000000000201';

do $$
declare
  v_status text;
begin
  select status into v_status from public.commerce_store_domains
  where id='d4500000-0000-4000-8000-000000000301';
  if v_status <> 'disabled' then raise exception 'Pausing a store did not disable its custom domain route'; end if;

  begin
    update public.commerce_store_domains set status='active'
    where id='d4500000-0000-4000-8000-000000000301';
    raise exception 'A paused store domain was reactivated';
  exception when check_violation then null;
  end;
end;
$$;

reset role;
rollback;
