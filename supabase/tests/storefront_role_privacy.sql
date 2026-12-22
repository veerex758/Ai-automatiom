-- Storefront role/privacy matrix. Runs only against the disposable local
-- PostgreSQL database created by Database CI. All fixtures are rolled back.
begin;

insert into auth.users(
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values
  ('da320000-0000-4000-8000-000000000001', 'authenticated', 'authenticated', 'storefront-owner@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('da320000-0000-4000-8000-000000000002', 'authenticated', 'authenticated', 'storefront-admin@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('da320000-0000-4000-8000-000000000003', 'authenticated', 'authenticated', 'storefront-manager@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('da320000-0000-4000-8000-000000000004', 'authenticated', 'authenticated', 'storefront-cashier@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('da320000-0000-4000-8000-000000000005', 'authenticated', 'authenticated', 'storefront-staff@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now()),
  ('da320000-0000-4000-8000-000000000006', 'authenticated', 'authenticated', 'storefront-other-owner@example.invalid', '', now(), '{"provider":"email","providers":["email"]}', '{}', now(), now());

insert into public.commerce_workspaces(id, name, slug, created_by, default_currency)
values
  ('da320000-0000-4000-8000-000000000101', 'Storefront Matrix A', 'storefront-matrix-a', 'da320000-0000-4000-8000-000000000001', 'NGN'),
  ('da320000-0000-4000-8000-000000000102', 'Storefront Matrix B', 'storefront-matrix-b', 'da320000-0000-4000-8000-000000000006', 'NGN');

insert into public.commerce_workspace_members(workspace_id, user_id, role)
values
  ('da320000-0000-4000-8000-000000000101', 'da320000-0000-4000-8000-000000000001', 'owner'),
  ('da320000-0000-4000-8000-000000000101', 'da320000-0000-4000-8000-000000000002', 'admin'),
  ('da320000-0000-4000-8000-000000000101', 'da320000-0000-4000-8000-000000000003', 'manager'),
  ('da320000-0000-4000-8000-000000000101', 'da320000-0000-4000-8000-000000000004', 'cashier'),
  ('da320000-0000-4000-8000-000000000101', 'da320000-0000-4000-8000-000000000005', 'staff'),
  ('da320000-0000-4000-8000-000000000102', 'da320000-0000-4000-8000-000000000006', 'owner');

insert into public.commerce_stores(id, workspace_id, name, slug, status)
values
  ('da320000-0000-4000-8000-000000000201', 'da320000-0000-4000-8000-000000000101', 'Matrix A Store', 'main', 'active'),
  ('da320000-0000-4000-8000-000000000202', 'da320000-0000-4000-8000-000000000102', 'Matrix B Store', 'main', 'active');

insert into public.commerce_sales_channels(id, workspace_id, kind, display_name, status, settings)
values
  ('da320000-0000-4000-8000-000000000301', 'da320000-0000-4000-8000-000000000101', 'online_store', 'Matrix A Online Store', 'active', '{}'::jsonb),
  ('da320000-0000-4000-8000-000000000302', 'da320000-0000-4000-8000-000000000102', 'online_store', 'Matrix B Online Store', 'active', '{}'::jsonb);

-- Synthetic stored objects prove the private Storage bucket has no direct
-- client-role read/write policy. The HTTP media route is the only client path.
insert into storage.objects(bucket_id, name)
values
  ('commerce-storefront-media', 'da320000-0000-4000-8000-000000000101/da320000-0000-4000-8000-000000000201/da320000-0000-4000-8000-000000000401'),
  ('commerce-storefront-media', 'da320000-0000-4000-8000-000000000102/da320000-0000-4000-8000-000000000202/da320000-0000-4000-8000-000000000402');

do $bucket$
declare
  v_public boolean;
begin
  select public into v_public
  from storage.buckets
  where id = 'commerce-storefront-media';
  if not found or v_public is distinct from false then
    raise exception 'Storefront media bucket must exist and remain private';
  end if;
end;
$bucket$;

-- Owner can save a draft. Admin can save over it and publish. These calls prove
-- privileged mutations are available only through the guarded RPCs, not direct
-- table writes.
set local role authenticated;
select set_config('request.jwt.claim.sub', 'da320000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"da320000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}', true);

do $owner_save$
declare
  v_current jsonb;
  v_expected jsonb;
  v_draft jsonb := '{"heroTitle":"Owner private draft"}'::jsonb;
begin
  select settings into v_current
  from public.commerce_storefront_editor_settings
  where workspace_id = 'da320000-0000-4000-8000-000000000101'
    and kind = 'online_store';
  v_expected := jsonb_build_object(
    'published', v_current -> 'storefronts' -> 'da320000-0000-4000-8000-000000000201',
    'draft', v_current -> 'storefrontDrafts' -> 'da320000-0000-4000-8000-000000000201',
    'history', coalesce(v_current -> 'storefrontThemeHistory' -> 'da320000-0000-4000-8000-000000000201', '[]'::jsonb)
  );
  perform public.save_commerce_storefront_theme_draft(
    'da320000-0000-4000-8000-000000000101',
    'da320000-0000-4000-8000-000000000201',
    jsonb_build_object('storefrontDrafts', jsonb_build_object('da320000-0000-4000-8000-000000000201', v_draft)),
    v_expected
  );
end;
$owner_save$;

select set_config('request.jwt.claim.sub', 'da320000-0000-4000-8000-000000000002', true);
select set_config('request.jwt.claims', '{"sub":"da320000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}', true);

do $admin_save_publish$
declare
  v_current jsonb;
  v_expected jsonb;
  v_theme jsonb := '{"heroTitle":"Admin published storefront","brand":{"logoAssetId":"da320000-0000-4000-8000-000000000401"}}'::jsonb;
  v_publish_settings jsonb;
begin
  select settings into v_current
  from public.commerce_storefront_editor_settings
  where workspace_id = 'da320000-0000-4000-8000-000000000101'
    and kind = 'online_store';
  v_expected := jsonb_build_object(
    'published', v_current -> 'storefronts' -> 'da320000-0000-4000-8000-000000000201',
    'draft', v_current -> 'storefrontDrafts' -> 'da320000-0000-4000-8000-000000000201',
    'history', coalesce(v_current -> 'storefrontThemeHistory' -> 'da320000-0000-4000-8000-000000000201', '[]'::jsonb)
  );
  perform public.save_commerce_storefront_theme_draft(
    'da320000-0000-4000-8000-000000000101',
    'da320000-0000-4000-8000-000000000201',
    jsonb_build_object('storefrontDrafts', jsonb_build_object('da320000-0000-4000-8000-000000000201', '{"heroTitle":"Admin private draft"}'::jsonb)),
    v_expected
  );

  select settings into v_current
  from public.commerce_storefront_editor_settings
  where workspace_id = 'da320000-0000-4000-8000-000000000101'
    and kind = 'online_store';
  v_expected := jsonb_build_object(
    'published', v_current -> 'storefronts' -> 'da320000-0000-4000-8000-000000000201',
    'draft', v_current -> 'storefrontDrafts' -> 'da320000-0000-4000-8000-000000000201',
    'history', coalesce(v_current -> 'storefrontThemeHistory' -> 'da320000-0000-4000-8000-000000000201', '[]'::jsonb)
  );
  v_publish_settings := jsonb_build_object(
    'storefronts', jsonb_build_object('da320000-0000-4000-8000-000000000201', v_theme),
    'storefrontThemeHistory', jsonb_build_object('da320000-0000-4000-8000-000000000201', '[]'::jsonb)
  );
  perform public.publish_commerce_storefront_theme(
    'da320000-0000-4000-8000-000000000101',
    'da320000-0000-4000-8000-000000000201',
    v_publish_settings,
    v_expected,
    'da320000-0000-4000-8000-000000000501',
    'Role matrix publication',
    '["Initial role matrix publication"]'::jsonb
  );
end;
$admin_save_publish$;

-- A different workspace has a publication too. The owner/admin checks below
-- must not disclose it to any member of Workspace A. Insert this fixture as the
-- database owner, then restore the authenticated role for the matrix.
reset role;
insert into public.commerce_storefront_publications(
  workspace_id, store_id, revision_id, published_theme, published_by,
  revision_name, change_summary
)
values (
  'da320000-0000-4000-8000-000000000102',
  'da320000-0000-4000-8000-000000000202',
  'da320000-0000-4000-8000-000000000502',
  '{"heroTitle":"Workspace B published theme"}'::jsonb,
  'da320000-0000-4000-8000-000000000006',
  'Workspace B publication',
  '["Workspace B release"]'::jsonb
);

set local role authenticated;
select set_config('request.jwt.claim.sub', 'da320000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"da320000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}', true);

do $role_matrix$
declare
  v_case record;
  v_publications_a integer;
  v_publications_b integer;
  v_members_a integer;
  v_members_b integer;
  v_storage_objects integer;
  v_channels_a integer;
  v_channels_b integer;
  v_private_settings jsonb;
  v_editor_settings_a integer;
  v_editor_settings_b integer;
  v_workspace_a integer;
  v_workspace_b integer;
begin
  for v_case in
    select * from (values
      ('da320000-0000-4000-8000-000000000001'::uuid, 'owner'::text),
      ('da320000-0000-4000-8000-000000000002'::uuid, 'admin'::text),
      ('da320000-0000-4000-8000-000000000003'::uuid, 'manager'::text),
      ('da320000-0000-4000-8000-000000000004'::uuid, 'cashier'::text),
      ('da320000-0000-4000-8000-000000000005'::uuid, 'staff'::text),
      ('da320000-0000-4000-8000-000000000006'::uuid, 'other-workspace-owner'::text)
    ) as roles(user_id, role_name)
  loop
    perform set_config('request.jwt.claim.sub', v_case.user_id::text, true);
    perform set_config(
      'request.jwt.claims',
      jsonb_build_object('sub', v_case.user_id::text, 'role', 'authenticated', 'aud', 'authenticated')::text,
      true
    );

    select count(*) into v_publications_a
    from public.commerce_storefront_publications
    where workspace_id = 'da320000-0000-4000-8000-000000000101';
    select count(*) into v_publications_b
    from public.commerce_storefront_publications
    where workspace_id = 'da320000-0000-4000-8000-000000000102';

    if v_case.role_name in ('owner', 'admin') then
      if v_publications_a <> 1 then
        raise exception '% should read its workspace publication history; got %', v_case.role_name, v_publications_a;
      end if;
    elsif v_publications_a <> 0 then
      raise exception '% unexpectedly read Workspace A owner/admin publication history; got %', v_case.role_name, v_publications_a;
    end if;
    if v_case.role_name = 'other-workspace-owner' then
      if v_publications_b <> 1 then raise exception 'Other workspace owner could not read its own publication'; end if;
    elsif v_publications_b <> 0 then
      raise exception '% read another workspace publication history', v_case.role_name;
    end if;

    select count(*) into v_members_a from public.commerce_workspace_members
    where workspace_id = 'da320000-0000-4000-8000-000000000101';
    select count(*) into v_members_b from public.commerce_workspace_members
    where workspace_id = 'da320000-0000-4000-8000-000000000102';
    if v_case.role_name = 'other-workspace-owner' then
      if v_members_a <> 0 or v_members_b <> 1 then
        raise exception 'Cross-workspace membership leak for % (A %, B %)', v_case.role_name, v_members_a, v_members_b;
      end if;
    elsif v_case.role_name in ('cashier', 'staff') then
      -- Cashiers and staff can see only their own membership row; the
      -- operator-membership policy limits the full roster to owner/admin/manager.
      if v_members_a <> 1 or v_members_b <> 0 then
        raise exception 'Restricted-role membership visibility mismatch for % (A %, B %)', v_case.role_name, v_members_a, v_members_b;
      end if;
    elsif v_members_a <> 5 or v_members_b <> 0 then
      raise exception 'Membership visibility mismatch for % (A %, B %)', v_case.role_name, v_members_a, v_members_b;
    end if;

    -- Every merchant role can read only safe channel metadata. The private
    -- JSON settings include unpublished storefront drafts and revision history,
    -- so direct REST/PostgREST reads are denied even to owners/admins; the
    -- server-side Store Builder loader uses its gated service-role client.
    select count(id) into v_channels_a from public.commerce_sales_channels
    where workspace_id = 'da320000-0000-4000-8000-000000000101'
      and kind = 'online_store';
    select count(id) into v_channels_b from public.commerce_sales_channels
    where workspace_id = 'da320000-0000-4000-8000-000000000102'
      and kind = 'online_store';
    if v_case.role_name = 'other-workspace-owner' then
      if v_channels_a <> 0 or v_channels_b <> 1 then
        raise exception 'Safe channel metadata crossed workspace boundary for %', v_case.role_name;
      end if;
    elsif v_case.role_name = 'cashier' then
      -- The existing sales-channel RLS policy does not expose channel rows to
      -- cashiers. Column grants permit safe metadata only where row policy
      -- already allows a role; they do not broaden row visibility.
      if v_channels_a <> 0 or v_channels_b <> 0 then
        raise exception 'Cashier unexpectedly read sales-channel metadata (A %, B %)', v_channels_a, v_channels_b;
      end if;
    elsif v_channels_a <> 1 or v_channels_b <> 0 then
      raise exception 'Safe channel metadata visibility mismatch for % (A %, B %)', v_case.role_name, v_channels_a, v_channels_b;
    end if;

    select count(*) into v_editor_settings_a
    from public.commerce_storefront_editor_settings
    where workspace_id = 'da320000-0000-4000-8000-000000000101';
    select count(*) into v_editor_settings_b
    from public.commerce_storefront_editor_settings
    where workspace_id = 'da320000-0000-4000-8000-000000000102';
    if v_case.role_name in ('owner', 'admin') then
      if v_editor_settings_a <> 1 or v_editor_settings_b <> 0 then
        raise exception '% did not get owner/admin-only settings for Workspace A', v_case.role_name;
      end if;
    elsif v_case.role_name = 'other-workspace-owner' then
      if v_editor_settings_a <> 0 or v_editor_settings_b <> 1 then
        raise exception 'Owner-only settings view crossed workspace boundary';
      end if;
    elsif v_editor_settings_a <> 0 or v_editor_settings_b <> 0 then
      raise exception '% accessed owner/admin-only storefront settings view', v_case.role_name;
    end if;

    begin
      select settings into v_private_settings
      from public.commerce_sales_channels
      where workspace_id = 'da320000-0000-4000-8000-000000000101'
        and kind = 'online_store';
      raise exception '% directly read private storefront draft settings', v_case.role_name;
    exception when insufficient_privilege then
      null;
    end;

    begin
      update public.commerce_sales_channels
      set settings = '{}'::jsonb
      where workspace_id = 'da320000-0000-4000-8000-000000000101'
        and kind = 'online_store';
      raise exception '% directly changed private storefront channel settings', v_case.role_name;
    exception when insufficient_privilege then
      null;
    end;

    begin
      insert into public.commerce_sales_channels(workspace_id, kind, display_name)
      values ('da320000-0000-4000-8000-000000000101', 'social', 'Forbidden direct channel');
      raise exception '% directly inserted a sales channel', v_case.role_name;
    exception when insufficient_privilege then
      null;
    end;

    begin
      delete from public.commerce_sales_channels
      where workspace_id = 'da320000-0000-4000-8000-000000000101'
        and kind = 'online_store';
      raise exception '% directly deleted a sales channel', v_case.role_name;
    exception when insufficient_privilege then
      null;
    end;

    select count(*) into v_workspace_a from public.commerce_workspaces
    where id = 'da320000-0000-4000-8000-000000000101';
    select count(*) into v_workspace_b from public.commerce_workspaces
    where id = 'da320000-0000-4000-8000-000000000102';
    if v_case.role_name = 'other-workspace-owner' then
      if v_workspace_a <> 0 or v_workspace_b <> 1 then
        raise exception 'Cross-workspace workspace-row leak for %', v_case.role_name;
      end if;
    elsif v_workspace_a <> 1 or v_workspace_b <> 0 then
      raise exception 'Workspace row visibility mismatch for %', v_case.role_name;
    end if;

    -- The Storage bucket remains private to all browser roles. The application
    -- proxy route applies the narrower owner/admin draft and public-live rules.
    begin
      select count(*) into v_storage_objects
      from storage.objects
      where bucket_id = 'commerce-storefront-media';
      if v_storage_objects <> 0 then
        raise exception '% directly read private storefront Storage objects', v_case.role_name;
      end if;
    exception when insufficient_privilege then
      null;
    end;

    begin
      insert into storage.objects(bucket_id, name)
      values (
        'commerce-storefront-media',
        'da320000-0000-4000-8000-000000000101/da320000-0000-4000-8000-000000000201/' || v_case.user_id::text
      );
      raise exception '% directly inserted into private storefront Storage', v_case.role_name;
    exception when insufficient_privilege then
      null;
    end;

    if v_case.role_name not in ('owner', 'admin') then
      begin
        perform public.save_commerce_storefront_theme_draft(
          'da320000-0000-4000-8000-000000000101',
          'da320000-0000-4000-8000-000000000201',
          '{}'::jsonb,
          '{}'::jsonb
        );
        raise exception '% saved a storefront draft without owner/admin permission', v_case.role_name;
      exception when insufficient_privilege then
        null;
      end;

      begin
        perform public.publish_commerce_storefront_theme(
          'da320000-0000-4000-8000-000000000101',
          'da320000-0000-4000-8000-000000000201',
          '{}'::jsonb,
          '{}'::jsonb,
          'da320000-0000-4000-8000-000000000599',
          'Forbidden publication attempt',
          '[]'::jsonb
        );
        raise exception '% published a storefront without owner/admin permission', v_case.role_name;
      exception when insufficient_privilege then
        null;
      end;
    end if;
  end loop;
end;
$role_matrix$;

-- A Workspace A owner must not use a valid Workspace B store ID to invoke
-- privileged mutations in Workspace B.
select set_config('request.jwt.claim.sub', 'da320000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"da320000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}', true);

do $cross_workspace$
begin
  begin
    perform public.save_commerce_storefront_theme_draft(
      'da320000-0000-4000-8000-000000000102',
      'da320000-0000-4000-8000-000000000202',
      '{}'::jsonb,
      '{}'::jsonb
    );
    raise exception 'Workspace A owner saved a draft in Workspace B';
  exception when insufficient_privilege then
    null;
  end;

  begin
    insert into public.commerce_storefront_publications(
      workspace_id, store_id, revision_id, published_theme, published_by
    ) values (
      'da320000-0000-4000-8000-000000000102',
      'da320000-0000-4000-8000-000000000202',
      'da320000-0000-4000-8000-000000000598',
      '{"heroTitle":"Cross-workspace attack"}'::jsonb,
      'da320000-0000-4000-8000-000000000001'
    );
    raise exception 'Workspace A owner inserted a publication in Workspace B';
  exception when insufficient_privilege then
    null;
  end;
end;
$cross_workspace$;

reset role;
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon","aud":"anon"}', true);

do $anonymous$
declare
  v_count integer;
  v_storefront jsonb;
begin
  -- The public storefront RPC remains available without exposing workspace
  -- tables, publication history, or private Storage objects.
  v_storefront := public.get_commerce_storefront('storefront-matrix-a', 'main');
  if v_storefront -> 'workspace' ->> 'slug' <> 'storefront-matrix-a' then
    raise exception 'Anonymous visitor could not read the safe public storefront payload';
  end if;

  begin
    select count(*) into v_count
    from storage.objects
    where bucket_id = 'commerce-storefront-media';
    if v_count <> 0 then raise exception 'Anonymous visitor read private storefront Storage objects'; end if;
  exception when insufficient_privilege then
    null;
  end;

  begin
    select count(*) into v_count from public.commerce_storefront_publications;
    raise exception 'Anonymous visitor queried private publication history';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform (select settings from public.commerce_sales_channels
      where workspace_id = 'da320000-0000-4000-8000-000000000101'
        and kind = 'online_store');
    raise exception 'Anonymous visitor queried private storefront draft settings';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform (select settings from public.commerce_storefront_editor_settings
      where workspace_id = 'da320000-0000-4000-8000-000000000101');
    raise exception 'Anonymous visitor queried owner/admin storefront settings';
  exception when insufficient_privilege then
    null;
  end;

  begin
    perform public.save_commerce_storefront_theme_draft(
      'da320000-0000-4000-8000-000000000101',
      'da320000-0000-4000-8000-000000000201',
      '{}'::jsonb,
      '{}'::jsonb
    );
    raise exception 'Anonymous visitor saved a storefront draft';
  exception when insufficient_privilege then
    null;
  end;
end;
$anonymous$;

reset role;
rollback;
