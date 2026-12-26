-- Exhaustive permission helper matrix for all built-in Commerce workspace roles.
-- This test runs only against disposable local PostgreSQL and rolls all fixtures back.

begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
('e1300000-0000-4000-8000-000000000001','authenticated','authenticated','role-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
('e1300000-0000-4000-8000-000000000002','authenticated','authenticated','role-admin@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
('e1300000-0000-4000-8000-000000000003','authenticated','authenticated','role-manager@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
('e1300000-0000-4000-8000-000000000004','authenticated','authenticated','role-cashier@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
('e1300000-0000-4000-8000-000000000005','authenticated','authenticated','role-staff@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
('e1300000-0000-4000-8000-000000000006','authenticated','authenticated','role-warehouse_operator@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
('e1300000-0000-4000-8000-000000000007','authenticated','authenticated','role-inventory_clerk@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
('e1300000-0000-4000-8000-000000000008','authenticated','authenticated','role-purchasing_agent@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
('e1300000-0000-4000-8000-000000000009','authenticated','authenticated','role-purchasing_manager@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
('e1300000-0000-4000-8000-000000000010','authenticated','authenticated','role-finance_manager@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
('e1300000-0000-4000-8000-000000000011','authenticated','authenticated','role-accountant@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
('e1300000-0000-4000-8000-000000000012','authenticated','authenticated','role-sales_agent@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
('e1300000-0000-4000-8000-000000000013','authenticated','authenticated','role-customer_support@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
('e1300000-0000-4000-8000-000000000014','authenticated','authenticated','role-analyst@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('e1300000-0000-4000-8000-000000000101','Permission Matrix Test','permission-matrix-test',
  'e1300000-0000-4000-8000-000000000001','NGN')
on conflict (id) do nothing;

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
('e1300000-0000-4000-8000-000000000101','e1300000-0000-4000-8000-000000000001','owner'),
('e1300000-0000-4000-8000-000000000101','e1300000-0000-4000-8000-000000000002','admin'),
('e1300000-0000-4000-8000-000000000101','e1300000-0000-4000-8000-000000000003','manager'),
('e1300000-0000-4000-8000-000000000101','e1300000-0000-4000-8000-000000000004','cashier'),
('e1300000-0000-4000-8000-000000000101','e1300000-0000-4000-8000-000000000005','staff'),
('e1300000-0000-4000-8000-000000000101','e1300000-0000-4000-8000-000000000006','warehouse_operator'),
('e1300000-0000-4000-8000-000000000101','e1300000-0000-4000-8000-000000000007','inventory_clerk'),
('e1300000-0000-4000-8000-000000000101','e1300000-0000-4000-8000-000000000008','purchasing_agent'),
('e1300000-0000-4000-8000-000000000101','e1300000-0000-4000-8000-000000000009','purchasing_manager'),
('e1300000-0000-4000-8000-000000000101','e1300000-0000-4000-8000-000000000010','finance_manager'),
('e1300000-0000-4000-8000-000000000101','e1300000-0000-4000-8000-000000000011','accountant'),
('e1300000-0000-4000-8000-000000000101','e1300000-0000-4000-8000-000000000012','sales_agent'),
('e1300000-0000-4000-8000-000000000101','e1300000-0000-4000-8000-000000000013','customer_support'),
('e1300000-0000-4000-8000-000000000101','e1300000-0000-4000-8000-000000000014','analyst')
on conflict (workspace_id,user_id) do update set role=excluded.role,custom_role_id=null;

set local role authenticated;
do $$
declare
  v_role record;
  v_permission record;
  v_expected boolean;
  v_actual boolean;
  v_allowed text[];
begin
  for v_role in
    select * from (values
      ('owner','e1300000-0000-4000-8000-000000000001'::uuid),
      ('admin','e1300000-0000-4000-8000-000000000002'::uuid),
      ('manager','e1300000-0000-4000-8000-000000000003'::uuid),
      ('cashier','e1300000-0000-4000-8000-000000000004'::uuid),
      ('staff','e1300000-0000-4000-8000-000000000005'::uuid),
      ('warehouse_operator','e1300000-0000-4000-8000-000000000006'::uuid),
      ('inventory_clerk','e1300000-0000-4000-8000-000000000007'::uuid),
      ('purchasing_agent','e1300000-0000-4000-8000-000000000008'::uuid),
      ('purchasing_manager','e1300000-0000-4000-8000-000000000009'::uuid),
      ('finance_manager','e1300000-0000-4000-8000-000000000010'::uuid),
      ('accountant','e1300000-0000-4000-8000-000000000011'::uuid),
      ('sales_agent','e1300000-0000-4000-8000-000000000012'::uuid),
      ('customer_support','e1300000-0000-4000-8000-000000000013'::uuid),
      ('analyst','e1300000-0000-4000-8000-000000000014'::uuid)
    ) as r(role,user_id)
  loop
    perform set_config('request.jwt.claim.sub',v_role.user_id::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object(
      'sub',v_role.user_id::text,'role','authenticated','aud','authenticated'
    )::text,true);

    v_allowed:=case v_role.role
      when 'manager' then array[
        'suppliers.read','suppliers.manage','purchasing.read','purchasing.manage','purchasing.receive',
        'crm.read','crm.manage','inventory.read','inventory.count','inventory.transfer','inventory.adjust',
        'orders.read','orders.manage','reports.read','integrations.read','automation.read'
      ]::text[]
      when 'warehouse_operator' then array[
        'inventory.read','inventory.count','inventory.transfer','purchasing.read','purchasing.receive'
      ]::text[]
      when 'inventory_clerk' then array['inventory.read','inventory.count']::text[]
      when 'purchasing_agent' then array[
        'suppliers.read','suppliers.manage','purchasing.read','purchasing.manage','purchasing.receive','reports.read'
      ]::text[]
      when 'purchasing_manager' then array[
        'suppliers.read','suppliers.manage','purchasing.read','purchasing.manage','purchasing.approve',
        'purchasing.receive','purchasing.pay','reports.read'
      ]::text[]
      when 'finance_manager' then array[
        'suppliers.read','purchasing.read','purchasing.pay','finance.read','finance.manage',
        'finance.approve','finance.reconcile','reports.read','integrations.read'
      ]::text[]
      when 'accountant' then array[
        'purchasing.read','finance.read','finance.manage','finance.reconcile','reports.read'
      ]::text[]
      when 'sales_agent' then array['crm.read','crm.manage','orders.read','reports.read']::text[]
      when 'customer_support' then array['crm.read','crm.manage','orders.read']::text[]
      when 'analyst' then array['reports.read','finance.read','purchasing.read','inventory.read']::text[]
      else array[]::text[]
    end;

    for v_permission in select unnest(array[
      'staff.read','staff.manage','suppliers.read','suppliers.manage','purchasing.read','purchasing.manage','purchasing.approve','purchasing.receive','purchasing.pay','crm.read','crm.manage','finance.read','finance.manage','finance.approve','finance.reconcile','reports.read','integrations.read','integrations.manage','integrations.test','automation.read','automation.manage','inventory.read','inventory.count','inventory.transfer','inventory.adjust','orders.read','orders.manage'
    ]::text[]) as permission_key
    loop
      v_expected:=v_role.role in ('owner','admin') or v_permission.permission_key=any(v_allowed);
      v_actual:=commerce_private.has_workspace_permission(
        'e1300000-0000-4000-8000-000000000101',v_permission.permission_key
      );
      if v_actual is distinct from v_expected then
        raise exception 'Role permission mismatch: role %, permission %, expected %, actual %',
          v_role.role,v_permission.permission_key,v_expected,v_actual;
      end if;
    end loop;
  end loop;
end;
$$;

reset role;
rollback;
