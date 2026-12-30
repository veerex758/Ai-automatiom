-- Storefront security, named revisions, autosave concurrency, change summaries
-- and immutable rollback events. All mutations are owner/admin-only and occur
-- inside database transactions; the public storefront still reads the live theme.

alter table public.commerce_storefront_publications
  add column if not exists revision_name text not null default 'Published version',
  add column if not exists change_summary jsonb not null default '[]'::jsonb,
  add column if not exists is_rollback boolean not null default false,
  add column if not exists rollback_from_publication_id uuid
    references public.commerce_storefront_publications(id) on delete set null;

alter table public.commerce_storefront_publications
  add constraint commerce_storefront_publications_revision_name_check
    check (char_length(revision_name) between 1 and 80),
  add constraint commerce_storefront_publications_change_summary_check
    check (jsonb_typeof(change_summary) = 'array' and jsonb_array_length(change_summary) <= 30);

-- Audit metadata can contain deployment/revision details, so only workspace
-- owners and admins may read it. Remove both historical member-read policies;
-- the cashier migration recreated a second permissive policy after the original.
drop policy if exists "members read audit logs" on public.commerce_audit_logs;
drop policy if exists "non-cashier members read audit logs" on public.commerce_audit_logs;
drop policy if exists commerce_audit_logs_owner_admin_read on public.commerce_audit_logs;
create policy commerce_audit_logs_owner_admin_read
  on public.commerce_audit_logs
  for select to authenticated
  using (commerce_private.has_workspace_role(workspace_id, array['owner','admin']));

create or replace function commerce_private.storefront_theme_state(
  p_settings jsonb,
  p_store_id uuid
)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'published', p_settings -> 'storefronts' -> (p_store_id::text),
    'draft', p_settings -> 'storefrontDrafts' -> (p_store_id::text),
    'history', coalesce(p_settings -> 'storefrontThemeHistory' -> (p_store_id::text), '[]'::jsonb)
  );
$$;
revoke all on function commerce_private.storefront_theme_state(jsonb,uuid)
  from public, anon, authenticated;

