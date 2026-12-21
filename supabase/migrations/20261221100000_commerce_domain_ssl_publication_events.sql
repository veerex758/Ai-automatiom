-- Complete the Commerce custom-domain SSL lifecycle and make storefront
-- publishing events auditable and atomic with the published theme update.

alter table public.commerce_store_domains
  add column if not exists ssl_status text not null default 'pending'
    check (ssl_status in ('pending','active','expiring','expired','error')),
  add column if not exists ssl_valid_from timestamptz,
  add column if not exists ssl_expires_at timestamptz,
  add column if not exists ssl_fingerprint text,
  add column if not exists ssl_last_checked_at timestamptz,
  add column if not exists ssl_error_code text,
  add column if not exists removed_at timestamptz,
  add column if not exists removed_by uuid references auth.users(id) on delete set null;

create index if not exists commerce_store_domains_ssl_monitor_idx
  on public.commerce_store_domains(ssl_status, ssl_expires_at)
  where status = 'active';

-- Only a verified domain attached to an active store can be activated. This
-- closes the race where a DNS check completes after the store was unpublished.
create or replace function commerce_private.guard_commerce_store_domain_activation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_store_status text;
begin
  if new.status = 'active' then
    select status into v_store_status
    from public.commerce_stores
    where id = new.store_id and workspace_id = new.workspace_id;

    if v_store_status is distinct from 'active'
      or new.vercel_verified is distinct from true
      or new.dns_verified is distinct from true then
      raise exception 'A custom domain requires an active store and verified ownership and DNS'
        using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function commerce_private.guard_commerce_store_domain_activation() from public, anon, authenticated;

drop trigger if exists commerce_store_domains_guard_activation on public.commerce_store_domains;
create trigger commerce_store_domains_guard_activation
before insert or update of status, store_id, workspace_id, vercel_verified, dns_verified
on public.commerce_store_domains
for each row execute function commerce_private.guard_commerce_store_domain_activation();

-- Public host lookup exposes only the route target. DNS challenges, provider
-- IDs, SSL metadata and workspace identifiers remain private.
create or replace function public.resolve_commerce_storefront_domain(p_domain text)
returns table(workspace_slug text, store_slug text)
language sql
stable
security definer
set search_path = ''
as $$
  select d.workspace_slug, d.store_slug
  from public.commerce_store_domains d
  join public.commerce_stores s
    on s.id = d.store_id and s.workspace_id = d.workspace_id
  where d.domain = lower(trim(p_domain))
    and d.status = 'active'
    and d.vercel_verified is true
    and d.dns_verified is true
    and s.status = 'active'
  limit 1;
$$;
revoke all on function public.resolve_commerce_storefront_domain(text) from public, anon, authenticated;
grant execute on function public.resolve_commerce_storefront_domain(text) to anon, authenticated;

create table if not exists public.commerce_storefront_publications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  store_id uuid not null,
  revision_id uuid not null,
  environment text not null default 'live' check (environment in ('live')),
  publication_status text not null default 'published' check (publication_status in ('published')),
  deployment_status text not null default 'not_required'
    check (deployment_status in ('not_required','queued','building','ready','error')),
  published_theme jsonb not null check (jsonb_typeof(published_theme) = 'object'),
  published_by uuid not null references auth.users(id) on delete restrict,
  published_at timestamptz not null default now(),
  foreign key (store_id, workspace_id)
    references public.commerce_stores(id, workspace_id) on delete cascade,
  unique (store_id, revision_id)
);

create index if not exists commerce_storefront_publications_history_idx
  on public.commerce_storefront_publications(store_id, published_at desc);

alter table public.commerce_storefront_publications enable row level security;
revoke all on public.commerce_storefront_publications from public, anon, authenticated;
grant select on public.commerce_storefront_publications to authenticated;
grant all on public.commerce_storefront_publications to service_role;

drop policy if exists commerce_storefront_publications_owner_read
  on public.commerce_storefront_publications;
create policy commerce_storefront_publications_owner_read
  on public.commerce_storefront_publications
  for select to authenticated
  using (commerce_private.has_workspace_role(workspace_id, array['owner','admin']));

