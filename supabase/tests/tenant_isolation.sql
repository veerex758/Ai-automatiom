begin;

insert into auth.users(id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values
  ('d2200000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'commerce-tenant-a@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('d2200000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'commerce-tenant-b@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id, name, slug, created_by)
values
  ('d2200000-0000-4000-8000-000000000101', 'Tenant A Test', 'tenant-a-test', 'd2200000-0000-4000-8000-000000000001'),
  ('d2200000-0000-4000-8000-000000000102', 'Tenant B Test', 'tenant-b-test', 'd2200000-0000-4000-8000-000000000002');

insert into public.commerce_workspace_members(workspace_id, user_id, role)
values
  ('d2200000-0000-4000-8000-000000000101', 'd2200000-0000-4000-8000-000000000001', 'owner'),
  ('d2200000-0000-4000-8000-000000000102', 'd2200000-0000-4000-8000-000000000002', 'owner');

insert into public.commerce_products(id, workspace_id, title, status)
values
  ('d2200000-0000-4000-8000-000000000201', 'd2200000-0000-4000-8000-000000000101', 'Tenant A Product', 'active'),
  ('d2200000-0000-4000-8000-000000000202', 'd2200000-0000-4000-8000-000000000102', 'Tenant B Product', 'active');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'd2200000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"d2200000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}', true);

do $$
declare
  v_count integer;
  v_updated integer;
  v_new_workspace uuid;
begin
  select count(*) into v_count from public.commerce_products;
  if v_count <> 1 then raise exception 'Tenant A could read % product rows; expected exactly 1', v_count; end if;

  select count(*) into v_count from public.commerce_workspaces;
  if v_count <> 1 then raise exception 'Tenant A could read % workspaces; expected exactly 1', v_count; end if;

  update public.commerce_products set title = 'Cross-tenant mutation'
  where workspace_id = 'd2200000-0000-4000-8000-000000000102';
  get diagnostics v_updated = row_count;
  if v_updated <> 0 then raise exception 'Tenant A updated Tenant B data'; end if;

  begin
    insert into public.commerce_products(workspace_id, title)
    values ('d2200000-0000-4000-8000-000000000102', 'Forbidden cross-tenant insert');
    raise exception 'Tenant A inserted data into Tenant B';
  exception when insufficient_privilege then
    null;
  end;

  v_new_workspace := public.create_additional_commerce_workspace('Tenant A Extra', 'tenant-a-extra', 'NGN');
  if v_new_workspace = 'd2200000-0000-4000-8000-000000000101'::uuid then
    raise exception 'Adding a business returned the original workspace instead of creating a separate workspace';
  end if;
  if not exists (
    select 1 from public.commerce_workspace_members
    where workspace_id = v_new_workspace
      and user_id = 'd2200000-0000-4000-8000-000000000001'
      and role = 'owner'
  ) then raise exception 'Additional workspace bootstrap did not attach the authenticated caller as owner'; end if;
  select count(*) into v_count
  from public.commerce_workspace_members
  where user_id = 'd2200000-0000-4000-8000-000000000001';
  if v_count <> 2 then
    raise exception 'Owner has % workspace memberships after adding a business; expected 2', v_count;
  end if;
  select count(*) into v_count from public.commerce_workspaces;
  if v_count <> 2 then
    raise exception 'Owner can see % workspaces after adding a business; expected 2', v_count;
  end if;
end;
$$;

select set_config('request.jwt.claim.sub', 'd2200000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claims', '{"sub":"d2200000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}', true);

do $$
declare
  v_count integer;
begin
  select count(*) into v_count from public.commerce_products;
  if v_count <> 1 then raise exception 'Tenant B could read % product rows; expected exactly 1', v_count; end if;

  select count(*) into v_count from public.commerce_workspaces;
  if v_count <> 1 then raise exception 'Tenant B could read % workspaces; expected exactly 1', v_count; end if;

  begin
    insert into public.commerce_products(workspace_id, title)
    values ('d2200000-0000-4000-8000-000000000101', 'Reverse forbidden insert');
    raise exception 'Tenant B inserted data into Tenant A';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

reset role;
rollback;
