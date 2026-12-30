begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
 ('e7600000-0000-4000-8000-000000000001','authenticated','authenticated','multi-owner-a@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('e7600000-0000-4000-8000-000000000002','authenticated','authenticated','multi-owner-b@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('e7600000-0000-4000-8000-000000000003','authenticated','authenticated','multi-purchasing-manager@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('e7600000-0000-4000-8000-000000000004','authenticated','authenticated','multi-warehouse-operator@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('e7600000-0000-4000-8000-000000000005','authenticated','authenticated','multi-staff-directory-reader@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict(id) do nothing;

set local role service_role;
insert into public.commerce_workspaces(id,name,slug,created_by,default_currency,public_id)
values
 ('e7600000-0000-4000-8000-000000000101','Business A','business-a','e7600000-0000-4000-8000-000000000001','NGN','BIZ-8000000000000101'),
 ('e7600000-0000-4000-8000-000000000102','Business B','business-b','e7600000-0000-4000-8000-000000000002','NGN','BIZ-8000000000000102');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
 ('e7600000-0000-4000-8000-000000000101','e7600000-0000-4000-8000-000000000001','owner'),
 ('e7600000-0000-4000-8000-000000000101','e7600000-0000-4000-8000-000000000003','purchasing_manager'),
 ('e7600000-0000-4000-8000-000000000101','e7600000-0000-4000-8000-000000000004','warehouse_operator'),
 ('e7600000-0000-4000-8000-000000000102','e7600000-0000-4000-8000-000000000002','owner');

insert into public.commerce_workspace_roles(id,workspace_id,name,slug,description,created_by)
values (
 'e7600000-0000-4000-8000-000000000103',
 'e7600000-0000-4000-8000-000000000101',
 'Staff Directory Reader','staff-directory-reader',
 'May view workspace staff assignments',
 'e7600000-0000-4000-8000-000000000001'
);
insert into public.commerce_workspace_role_permissions(workspace_id,role_id,permission_key,granted)
values ('e7600000-0000-4000-8000-000000000101','e7600000-0000-4000-8000-000000000103','staff.read',true);
insert into public.commerce_workspace_members(workspace_id,user_id,role,custom_role_id)
values ('e7600000-0000-4000-8000-000000000101','e7600000-0000-4000-8000-000000000005','custom','e7600000-0000-4000-8000-000000000103');

insert into public.commerce_chart_of_accounts(workspace_id,code,name,account_type,normal_balance,is_active)
values ('e7600000-0000-4000-8000-000000000101','1100','Supplier payment clearing','asset','debit',true);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','e7600000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"e7600000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_additional uuid;
  v_count integer;
  v_invitation record;
begin
  v_additional := public.create_additional_commerce_workspace('Business A Two','business-a-two','NGN');
  select count(*) into v_count from public.commerce_workspaces
  where created_by=auth.uid();
  if v_count <> 2 then raise exception 'One authenticated account could not own two separate workspaces'; end if;
  if not exists (
    select 1 from public.commerce_workspace_members
    where workspace_id=v_additional and user_id=auth.uid() and role='owner'
  ) then raise exception 'Additional workspace did not establish its owner membership'; end if;
  if not exists (
    select 1 from public.commerce_stores where workspace_id=v_additional and slug='main'
  ) then raise exception 'Additional workspace did not create its initial store'; end if;

  select * into v_invitation from public.create_commerce_workspace_invitation(
    'e7600000-0000-4000-8000-000000000101',
    'multi-owner-b@example.invalid',
    'purchasing_manager',
    repeat('a',64)
  );
  if v_invitation.id is null then raise exception 'Workspace owner could not invite an account already in another workspace'; end if;
end;
$$;

-- A custom role with staff.read may see the workspace directory, but may not
-- cross workspaces. A purchasing manager without staff.read sees only self.
select set_config('request.jwt.claim.sub','e7600000-0000-4000-8000-000000000005',true);
select set_config('request.jwt.claims','{"sub":"e7600000-0000-4000-8000-000000000005","role":"authenticated","aud":"authenticated"}',true);
do $$
declare v_directory_count integer; v_other_count integer;
begin
  select count(*) into v_directory_count from public.commerce_workspace_members
  where workspace_id='e7600000-0000-4000-8000-000000000101';
  select count(*) into v_other_count from public.commerce_workspace_members
  where workspace_id='e7600000-0000-4000-8000-000000000102';
  if v_directory_count <> 4 then
    raise exception 'Custom staff.read role must see all workspace members';
  end if;
  if v_other_count <> 0 then
    raise exception 'Custom staff.read role must not read another workspace directory';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub','e7600000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"e7600000-0000-4000-8000-000000000003","role":"authenticated","aud":"authenticated"}',true);
do $$
declare v_count integer;
begin
  select count(*) into v_count from public.commerce_workspace_members
  where workspace_id='e7600000-0000-4000-8000-000000000101';
  if v_count <> 1 then
    raise exception 'Purchasing manager without staff.read must only read their own membership';
  end if;
end;
$$;


do $$
declare v_count integer;
begin
  if not exists (
    select 1 from public.get_commerce_supplier_payment_accounts(
      'e7600000-0000-4000-8000-000000000101'
    ) where code='1100' and name='Supplier payment clearing' and currency='NGN'
  ) then raise exception 'Purchasing manager could not read the minimal supplier payment account list'; end if;
end;
$$;

select set_config('request.jwt.claim.sub','e7600000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"sub":"e7600000-0000-4000-8000-000000000004","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_denied boolean := false;
begin
  begin
    perform * from public.get_commerce_supplier_payment_accounts(
      'e7600000-0000-4000-8000-000000000101'
    );
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'Warehouse operator could read supplier payment accounts without purchasing.pay'; end if;
end;
$$;

select set_config('request.jwt.claim.sub','e7600000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"e7600000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_workspace uuid; v_count integer;
begin
  v_workspace := public.accept_commerce_workspace_invitation(repeat('a',64));
  if v_workspace <> 'e7600000-0000-4000-8000-000000000101'::uuid then
    raise exception 'Existing workspace member could not accept a second-workspace invitation';
  end if;
  select count(*) into v_count from public.commerce_workspace_members where user_id=auth.uid();
  if v_count <> 2 then raise exception 'Invitation acceptance did not preserve both workspace memberships'; end if;
end;
$$;

reset role;
rollback;