-- Draft writes use the same optimistic concurrency rule as live publish,
-- preventing an old editor tab from replacing newer channel settings.
create or replace function public.save_commerce_storefront_theme_draft(
  p_workspace_id uuid,
  p_store_id uuid,
  p_settings jsonb,
  p_expected_settings jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $draft$
declare
  v_user_id uuid := auth.uid();
  v_channel_id uuid;
  v_current_settings jsonb;
  v_draft jsonb;
begin
  if v_user_id is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin']) then
    raise exception 'Only workspace owners and admins can save storefront drafts'
      using errcode = '42501';
  end if;

  if p_settings is null or jsonb_typeof(p_settings) <> 'object'
    or jsonb_typeof(p_settings -> 'storefrontDrafts') <> 'object' then
    raise exception 'Invalid storefront draft payload' using errcode = '22023';
  end if;
  v_draft := p_settings -> 'storefrontDrafts' -> (p_store_id::text);
  if v_draft is null or jsonb_typeof(v_draft) <> 'object' then
    raise exception 'Storefront draft is missing' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.commerce_stores
    where id = p_store_id and workspace_id = p_workspace_id
  ) then
    raise exception 'Store was not found in this workspace' using errcode = 'P0002';
  end if;

  select id, settings into v_channel_id, v_current_settings
  from public.commerce_sales_channels
  where workspace_id = p_workspace_id and kind = 'online_store'
  for update;
  if v_channel_id is null then
    raise exception 'Online store channel was not found' using errcode = 'P0002';
  end if;
  if v_current_settings is distinct from p_expected_settings then
    raise exception 'Storefront settings changed while saving. Reload the editor and try again.'
      using errcode = '40001';
  end if;

  update public.commerce_sales_channels
  set settings = p_settings
  where id = v_channel_id and workspace_id = p_workspace_id;
end;
$draft$;

revoke all on function public.save_commerce_storefront_theme_draft(uuid,uuid,jsonb,jsonb)
  from public, anon;
grant execute on function public.save_commerce_storefront_theme_draft(uuid,uuid,jsonb,jsonb)
  to authenticated;

-- Store design publishing is a data publication, not a Vercel application
-- deployment. Keep the theme update and publication event in one transaction.
create or replace function public.publish_commerce_storefront_theme(
  p_workspace_id uuid,
  p_store_id uuid,
  p_settings jsonb,
  p_expected_settings jsonb,
  p_revision_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_store_status text;
  v_channel_id uuid;
  v_current_settings jsonb;
  v_theme jsonb;
  v_publication_id uuid;
begin
  if v_user_id is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin']) then
    raise exception 'Only workspace owners and admins can publish storefront designs'
      using errcode = '42501';
  end if;

  if p_revision_id is null
    or p_settings is null
    or jsonb_typeof(p_settings) <> 'object'
    or jsonb_typeof(p_settings -> 'storefronts') <> 'object' then
    raise exception 'Invalid storefront publication payload' using errcode = '22023';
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
  if v_current_settings is distinct from p_expected_settings then
    raise exception 'Storefront settings changed while publishing. Reload the editor and try again.'
      using errcode = '40001';
  end if;

  update public.commerce_sales_channels
  set settings = p_settings
  where id = v_channel_id and workspace_id = p_workspace_id;

  insert into public.commerce_storefront_publications (
    workspace_id, store_id, revision_id, environment,
    publication_status, deployment_status, published_theme, published_by
  ) values (
    p_workspace_id, p_store_id, p_revision_id, 'live',
    'published', 'not_required', v_theme, v_user_id
  ) returning id into v_publication_id;

  delete from public.commerce_storefront_publications
  where id in (
    select id
    from public.commerce_storefront_publications
    where store_id = p_store_id
    order by published_at desc, id desc
    offset 20
  );

  return v_publication_id;
end;
$$;

revoke all on function public.publish_commerce_storefront_theme(uuid,uuid,jsonb,jsonb,uuid)
  from public, anon;
grant execute on function public.publish_commerce_storefront_theme(uuid,uuid,jsonb,jsonb,uuid)
  to authenticated;
