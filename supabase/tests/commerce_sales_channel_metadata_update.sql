-- Regression test for owner/admin sales-channel metadata UPDATE permissions.
-- Runs against the disposable local database; all fixtures are rolled back.
begin;

insert into auth.users(
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
  ('dd420000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'channel-owner@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('dd420000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'channel-admin@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('dd420000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'channel-manager@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('dd420000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'channel-cashier@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('dd420000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'channel-staff@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('dd420000-0000-4000-8000-000000000006', 'authenticated', 'authenticated', 'channel-other-owner@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now());

insert into public.commerce_workspaces(id, name, slug, created_by, default_currency)
values
  ('dd420000-0000-4000-8000-000000000101', 'Channel Policy A', 'channel-policy-a', 'dd420000-0000-4000-8000-000000000001', 'NGN'),
  ('dd420000-0000-4000-8000-000000000102', 'Channel Policy B', 'channel-policy-b', 'dd420000-0000-4000-8000-000000000006', 'NGN');

insert into public.commerce_workspace_members(workspace_id, user_id, role)
values
  ('dd420000-0000-4000-8000-000000000101', 'dd420000-0000-4000-8000-000000000001', 'owner'),
  ('dd420000-0000-4000-8000-000000000101', 'dd420000-0000-4000-8000-000000000002', 'admin'),
  ('dd420000-0000-4000-8000-000000000101', 'dd420000-0000-4000-8000-000000000003', 'manager'),
  ('dd420000-0000-4000-8000-000000000101', 'dd420000-0000-4000-8000-000000000004', 'cashier'),
  ('dd420000-0000-4000-8000-000000000101', 'dd420000-0000-4000-8000-000000000005', 'staff'),
  ('dd420000-0000-4000-8000-000000000102', 'dd420000-0000-4000-8000-000000000006', 'owner');

insert into public.commerce_sales_channels(id, workspace_id, kind, display_name, status, settings)
values
  ('dd420000-0000-4000-8000-000000000201', 'dd420000-0000-4000-8000-000000000101', 'online_store', 'Channel A', 'active', '{"private":"secret"}'::jsonb),
  ('dd420000-0000-4000-8000-000000000202', 'dd420000-0000-4000-8000-000000000102', 'online_store', 'Channel B', 'active', '{}'::jsonb);

do $privileges$
begin
  if has_column_privilege('authenticated', 'public.commerce_sales_channels', 'display_name', 'UPDATE') is not true
     or has_column_privilege('authenticated', 'public.commerce_sales_channels', 'status', 'UPDATE') is not true then
    raise exception 'Authenticated role must retain UPDATE on display_name and status';
  end if;
  if has_column_privilege('authenticated', 'public.commerce_sales_channels', 'settings', 'UPDATE') is true then
    raise exception 'Authenticated role must not have UPDATE privilege on settings';
  end if;
end;
$privileges$;

set local role authenticated;

do $matrix$
declare
  v_case record;
  v_rows integer;
begin
  for v_case in
    select * from (values
      ('dd420000-0000-4000-8000-000000000001'::uuid, 'owner'::text),
      ('dd420000-0000-4000-8000-000000000002'::uuid, 'admin'::text),
      ('dd420000-0000-4000-8000-000000000003'::uuid, 'manager'::text),
      ('dd420000-0000-4000-8000-000000000004'::uuid, 'cashier'::text),
      ('dd420000-0000-4000-8000-000000000005'::uuid, 'staff'::text),
      ('dd420000-0000-4000-8000-000000000006'::uuid, 'other-workspace-owner'::text)
    ) as roles(user_id, role_name)
  loop
    perform set_config('request.jwt.claim.sub', v_case.user_id::text, true);
    perform set_config(
      'request.jwt.claims',
      jsonb_build_object('sub', v_case.user_id::text, 'role', 'authenticated', 'aud', 'authenticated')::text,
      true
    );

    update public.commerce_sales_channels
    set display_name = 'Updated by ' || v_case.role_name,
        status = 'draft'
    where id = 'dd420000-0000-4000-8000-000000000201';
    get diagnostics v_rows = row_count;

    if v_case.role_name in ('owner', 'admin') then
      if v_rows <> 1 then
        raise exception '% should update permitted channel metadata; affected % rows', v_case.role_name, v_rows;
      end if;
    elsif v_rows <> 0 then
      raise exception '% must not update channel metadata; affected % rows', v_case.role_name, v_rows;
    end if;

    begin
      update public.commerce_sales_channels
      set settings = '{"browser":"write"}'::jsonb
      where id = 'dd420000-0000-4000-8000-000000000201';
      raise exception '% unexpectedly updated private settings directly', v_case.role_name;
    exception when insufficient_privilege then
      null;
    end;
  end loop;
end;
$matrix$;

rollback;
