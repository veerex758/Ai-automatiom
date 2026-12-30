-- Every authenticated Commerce account and business workspace receives
-- a stable, human-readable identifier that does not reveal auth UUIDs.

begin;

insert into auth.users(
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
)
values
  ('e1100000-0000-4000-8000-000000000001','authenticated','authenticated','account-id-a@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('e1100000-0000-4000-8000-000000000002','authenticated','authenticated','account-id-b@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now());

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values
  ('e1100000-0000-4000-8000-000000000101','Account A Business','account-a-business','e1100000-0000-4000-8000-000000000001','NGN'),
  ('e1100000-0000-4000-8000-000000000102','Account B Business','account-b-business','e1100000-0000-4000-8000-000000000002','NGN');

do $$
declare
  v_account_a text;
  v_account_b text;
  v_business_a text;
  v_business_b text;
begin
  select account_id into v_account_a from public.commerce_accounts
  where user_id='e1100000-0000-4000-8000-000000000001';
  select account_id into v_account_b from public.commerce_accounts
  where user_id='e1100000-0000-4000-8000-000000000002';
  select public_id into v_business_a from public.commerce_workspaces
  where id='e1100000-0000-4000-8000-000000000101';
  select public_id into v_business_b from public.commerce_workspaces
  where id='e1100000-0000-4000-8000-000000000102';

  if v_account_a is null or v_account_a !~ '^NGA-[A-F0-9]{16}$' then
    raise exception 'First account did not receive the expected permanent NGA identifier';
  end if;
  if v_account_b is null or v_account_b !~ '^NGA-[A-F0-9]{16}$' then
    raise exception 'Second account did not receive the expected permanent NGA identifier';
  end if;
  if v_account_a = v_account_b then raise exception 'Two accounts received the same account ID'; end if;
  if v_business_a is null or v_business_a !~ '^BIZ-[A-F0-9]{16}$' then
    raise exception 'First workspace did not receive the expected permanent BIZ identifier';
  end if;
  if v_business_b is null or v_business_b !~ '^BIZ-[A-F0-9]{16}$' then
    raise exception 'Second workspace did not receive the expected permanent BIZ identifier';
  end if;
  if v_business_a = v_business_b then raise exception 'Two workspaces received the same business ID'; end if;
  if v_account_a = 'e1100000-0000-4000-8000-000000000001' then
    raise exception 'Public account ID exposed the internal Auth UUID';
  end if;

  begin
    update public.commerce_accounts
    set account_id = 'NGA-FFFFFFFFFFFFFFFF'
    where user_id = 'e1100000-0000-4000-8000-000000000001';
    raise exception 'Account ID was mutable';
  exception when object_not_in_prerequisite_state then
    null;
  end;

  begin
    update public.commerce_workspaces
    set public_id = 'BIZ-FFFFFFFFFFFFFFFF'
    where id = 'e1100000-0000-4000-8000-000000000101';
    raise exception 'Business ID was mutable';
  exception when object_not_in_prerequisite_state then
    null;
  end;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub','e1100000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"e1100000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_count integer;
begin
  select count(*) into v_count from public.commerce_accounts;
  if v_count <> 1 then
    raise exception 'Account A could read % account identifiers; expected only its own',v_count;
  end if;
  if has_table_privilege('anon','public.commerce_accounts','select')
    or not has_table_privilege('authenticated','public.commerce_accounts','select') then
    raise exception 'Account identifiers must be readable only through authenticated owner-scoped RLS';
  end if;
  if has_table_privilege('authenticated','public.commerce_accounts','insert')
    or has_table_privilege('authenticated','public.commerce_accounts','update')
    or has_table_privilege('authenticated','public.commerce_accounts','delete')
    or not has_table_privilege('service_role','public.commerce_accounts','select')
    or has_table_privilege('service_role','public.commerce_accounts','insert')
    or has_table_privilege('service_role','public.commerce_accounts','update')
    or has_table_privilege('service_role','public.commerce_accounts','delete') then
    raise exception 'Account identifier ACL must be SELECT-only for authenticated and trusted service roles';
  end if;
end;
$$;

reset role;
rollback;