-- Replace the earlier whole-settings compare with a store-scoped expected state.
-- The update merges only this store's draft/history so two stores in one workspace
-- cannot overwrite one another's work.
drop function if exists public.save_commerce_storefront_theme_draft(uuid,uuid,jsonb,jsonb);
create or replace function public.save_commerce_storefront_theme_draft(
  p_workspace_id uuid,
  p_store_id uuid,
  p_settings jsonb,
  p_expected_state jsonb,
  p_revision_id uuid default null,
  p_revision_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $draft_save$
declare
  v_user_id uuid := auth.uid();
  v_store_status text;
  v_channel_id uuid;
  v_current_settings jsonb;
  v_next_settings jsonb;
  v_draft jsonb;
  v_history jsonb;
  v_revision jsonb;
  v_incoming_history jsonb;
begin
  if v_user_id is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin']) then
    raise exception 'Only workspace owners and admins can save storefront drafts'
      using errcode = '42501';
  end if;

  if p_settings is null or jsonb_typeof(p_settings) <> 'object'
    or p_expected_state is null or jsonb_typeof(p_expected_state) <> 'object' then
    raise exception 'Invalid storefront draft payload' using errcode = '22023';
  end if;
  v_draft := p_settings -> 'storefrontDrafts' -> (p_store_id::text);
  if v_draft is null or jsonb_typeof(v_draft) <> 'object' then
    raise exception 'Storefront draft is missing' using errcode = '22023';
  end if;

  select status into v_store_status
  from public.commerce_stores
  where id = p_store_id and workspace_id = p_workspace_id;
  if v_store_status is null then
    raise exception 'Store was not found in this workspace' using errcode = 'P0002';
  end if;

  select id, settings into v_channel_id, v_current_settings
  from public.commerce_sales_channels
  where workspace_id = p_workspace_id and kind = 'online_store'
  for update;
  if v_channel_id is null then
    raise exception 'Online store channel was not found' using errcode = 'P0002';
  end if;
  if commerce_private.storefront_theme_state(v_current_settings, p_store_id)
      is distinct from p_expected_state then
    raise exception 'This storefront changed in another editor. Reload before saving.'
      using errcode = '40001';
  end if;

  if (p_revision_id is null) <> (p_revision_name is null) then
    raise exception 'A named revision requires both a revision ID and a name'
      using errcode = '22023';
  end if;

  v_next_settings := coalesce(v_current_settings, '{}'::jsonb);
  v_next_settings := jsonb_set(
    v_next_settings,
    '{storefrontDrafts}',
    coalesce(v_current_settings -> 'storefrontDrafts', '{}'::jsonb)
      || jsonb_build_object(p_store_id::text, v_draft),
    true
  );

  if p_revision_id is not null then
    if char_length(btrim(p_revision_name)) not between 1 and 80 then
      raise exception 'Revision names must be between 1 and 80 characters'
        using errcode = '22023';
    end if;
    v_incoming_history := p_settings -> 'storefrontThemeHistory' -> (p_store_id::text);
    if jsonb_typeof(v_incoming_history) <> 'array' then
      raise exception 'Named revision snapshot is missing' using errcode = '22023';
    end if;
    select revision.value into v_revision
    from jsonb_array_elements(v_incoming_history) as revision(value)
    where revision.value ->> 'id' = p_revision_id::text
      and revision.value ->> 'label' = btrim(p_revision_name)
      and jsonb_typeof(revision.value -> 'theme') = 'object'
    limit 1;
    if v_revision is null then
      raise exception 'Named revision does not match the saved draft'
        using errcode = '22023';
    end if;

    v_history := coalesce(v_current_settings -> 'storefrontThemeHistory', '{}'::jsonb);
    v_history := jsonb_set(
      v_history,
      array[p_store_id::text],
      v_incoming_history,
      true
    );
    v_next_settings := jsonb_set(v_next_settings, '{storefrontThemeHistory}', v_history, true);
  end if;

  update public.commerce_sales_channels
  set settings = v_next_settings
  where id = v_channel_id and workspace_id = p_workspace_id;

  if p_revision_id is not null then
    insert into public.commerce_audit_logs(
      workspace_id, actor_user_id, action, entity_type, entity_id, metadata
    ) values (
      p_workspace_id, v_user_id, 'storefront.revision.named', 'storefront', p_store_id,
      jsonb_build_object('revision_id', p_revision_id, 'revision_name', btrim(p_revision_name))
    );
  end if;

  return commerce_private.storefront_theme_state(v_next_settings, p_store_id);
end;
$draft_save$;

revoke all on function public.save_commerce_storefront_theme_draft(uuid,uuid,jsonb,jsonb,uuid,text)
  from public, anon;
grant execute on function public.save_commerce_storefront_theme_draft(uuid,uuid,jsonb,jsonb,uuid,text)
  to authenticated;

-- Publishing consumes the stored draft only after the browser's store-scoped
-- revision token still matches. It records the name, change summary and actor.
drop function if exists public.publish_commerce_storefront_theme(uuid,uuid,jsonb,jsonb,uuid);
create or replace function public.publish_commerce_storefront_theme(
  p_workspace_id uuid,
  p_store_id uuid,
  p_settings jsonb,
  p_expected_state jsonb,
  p_revision_id uuid,
  p_revision_name text,
  p_change_summary jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $publish$
declare
  v_user_id uuid := auth.uid();
  v_store_status text;
  v_channel_id uuid;
  v_current_settings jsonb;
  v_next_settings jsonb;
  v_theme jsonb;
  v_storefronts jsonb;
  v_drafts jsonb;
  v_history jsonb;
  v_publication_id uuid;
begin
  if v_user_id is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin']) then
    raise exception 'Only workspace owners and admins can publish storefront designs'
      using errcode = '42501';
  end if;
  if p_revision_id is null or p_revision_name is null
    or char_length(btrim(p_revision_name)) not between 1 and 80
    or p_change_summary is null or jsonb_typeof(p_change_summary) <> 'array'
    or jsonb_array_length(p_change_summary) > 30 then
    raise exception 'Invalid storefront publication metadata' using errcode = '22023';
  end if;

  v_theme := p_settings -> 'storefronts' -> (p_store_id::text);
  if v_theme is null or jsonb_typeof(v_theme) <> 'object' then
    raise exception 'Published storefront theme is missing' using errcode = '22023';
  end if;

  select status into v_store_status
  from public.commerce_stores
  where id = p_store_id and workspace_id = p_workspace_id
  for update;
  if v_store_status is distinct from 'active' then
    raise exception 'Activate the store before publishing its storefront design'
      using errcode = '23514';
  end if;

  select id, settings into v_channel_id, v_current_settings
  from public.commerce_sales_channels
  where workspace_id = p_workspace_id and kind = 'online_store'
  for update;
  if v_channel_id is null then
    raise exception 'Online store channel was not found' using errcode = 'P0002';
  end if;
  if commerce_private.storefront_theme_state(v_current_settings, p_store_id)
      is distinct from p_expected_state then
    raise exception 'This storefront changed in another editor. Reload before publishing.'
      using errcode = '40001';
  end if;

  v_storefronts := coalesce(v_current_settings -> 'storefronts', '{}'::jsonb)
    || jsonb_build_object(p_store_id::text, v_theme);
  v_drafts := coalesce(v_current_settings -> 'storefrontDrafts', '{}'::jsonb) - p_store_id::text;
  v_history := coalesce(v_current_settings -> 'storefrontThemeHistory', '{}'::jsonb);
  if jsonb_typeof(p_settings -> 'storefrontThemeHistory' -> (p_store_id::text)) = 'array' then
    v_history := v_history || jsonb_build_object(
      p_store_id::text, p_settings -> 'storefrontThemeHistory' -> (p_store_id::text)
    );
  end if;
  v_next_settings := jsonb_set(coalesce(v_current_settings, '{}'::jsonb), '{storefronts}', v_storefronts, true);
  v_next_settings := jsonb_set(v_next_settings, '{storefrontDrafts}', v_drafts, true);
  v_next_settings := jsonb_set(v_next_settings, '{storefrontThemeHistory}', v_history, true);

  update public.commerce_sales_channels
  set settings = v_next_settings
  where id = v_channel_id and workspace_id = p_workspace_id;

  insert into public.commerce_storefront_publications(
    workspace_id, store_id, revision_id, environment, publication_status,
    deployment_status, published_theme, published_by, revision_name, change_summary
  ) values (
    p_workspace_id, p_store_id, p_revision_id, 'live', 'published',
    'not_required', v_theme, v_user_id, btrim(p_revision_name), p_change_summary
  ) returning id into v_publication_id;

  delete from public.commerce_storefront_publications
  where store_id = p_store_id
    and id in (
      select id from public.commerce_storefront_publications
      where store_id = p_store_id
      order by published_at desc, id desc
      offset 50
    );

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  ) values (
    p_workspace_id, v_user_id, 'storefront.published', 'storefront', p_store_id,
    jsonb_build_object(
      'publication_id', v_publication_id,
      'revision_id', p_revision_id,
      'revision_name', btrim(p_revision_name),
      'change_summary', p_change_summary
    )
  );
  return v_publication_id;
end;
$publish$;

revoke all on function public.publish_commerce_storefront_theme(uuid,uuid,jsonb,jsonb,uuid,text,jsonb)
  from public, anon;
grant execute on function public.publish_commerce_storefront_theme(uuid,uuid,jsonb,jsonb,uuid,text,jsonb)
  to authenticated;

-- One-action rollback: restore a prior published snapshot directly to Live,
-- append a new immutable publication event and leave the current draft alone.
create or replace function public.rollback_commerce_storefront_publication(
  p_workspace_id uuid,
  p_store_id uuid,
  p_publication_id uuid,
  p_expected_state jsonb,
  p_revision_id uuid,
  p_change_summary jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $rollback$
declare
  v_user_id uuid := auth.uid();
  v_store_status text;
  v_channel_id uuid;
  v_current_settings jsonb;
  v_next_settings jsonb;
  v_storefronts jsonb;
  v_theme jsonb;
  v_source_name text;
  v_publication_id uuid;
  v_revision_name text;
begin
  if v_user_id is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin']) then
    raise exception 'Only workspace owners and admins can roll back a published storefront'
      using errcode = '42501';
  end if;
  if p_revision_id is null or p_change_summary is null
    or jsonb_typeof(p_change_summary) <> 'array' or jsonb_array_length(p_change_summary) > 30 then
    raise exception 'Invalid storefront rollback metadata' using errcode = '22023';
  end if;

  select published_theme, revision_name into v_theme, v_source_name
  from public.commerce_storefront_publications
  where id = p_publication_id and workspace_id = p_workspace_id and store_id = p_store_id;
  if v_theme is null then
    raise exception 'Published version was not found in this storefront'
      using errcode = 'P0002';
  end if;

  select status into v_store_status
  from public.commerce_stores
  where id = p_store_id and workspace_id = p_workspace_id
  for update;
  if v_store_status is distinct from 'active' then
    raise exception 'Activate the store before rolling back its published theme'
      using errcode = '23514';
  end if;

  select id, settings into v_channel_id, v_current_settings
  from public.commerce_sales_channels
  where workspace_id = p_workspace_id and kind = 'online_store'
  for update;
  if v_channel_id is null then
    raise exception 'Online store channel was not found' using errcode = 'P0002';
  end if;
  if commerce_private.storefront_theme_state(v_current_settings, p_store_id)
      is distinct from p_expected_state then
    raise exception 'This storefront changed in another editor. Reload before rolling back.'
      using errcode = '40001';
  end if;
  if v_current_settings -> 'storefronts' -> (p_store_id::text) = v_theme then
    raise exception 'This published version is already live' using errcode = '22023';
  end if;

  v_revision_name := left('Rollback: ' || coalesce(v_source_name, 'previous version'), 80);
  v_storefronts := coalesce(v_current_settings -> 'storefronts', '{}'::jsonb)
    || jsonb_build_object(p_store_id::text, v_theme);
  v_next_settings := jsonb_set(
    coalesce(v_current_settings, '{}'::jsonb),
    '{storefronts}',
    v_storefronts,
    true
  );
  update public.commerce_sales_channels
  set settings = v_next_settings
  where id = v_channel_id and workspace_id = p_workspace_id;

  insert into public.commerce_storefront_publications(
    workspace_id, store_id, revision_id, environment, publication_status,
    deployment_status, published_theme, published_by, revision_name,
    change_summary, is_rollback, rollback_from_publication_id
  ) values (
    p_workspace_id, p_store_id, p_revision_id, 'live', 'published',
    'not_required', v_theme, v_user_id, v_revision_name,
    p_change_summary, true, p_publication_id
  ) returning id into v_publication_id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  ) values (
    p_workspace_id, v_user_id, 'storefront.published_rollback', 'storefront', p_store_id,
    jsonb_build_object(
      'publication_id', v_publication_id,
      'source_publication_id', p_publication_id,
      'revision_name', v_revision_name,
      'change_summary', p_change_summary
    )
  );
  return v_publication_id;
end;
$rollback$;

revoke all on function public.rollback_commerce_storefront_publication(uuid,uuid,uuid,jsonb,uuid,jsonb)
  from public, anon;
grant execute on function public.rollback_commerce_storefront_publication(uuid,uuid,uuid,jsonb,uuid,jsonb)
  to authenticated;
