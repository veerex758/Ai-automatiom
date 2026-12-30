begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
 ('d9970000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-channel-owner-a@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d9970000-0000-4000-8000-000000000002','authenticated','authenticated','commerce-channel-staff-a@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d9970000-0000-4000-8000-000000000003','authenticated','authenticated','commerce-channel-owner-b@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict(id) do nothing;

set local role service_role;
insert into public.commerce_workspaces(id,name,slug,created_by,default_currency,public_id)
values
 ('d9970000-0000-4000-8000-000000000101','Channel Workspace A','channel-workspace-a','d9970000-0000-4000-8000-000000000001','NGN','BIZ-0000000000000201'),
 ('d9970000-0000-4000-8000-000000000102','Channel Workspace B','channel-workspace-b','d9970000-0000-4000-8000-000000000003','NGN','BIZ-0000000000000202');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
 ('d9970000-0000-4000-8000-000000000101','d9970000-0000-4000-8000-000000000001','owner'),
 ('d9970000-0000-4000-8000-000000000101','d9970000-0000-4000-8000-000000000002','staff'),
 ('d9970000-0000-4000-8000-000000000102','d9970000-0000-4000-8000-000000000003','owner');

insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status,settings)
values
 ('d9970000-0000-4000-8000-000000000201','d9970000-0000-4000-8000-000000000101','online_store','Workspace A Store','active','{"private_test_setting":"do-not-expose"}'::jsonb),
 ('d9970000-0000-4000-8000-000000000202','d9970000-0000-4000-8000-000000000102','online_store','Workspace B Store','active','{"private_test_setting":"other-tenant"}'::jsonb);

insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,metadata)
values
 ('d9970000-0000-4000-8000-000000000101','d9970000-0000-4000-8000-000000000001','security.test','test_record','{}'::jsonb),
 ('d9970000-0000-4000-8000-000000000102','d9970000-0000-4000-8000-000000000003','security.test','test_record','{}'::jsonb);

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','d9970000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"d9970000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_count integer; v_rows integer;
begin
 select count(*) into v_count from public.commerce_sales_channels
 where id='d9970000-0000-4000-8000-000000000201';
 if v_count <> 1 then raise exception 'Staff should retain safe channel metadata visibility'; end if;

 begin
   perform settings from public.commerce_sales_channels
   where id='d9970000-0000-4000-8000-000000000201';
   raise exception 'Staff can read private sales-channel settings JSON';
 exception when insufficient_privilege then null;
 end;

 begin
   update public.commerce_sales_channels set settings='{"tampered":true}'::jsonb
   where id='d9970000-0000-4000-8000-000000000201';
   raise exception 'Staff can update private sales-channel settings JSON';
 exception when insufficient_privilege then null;
 end;

 select count(*) into v_count from public.get_commerce_storefront_editor_settings('d9970000-0000-4000-8000-000000000101')
 where id='d9970000-0000-4000-8000-000000000201';
 if v_count <> 0 then raise exception 'Staff can read owner/admin storefront editor settings'; end if;

 select count(*) into v_count from public.commerce_audit_logs
 where workspace_id='d9970000-0000-4000-8000-000000000101' and action='security.test';
 if v_count <> 0 then raise exception 'Staff can read workspace audit logs'; end if;

 update public.commerce_sales_channels set display_name='Unauthorized label'
 where id='d9970000-0000-4000-8000-000000000201';
 get diagnostics v_rows = row_count;
 if v_rows <> 0 then raise exception 'Staff can update channel metadata'; end if;
end;
$$;

select set_config('request.jwt.claim.sub','d9970000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"d9970000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_count integer; v_rows integer;
begin
 select count(*) into v_count from public.get_commerce_storefront_editor_settings('d9970000-0000-4000-8000-000000000101')
 where id='d9970000-0000-4000-8000-000000000201';
 if v_count <> 1 then raise exception 'Owner cannot read storefront editor settings view'; end if;

 select count(*) into v_count from public.get_commerce_storefront_editor_settings('d9970000-0000-4000-8000-000000000102')
 where id='d9970000-0000-4000-8000-000000000202';
 if v_count <> 0 then raise exception 'Owner can read another workspace storefront settings'; end if;

 begin
   perform settings from public.commerce_sales_channels
   where id='d9970000-0000-4000-8000-000000000201';
   raise exception 'Owner can bypass narrow storefront settings view';
 exception when insufficient_privilege then null;
 end;

 select count(*) into v_count from public.commerce_audit_logs
 where workspace_id='d9970000-0000-4000-8000-000000000101' and action='security.test';
 if v_count <> 1 then raise exception 'Owner cannot read own audit logs'; end if;

 select count(*) into v_count from public.commerce_audit_logs
 where workspace_id='d9970000-0000-4000-8000-000000000102' and action='security.test';
 if v_count <> 0 then raise exception 'Owner can read another workspace audit logs'; end if;

 update public.commerce_sales_channels set display_name='Authorized label'
 where id='d9970000-0000-4000-8000-000000000201';
 get diagnostics v_rows = row_count;
 if v_rows <> 1 then raise exception 'Owner cannot update safe channel metadata'; end if;
end;
$$;

reset role;
rollback;
