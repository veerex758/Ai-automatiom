begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
('d6600000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-publish-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
('d6600000-0000-4000-8000-000000000002','authenticated','authenticated','commerce-publish-staff@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('d6600000-0000-4000-8000-000000000101','Publish Test','publish-test','d6600000-0000-4000-8000-000000000001','NGN');
insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
('d6600000-0000-4000-8000-000000000101','d6600000-0000-4000-8000-000000000001','owner'),
('d6600000-0000-4000-8000-000000000101','d6600000-0000-4000-8000-000000000002','staff');
-- This fixture models a multi-store merchant, so obtain the Growth entitlement through the trial RPC.
set local role authenticated;
select set_config('request.jwt.claim.sub','d6600000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"d6600000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);
select public.start_commerce_subscription_trial(
  'd6600000-0000-4000-8000-000000000101','growth'
);
reset role;
insert into public.commerce_stores(id,workspace_id,name,slug,status)
values
('d6600000-0000-4000-8000-000000000201','d6600000-0000-4000-8000-000000000101','Main Store','main','draft'),
('d6600000-0000-4000-8000-000000000202','d6600000-0000-4000-8000-000000000101','Second Store','second','draft');
insert into public.commerce_sales_channels(id,workspace_id,kind,display_name,status)
values ('d6600000-0000-4000-8000-000000000301','d6600000-0000-4000-8000-000000000101','online_store','Online Store','draft');
insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('d6600000-0000-4000-8000-000000000401','d6600000-0000-4000-8000-000000000101','Main');
insert into public.commerce_products(id,workspace_id,title,description,status)
values ('d6600000-0000-4000-8000-000000000501','d6600000-0000-4000-8000-000000000101','Publish Test Product','Description','active');
insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values ('d6600000-0000-4000-8000-000000000601','d6600000-0000-4000-8000-000000000101','d6600000-0000-4000-8000-000000000501','PUB-001','Default',10000,'NGN');
insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values ('d6600000-0000-4000-8000-000000000101','d6600000-0000-4000-8000-000000000601','d6600000-0000-4000-8000-000000000401',0,0);

-- Store B has a separate live theme in the same workspace/channel. Saving
-- Store A must not replace or clear Store B's theme JSON.
update public.commerce_sales_channels
set settings = jsonb_build_object(
  'storefronts', jsonb_build_object(
    'd6600000-0000-4000-8000-000000000202',
    jsonb_build_object('heroTitle', 'Second store theme must be preserved')
  )
)
where id = 'd6600000-0000-4000-8000-000000000301';

set local role authenticated;
select set_config('request.jwt.claim.sub','d6600000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"d6600000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_channel_status text;
  v_catalog jsonb;
  v_settings jsonb;
  v_is_rollback boolean;
  v_rollback_from uuid;
  v_current_settings jsonb;
  v_expected_state jsonb;
  v_first_theme jsonb := jsonb_build_object('heroTitle','Published audit snapshot');
  v_second_theme jsonb := jsonb_build_object('heroTitle','Second live design');
  v_unsaved_draft jsonb := jsonb_build_object('heroTitle','Keep this draft during rollback');
  v_first_history jsonb;
  v_second_history jsonb;
  v_first_publication_id uuid;
  v_second_publication_id uuid;
  v_rollback_publication_id uuid;
  v_deployment_status text;
  v_revision_name text;
  v_summary jsonb;
begin
  begin
    perform public.set_commerce_store_publication(
      'd6600000-0000-4000-8000-000000000101',
      'd6600000-0000-4000-8000-000000000201',
      true
    );
    raise exception 'Store published without available inventory';
  exception when check_violation then null;
  end;

  perform public.adjust_commerce_inventory(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000601',
    'd6600000-0000-4000-8000-000000000401',
    4,
    'seed inventory for publication test'
  );

  perform public.set_commerce_store_publication(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000201',
    true
  );
  perform public.set_commerce_store_publication(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000202',
    true
  );

  select status into v_channel_status from public.commerce_sales_channels
  where id='d6600000-0000-4000-8000-000000000301';
  if v_channel_status <> 'active' then raise exception 'Online channel did not activate'; end if;

  v_expected_state := jsonb_build_object('published', null, 'draft', null, 'history', '[]'::jsonb);
  v_first_history := jsonb_build_array(jsonb_build_object(
    'id','d6600000-0000-4000-8000-000000000701',
    'createdAt','2026-12-21T10:00:00.000Z',
    'label','Initial named release',
    'theme',v_first_theme
  ));
  v_settings := jsonb_build_object(
    'storefrontDrafts', jsonb_build_object(
      'd6600000-0000-4000-8000-000000000201', v_first_theme
    ),
    'storefrontThemeHistory', jsonb_build_object(
      'd6600000-0000-4000-8000-000000000201', v_first_history
    )
  );
  v_expected_state := public.save_commerce_storefront_theme_draft(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000201',
    v_settings,
    v_expected_state,
    'd6600000-0000-4000-8000-000000000701',
    'Initial named release'
  );
  select editor.settings into v_settings
  from public.get_commerce_storefront_editor_settings('d6600000-0000-4000-8000-000000000101') editor
  where editor.id = 'd6600000-0000-4000-8000-000000000301';
  if v_settings #>> '{storefronts,d6600000-0000-4000-8000-000000000202,heroTitle}'
      <> 'Second store theme must be preserved' then
    raise exception 'Saving Store A overwrote Store B theme settings in the same workspace';
  end if;
  if v_expected_state ->> 'draft' is null
    or v_expected_state #>> '{draft,heroTitle}' <> 'Published audit snapshot' then
    raise exception 'Named draft save did not return the current scoped state';
  end if;
  if not exists (
    select 1 from public.commerce_audit_logs
    where workspace_id='d6600000-0000-4000-8000-000000000101'
      and action='storefront.revision.named'
      and metadata ->> 'revision_name'='Initial named release'
  ) then raise exception 'Named revision was not audit logged'; end if;

  -- A stale browser tab still presents the old state token and must fail.
  begin
    perform public.save_commerce_storefront_theme_draft(
      'd6600000-0000-4000-8000-000000000101',
      'd6600000-0000-4000-8000-000000000201',
      v_settings,
      jsonb_build_object('published', null, 'draft', null, 'history', '[]'::jsonb),
      null,
      null
    );
    raise exception 'Stale editor settings were allowed to overwrite a newer draft';
  exception when serialization_failure then null;
  end;

  v_settings := jsonb_build_object(
    'storefronts', jsonb_build_object(
      'd6600000-0000-4000-8000-000000000201', v_first_theme
    ),
    'storefrontDrafts', '{}'::jsonb,
    'storefrontThemeHistory', jsonb_build_object(
      'd6600000-0000-4000-8000-000000000201', v_first_history
    )
  );
  v_summary := jsonb_build_array('Homepage headline or description changed');
  v_first_publication_id := public.publish_commerce_storefront_theme(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000201',
    v_settings,
    v_expected_state,
    'd6600000-0000-4000-8000-000000000711',
    'Initial storefront release',
    v_summary
  );
  select deployment_status, revision_name into v_deployment_status, v_revision_name
  from public.commerce_storefront_publications where id = v_first_publication_id;
  if v_deployment_status <> 'not_required' then
    raise exception 'Data-backed storefront publish incorrectly reported an application deployment';
  end if;
  if v_revision_name <> 'Initial storefront release' then
    raise exception 'Publication did not retain its explicit revision name';
  end if;
  if not exists (
    select 1 from public.get_commerce_storefront_editor_settings('d6600000-0000-4000-8000-000000000101') editor
    where editor.id='d6600000-0000-4000-8000-000000000301'
      and settings #>> '{storefronts,d6600000-0000-4000-8000-000000000201,heroTitle}' = 'Published audit snapshot'
      and settings #> '{storefrontDrafts}' = '{}'::jsonb
  ) then raise exception 'Published theme was not saved atomically with the draft removal'; end if;

  select editor.settings into v_current_settings
  from public.get_commerce_storefront_editor_settings('d6600000-0000-4000-8000-000000000101') editor
  where editor.id='d6600000-0000-4000-8000-000000000301';
  v_expected_state := jsonb_build_object(
    'published', v_current_settings -> 'storefronts' -> 'd6600000-0000-4000-8000-000000000201',
    'draft', null,
    'history', coalesce(v_current_settings -> 'storefrontThemeHistory' -> 'd6600000-0000-4000-8000-000000000201','[]'::jsonb)
  );
  v_second_history := v_first_history || jsonb_build_array(jsonb_build_object(
    'id','d6600000-0000-4000-8000-000000000702',
    'createdAt','2026-12-21T10:05:00.000Z',
    'label','Second named release',
    'theme',v_second_theme
  ));
  v_settings := jsonb_build_object(
    'storefrontDrafts', jsonb_build_object(
      'd6600000-0000-4000-8000-000000000201', v_second_theme
    ),
    'storefrontThemeHistory', jsonb_build_object(
      'd6600000-0000-4000-8000-000000000201', v_second_history
    )
  );
  v_expected_state := public.save_commerce_storefront_theme_draft(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000201',
    v_settings,
    v_expected_state,
    'd6600000-0000-4000-8000-000000000702',
    'Second named release'
  );
  v_settings := jsonb_build_object(
    'storefronts', jsonb_build_object(
      'd6600000-0000-4000-8000-000000000201', v_second_theme
    ),
    'storefrontDrafts', '{}'::jsonb,
    'storefrontThemeHistory', jsonb_build_object(
      'd6600000-0000-4000-8000-000000000201', v_second_history
    )
  );
  v_second_publication_id := public.publish_commerce_storefront_theme(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000201',
    v_settings,
    v_expected_state,
    'd6600000-0000-4000-8000-000000000712',
    'Second storefront release',
    jsonb_build_array('Homepage headline or description changed')
  );

  -- An outstanding unpublished draft must survive a one-click live rollback.
  select editor.settings into v_current_settings
  from public.get_commerce_storefront_editor_settings('d6600000-0000-4000-8000-000000000101') editor
  where editor.id='d6600000-0000-4000-8000-000000000301';
  v_expected_state := jsonb_build_object(
    'published', v_current_settings -> 'storefronts' -> 'd6600000-0000-4000-8000-000000000201',
    'draft', null,
    'history', coalesce(v_current_settings -> 'storefrontThemeHistory' -> 'd6600000-0000-4000-8000-000000000201','[]'::jsonb)
  );
  v_settings := jsonb_build_object(
    'storefrontDrafts', jsonb_build_object(
      'd6600000-0000-4000-8000-000000000201', v_unsaved_draft
    )
  );
  v_expected_state := public.save_commerce_storefront_theme_draft(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000201',
    v_settings,
    v_expected_state,
    null,
    null
  );

  v_rollback_publication_id := public.rollback_commerce_storefront_publication(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000201',
    v_first_publication_id,
    v_expected_state,
    'd6600000-0000-4000-8000-000000000713',
    jsonb_build_array('Rollback to Initial storefront release')
  );
  select editor.settings into v_current_settings
  from public.get_commerce_storefront_editor_settings('d6600000-0000-4000-8000-000000000101') editor
  where editor.id='d6600000-0000-4000-8000-000000000301';
  if v_current_settings #>> '{storefronts,d6600000-0000-4000-8000-000000000201,heroTitle}'
      <> 'Published audit snapshot' then
    raise exception 'One-click rollback did not restore the selected published theme';
  end if;
  if v_current_settings #>> '{storefrontDrafts,d6600000-0000-4000-8000-000000000201,heroTitle}'
      <> 'Keep this draft during rollback' then
    raise exception 'Rollback overwrote the newer unpublished draft';
  end if;
  select is_rollback, rollback_from_publication_id, revision_name
    into v_is_rollback, v_rollback_from, v_revision_name
  from public.commerce_storefront_publications where id = v_rollback_publication_id;
  if v_is_rollback is distinct from true then
    raise exception 'Rollback publication was not marked as a rollback';
  end if;
  if v_rollback_from is distinct from v_first_publication_id then
    raise exception 'Rollback source publication link was not retained';
  end if;
  if v_revision_name <> 'Rollback: Initial storefront release' then
    raise exception 'Rollback revision name was not descriptive';
  end if;
  if not exists (
    select 1 from public.commerce_audit_logs
    where workspace_id='d6600000-0000-4000-8000-000000000101'
      and action='storefront.published_rollback'
      and entity_id='d6600000-0000-4000-8000-000000000201'
  ) then raise exception 'Live rollback was not audit logged'; end if;

  -- Publishing status still belongs to the sales-channel workflow.
  perform public.set_commerce_store_publication(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000201',
    false
  );
  select status into v_channel_status from public.commerce_sales_channels
  where id='d6600000-0000-4000-8000-000000000301';
  if v_channel_status <> 'active' then raise exception 'Unpublishing one store disabled another active storefront'; end if;

  perform public.set_commerce_store_publication(
    'd6600000-0000-4000-8000-000000000101',
    'd6600000-0000-4000-8000-000000000202',
    false
  );
  select status into v_channel_status from public.commerce_sales_channels
  where id='d6600000-0000-4000-8000-000000000301';
  if v_channel_status <> 'draft' then raise exception 'Online channel remained active after all stores were unpublished'; end if;

  v_catalog := public.get_commerce_storefront('publish-test','main');
  if v_catalog is not null then raise exception 'Unpublished storefront remained publicly visible'; end if;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','d6600000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"d6600000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $staff$
begin
  begin
    perform public.publish_commerce_storefront_theme(
      'd6600000-0000-4000-8000-000000000101',
      'd6600000-0000-4000-8000-000000000201',
      jsonb_build_object('storefronts', jsonb_build_object(
        'd6600000-0000-4000-8000-000000000201', jsonb_build_object('heroTitle', 'Unauthorized publish')
      )),
      '{}'::jsonb,
      'd6600000-0000-4000-8000-000000000702',
      'Unauthorized publish',
      jsonb_build_array('staff attempt')
    );
    raise exception 'Staff member was able to publish a storefront';
  exception when insufficient_privilege then null;
  end;
end;
$staff$;

reset role;
rollback;
