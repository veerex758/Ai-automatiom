begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
 ('d9950000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-security-owner-a@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d9950000-0000-4000-8000-000000000002','authenticated','authenticated','commerce-security-staff-a@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d9950000-0000-4000-8000-000000000003','authenticated','authenticated','commerce-security-support-a@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d9950000-0000-4000-8000-000000000004','authenticated','authenticated','commerce-security-owner-b@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values
 ('d9950000-0000-4000-8000-000000000101','Security Workspace A','security-workspace-a','d9950000-0000-4000-8000-000000000001','NGN'),
 ('d9950000-0000-4000-8000-000000000102','Security Workspace B','security-workspace-b','d9950000-0000-4000-8000-000000000004','NGN');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
 ('d9950000-0000-4000-8000-000000000101','d9950000-0000-4000-8000-000000000001','owner'),
 ('d9950000-0000-4000-8000-000000000101','d9950000-0000-4000-8000-000000000002','staff'),
 ('d9950000-0000-4000-8000-000000000101','d9950000-0000-4000-8000-000000000003','customer_support'),
 ('d9950000-0000-4000-8000-000000000102','d9950000-0000-4000-8000-000000000004','owner');

insert into public.commerce_customers(id,workspace_id,full_name,email,phone)
values
 ('d9950000-0000-4000-8000-000000000201','d9950000-0000-4000-8000-000000000101','Workspace A Customer','a-customer@example.invalid','08000000001'),
 ('d9950000-0000-4000-8000-000000000202','d9950000-0000-4000-8000-000000000102','Workspace B Customer','b-customer@example.invalid','08000000002');

set local role authenticated;
select set_config('request.jwt.claim.sub','d9950000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"d9950000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_count integer; v_rows integer;
begin
 select count(*) into v_count from public.commerce_customers
 where id in ('d9950000-0000-4000-8000-000000000201','d9950000-0000-4000-8000-000000000202');
 if v_count <> 0 then raise exception 'Ordinary staff can read CRM customer records'; end if;

 update public.commerce_customers set full_name='Unauthorized Edit'
 where id='d9950000-0000-4000-8000-000000000201'
   and workspace_id='d9950000-0000-4000-8000-000000000101';
 get diagnostics v_rows = row_count;
 if v_rows <> 0 then raise exception 'Ordinary staff can update CRM customer records'; end if;

 begin
   insert into public.commerce_customers(workspace_id,full_name,email)
   values ('d9950000-0000-4000-8000-000000000101','Unauthorized Insert','unauthorized@example.invalid');
   raise exception 'Ordinary staff can insert CRM customer records';
 exception when insufficient_privilege then null;
 end;
end;
$$;

-- A CRM-enabled role retains same-workspace access but never crosses tenants.
select set_config('request.jwt.claim.sub','d9950000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"d9950000-0000-4000-8000-000000000003","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_count integer; v_rows integer;
begin
 select count(*) into v_count from public.commerce_customers
 where id in ('d9950000-0000-4000-8000-000000000201','d9950000-0000-4000-8000-000000000202');
 if v_count <> 1 then raise exception 'CRM-enabled support role did not see exactly its own workspace customer'; end if;

 update public.commerce_customers set full_name='Authorized Test Edit'
 where id='d9950000-0000-4000-8000-000000000201'
   and workspace_id='d9950000-0000-4000-8000-000000000101';
 get diagnostics v_rows = row_count;
 if v_rows <> 1 then raise exception 'CRM-enabled support role could not update its own workspace customer'; end if;

 update public.commerce_customers set full_name='Cross Tenant Edit'
 where id='d9950000-0000-4000-8000-000000000202'
   and workspace_id='d9950000-0000-4000-8000-000000000102';
 get diagnostics v_rows = row_count;
 if v_rows <> 0 then raise exception 'CRM-enabled support role accessed another workspace customer'; end if;
end;
$$;

reset role;

do $$
begin
 if exists (
   select 1 from pg_policies
   where schemaname='public' and tablename='commerce_customers' and cmd='ALL'
 ) then raise exception 'An overbroad ALL policy remains on commerce_customers'; end if;

 if exists (
   select 1
   from pg_proc p
   join pg_namespace n on n.oid=p.pronamespace
   join pg_trigger t on t.tgfoid=p.oid
   where not t.tgisinternal and n.nspname='commerce_private' and p.prosecdef
     and (
       has_function_privilege('anon',p.oid,'EXECUTE')
       or has_function_privilege('authenticated',p.oid,'EXECUTE')
       or has_function_privilege('service_role',p.oid,'EXECUTE')
     )
 ) then raise exception 'A SECURITY DEFINER trigger function remains directly executable by an API role'; end if;

 if exists (
   select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
   where n.nspname='public' and c.relkind in ('r','p') and not c.relrowsecurity
 ) then raise exception 'An exposed public table has RLS disabled'; end if;
end;
$$;


-- SECURITY DEFINER trigger functions must continue to execute through their
-- installed trigger binding even though API roles no longer have direct
-- EXECUTE grants on those trigger-only functions.
set local role service_role;
insert into public.commerce_workspaces(id,name,slug,created_by,default_currency,public_id)
values ('d9950000-0000-4000-8000-000000000103','Trigger Privilege Workspace','trigger-privilege-workspace',
        'd9950000-0000-4000-8000-000000000001','NGN','BIZ-0000000000000103');

do $trigger_test$
begin
 if not exists (
   select 1 from public.commerce_chart_of_accounts
   where workspace_id='d9950000-0000-4000-8000-000000000103' and code='1000'
 ) then raise exception 'Chart-of-accounts seed trigger failed after direct EXECUTE revoke'; end if;
 if not exists (
   select 1 from public.commerce_automation_schedules
   where workspace_id='d9950000-0000-4000-8000-000000000103'
 ) then raise exception 'Automation schedule seed trigger failed after direct EXECUTE revoke'; end if;
 if not exists (
   select 1 from public.commerce_integrations
   where workspace_id='d9950000-0000-4000-8000-000000000103' and provider='paystack'
 ) then raise exception 'Integration seed trigger failed after direct EXECUTE revoke'; end if;
end;
$trigger_test$;
reset role;

rollback;
