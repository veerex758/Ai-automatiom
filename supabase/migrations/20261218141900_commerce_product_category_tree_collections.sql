-- First-class hierarchical taxonomy and reusable merchant collections.
-- Legacy commerce_products.category and tags remain available during rollout.

create table public.commerce_product_categories (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  parent_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 80 and name ~ '^[[:alnum:]][[:alnum:] &/_-]*$'),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 80),
  description text check (description is null or char_length(description) <= 500),
  sort_order integer not null default 0 check (sort_order between -100000 and 100000),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (parent_id, workspace_id)
    references public.commerce_product_categories(id, workspace_id) on delete restrict,
  unique (id, workspace_id),
  unique (workspace_id, slug)
);

create unique index commerce_product_categories_sibling_name_unique
  on public.commerce_product_categories(
    workspace_id,
    coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(name)
  );
create index commerce_product_categories_tree_idx
  on public.commerce_product_categories(workspace_id, parent_id, sort_order, lower(name));

create or replace function commerce_private.validate_commerce_product_category_parent()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_parent_depth integer := 0;
  v_contains_self boolean := false;
  v_subtree_depth integer := 0;
begin
  if new.parent_id is null then
    return new;
  end if;
  if new.id is not null and new.parent_id = new.id then
    raise exception 'A category cannot be its own parent' using errcode = '23514';
  end if;

  with recursive ancestors(id, parent_id, depth, path) as (
    select c.id, c.parent_id, 1, array[c.id]
    from public.commerce_product_categories c
    where c.id = new.parent_id and c.workspace_id = new.workspace_id
    union all
    select parent.id, parent.parent_id, ancestors.depth + 1, ancestors.path || parent.id
    from public.commerce_product_categories parent
    join ancestors on parent.id = ancestors.parent_id
    where parent.workspace_id = new.workspace_id
      and not parent.id = any(ancestors.path)
      and ancestors.depth < 6
  )
  select coalesce(max(depth), 0), coalesce(bool_or(id = new.id), false)
  into v_parent_depth, v_contains_self
  from ancestors;

  if v_parent_depth = 0 then
    raise exception 'Parent category must belong to the same workspace' using errcode = '23503';
  end if;
  if v_contains_self then
    raise exception 'Category hierarchy cannot contain a cycle' using errcode = '23514';
  end if;
  if v_parent_depth >= 5 then
    raise exception 'Category hierarchy cannot exceed five levels' using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and new.id is not null then
    with recursive descendants(id, depth, path) as (
      select child.id, 1, array[new.id, child.id]
      from public.commerce_product_categories child
      where child.parent_id = new.id and child.workspace_id = new.workspace_id
      union all
      select child.id, descendants.depth + 1, descendants.path || child.id
      from public.commerce_product_categories child
      join descendants on child.parent_id = descendants.id
      where child.workspace_id = new.workspace_id
        and not child.id = any(descendants.path)
        and descendants.depth < 6
    )
    select coalesce(max(depth), 0) into v_subtree_depth from descendants;

    if v_parent_depth + 1 + v_subtree_depth > 5 then
      raise exception 'Moving this category would exceed the five-level hierarchy limit' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function commerce_private.validate_commerce_product_category_parent() from public, anon, authenticated, service_role;

create trigger commerce_product_categories_parent_guard
before insert or update of parent_id, workspace_id on public.commerce_product_categories
for each row execute function commerce_private.validate_commerce_product_category_parent();

create table public.commerce_product_collections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 100),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 80),
  description text check (description is null or char_length(description) <= 1000),
  is_published boolean not null default false,
  sort_order integer not null default 0 check (sort_order between -100000 and 100000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, workspace_id),
  unique (workspace_id, slug)
);

create index commerce_product_collections_workspace_order_idx
  on public.commerce_product_collections(workspace_id, sort_order, created_at desc);

create table public.commerce_product_collection_products (
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  collection_id uuid not null,
  product_id uuid not null,
  sort_order integer not null default 0 check (sort_order between -100000 and 100000),
  added_at timestamptz not null default now(),
  primary key (workspace_id, collection_id, product_id),
  foreign key (collection_id, workspace_id)
    references public.commerce_product_collections(id, workspace_id) on delete cascade,
  foreign key (product_id, workspace_id)
    references public.commerce_products(id, workspace_id) on delete cascade
);

create index commerce_product_collection_products_product_idx
  on public.commerce_product_collection_products(workspace_id, product_id);

alter table public.commerce_products
  add column if not exists category_id uuid;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'commerce_products_category_workspace_fkey'
      and conrelid = 'public.commerce_products'::regclass
  ) then
    alter table public.commerce_products
      add constraint commerce_products_category_workspace_fkey
      foreign key (category_id, workspace_id)
      references public.commerce_product_categories(id, workspace_id)
      on delete restrict;
  end if;
end
$$;

create index commerce_products_workspace_category_id_idx
  on public.commerce_products(workspace_id, category_id)
  where category_id is not null;

create or replace function commerce_private.validate_commerce_product_category_assignment()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_category_name text;
begin
  if new.category_id is null then
    return new;
  end if;
  select c.name into v_category_name
  from public.commerce_product_categories c
  where c.id = new.category_id and c.workspace_id = new.workspace_id and c.is_active;
  if not found then
    raise exception 'Category must be active and belong to the product workspace' using errcode = '23503';
  end if;
  new.category := v_category_name;
  return new;
end;
$$;
revoke all on function commerce_private.validate_commerce_product_category_assignment() from public, anon, authenticated, service_role;

create trigger commerce_products_category_assignment_guard
before insert or update of category_id, workspace_id, category on public.commerce_products
for each row execute function commerce_private.validate_commerce_product_category_assignment();

alter table public.commerce_product_categories enable row level security;
alter table public.commerce_product_collections enable row level security;
alter table public.commerce_product_collection_products enable row level security;

revoke all on public.commerce_product_categories from public, anon, authenticated, service_role;
revoke all on public.commerce_product_collections from public, anon, authenticated, service_role;
revoke all on public.commerce_product_collection_products from public, anon, authenticated, service_role;
grant select on public.commerce_product_categories to authenticated;
grant select on public.commerce_product_collections to authenticated;
grant select on public.commerce_product_collection_products to authenticated;

create policy "workspace members read product categories"
  on public.commerce_product_categories for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
create policy "workspace members read product collections"
  on public.commerce_product_collections for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
create policy "workspace members read product collection products"
  on public.commerce_product_collection_products for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));

create or replace function commerce_private.create_commerce_product_category_internal(
  p_workspace_id uuid,
  p_name text,
  p_slug text,
  p_parent_id uuid default null,
  p_description text default null,
  p_sort_order integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_id uuid;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to manage product taxonomy' using errcode = '42501';
  end if;
  if p_name is null or char_length(btrim(p_name)) not between 1 and 80
    or p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(p_slug) > 80
    or (p_description is not null and char_length(p_description) > 500)
    or p_sort_order is null or p_sort_order not between -100000 and 100000 then
    raise exception 'Invalid product category details' using errcode = '22023';
  end if;
  if p_parent_id is not null and not exists (
    select 1 from public.commerce_product_categories c
    where c.id = p_parent_id and c.workspace_id = p_workspace_id and c.is_active
  ) then
    raise exception 'Parent category is not active in this workspace' using errcode = '23503';
  end if;

  insert into public.commerce_product_categories(
    workspace_id, parent_id, name, slug, description, sort_order
  ) values (
    p_workspace_id, p_parent_id, btrim(p_name), p_slug, nullif(btrim(coalesce(p_description,'')),''), p_sort_order
  ) returning id into v_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'catalogue.category_created','product_category',v_id,
    jsonb_build_object('parent_id',p_parent_id,'slug',p_slug));
  return v_id;
end;
$$;
revoke all on function commerce_private.create_commerce_product_category_internal(uuid,text,text,uuid,text,integer)
  from public, anon, authenticated, service_role;

create or replace function commerce_private.update_commerce_product_category_internal(
  p_workspace_id uuid,
  p_category_id uuid,
  p_name text,
  p_slug text,
  p_parent_id uuid,
  p_description text,
  p_sort_order integer,
  p_is_active boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_previous_parent uuid;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to manage product taxonomy' using errcode = '42501';
  end if;
  if p_category_id is null or p_name is null or char_length(btrim(p_name)) not between 1 and 80
    or p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(p_slug) > 80
    or (p_description is not null and char_length(p_description) > 500)
    or p_sort_order is null or p_sort_order not between -100000 and 100000
    or p_is_active is null then
    raise exception 'Invalid product category details' using errcode = '22023';
  end if;
  if p_parent_id = p_category_id then
    raise exception 'A category cannot be its own parent' using errcode = '23514';
  end if;
  if p_parent_id is not null and not exists (
    select 1 from public.commerce_product_categories c
    where c.id = p_parent_id and c.workspace_id = p_workspace_id and c.is_active
  ) then
    raise exception 'Parent category is not active in this workspace' using errcode = '23503';
  end if;

  select parent_id into v_previous_parent
  from public.commerce_product_categories
  where id = p_category_id and workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'Category not found in this workspace' using errcode = '23503'; end if;

  update public.commerce_product_categories
  set parent_id = p_parent_id,
      name = btrim(p_name),
      slug = p_slug,
      description = nullif(btrim(coalesce(p_description,'')),''),
      sort_order = p_sort_order,
      is_active = p_is_active,
      updated_at = now()
  where id = p_category_id and workspace_id = p_workspace_id;

  if not p_is_active and exists (
    select 1 from public.commerce_product_categories child
    where child.workspace_id = p_workspace_id and child.parent_id = p_category_id and child.is_active
  ) then
    raise exception 'Move or deactivate child categories before deactivating this category' using errcode = '23514';
  end if;

  if not p_is_active and exists (
    select 1 from public.commerce_products product
    where product.workspace_id = p_workspace_id and product.category_id = p_category_id
  ) then
    raise exception 'Move products to another category before deactivating this category' using errcode = '23514';
  end if;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'catalogue.category_updated','product_category',p_category_id,
    jsonb_build_object('old_parent_id',v_previous_parent,'new_parent_id',p_parent_id,'active',p_is_active));
  return true;
end;
$$;
revoke all on function commerce_private.update_commerce_product_category_internal(uuid,uuid,text,text,uuid,text,integer,boolean)
  from public, anon, authenticated, service_role;

create or replace function commerce_private.create_commerce_product_collection_internal(
  p_workspace_id uuid,
  p_name text,
  p_slug text,
  p_description text default null,
  p_is_published boolean default false,
  p_sort_order integer default 0
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_id uuid;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to manage product collections' using errcode = '42501';
  end if;
  if p_name is null or char_length(btrim(p_name)) not between 2 and 100
    or p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(p_slug) > 80
    or (p_description is not null and char_length(p_description) > 1000)
    or p_is_published is null or p_sort_order is null or p_sort_order not between -100000 and 100000 then
    raise exception 'Invalid collection details' using errcode = '22023';
  end if;

  insert into public.commerce_product_collections(
    workspace_id,name,slug,description,is_published,sort_order
  ) values (
    p_workspace_id,btrim(p_name),p_slug,nullif(btrim(coalesce(p_description,'')),''),p_is_published,p_sort_order
  ) returning id into v_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'catalogue.collection_created','product_collection',v_id,
    jsonb_build_object('slug',p_slug,'published',p_is_published));
  return v_id;
end;
$$;
revoke all on function commerce_private.create_commerce_product_collection_internal(uuid,text,text,text,boolean,integer)
  from public, anon, authenticated, service_role;

create or replace function commerce_private.update_commerce_product_collection_internal(
  p_workspace_id uuid,
  p_collection_id uuid,
  p_name text,
  p_slug text,
  p_description text,
  p_is_published boolean,
  p_sort_order integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to manage product collections' using errcode = '42501';
  end if;
  if p_collection_id is null or p_name is null or char_length(btrim(p_name)) not between 2 and 100
    or p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(p_slug) > 80
    or (p_description is not null and char_length(p_description) > 1000)
    or p_is_published is null or p_sort_order is null or p_sort_order not between -100000 and 100000 then
    raise exception 'Invalid collection details' using errcode = '22023';
  end if;

  update public.commerce_product_collections
  set name = btrim(p_name), slug = p_slug,
      description = nullif(btrim(coalesce(p_description,'')),''),
      is_published = p_is_published, sort_order = p_sort_order, updated_at = now()
  where id = p_collection_id and workspace_id = p_workspace_id;
  if not found then raise exception 'Collection not found in this workspace' using errcode = '23503'; end if;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'catalogue.collection_updated','product_collection',p_collection_id,
    jsonb_build_object('slug',p_slug,'published',p_is_published));
  return true;
end;
$$;
revoke all on function commerce_private.update_commerce_product_collection_internal(uuid,uuid,text,text,text,boolean,integer)
  from public, anon, authenticated, service_role;

create or replace function commerce_private.set_commerce_product_collection_membership_internal(
  p_workspace_id uuid,
  p_collection_id uuid,
  p_product_id uuid,
  p_is_member boolean,
  p_sort_order integer default 0
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to manage product collections' using errcode = '42501';
  end if;
  if p_collection_id is null or p_product_id is null or p_is_member is null
    or p_sort_order is null or p_sort_order not between -100000 and 100000 then
    raise exception 'Invalid collection membership details' using errcode = '22023';
  end if;
  if not exists (select 1 from public.commerce_product_collections c where c.id = p_collection_id and c.workspace_id = p_workspace_id)
    or not exists (select 1 from public.commerce_products p where p.id = p_product_id and p.workspace_id = p_workspace_id) then
    raise exception 'Collection or product not found in this workspace' using errcode = '23503';
  end if;

  if p_is_member then
    insert into public.commerce_product_collection_products(workspace_id,collection_id,product_id,sort_order)
    values (p_workspace_id,p_collection_id,p_product_id,p_sort_order)
    on conflict (workspace_id,collection_id,product_id) do update set sort_order = excluded.sort_order;
  else
    delete from public.commerce_product_collection_products
    where workspace_id = p_workspace_id and collection_id = p_collection_id and product_id = p_product_id;
  end if;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,case when p_is_member then 'catalogue.collection_product_added' else 'catalogue.collection_product_removed' end,
    'product_collection',p_collection_id,jsonb_build_object('product_id',p_product_id));
  return true;
end;
$$;
revoke all on function commerce_private.set_commerce_product_collection_membership_internal(uuid,uuid,uuid,boolean,integer)
  from public, anon, authenticated, service_role;

create or replace function commerce_private.set_commerce_product_category_internal(
  p_workspace_id uuid,
  p_product_id uuid,
  p_category_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_category_name text;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to manage product taxonomy' using errcode = '42501';
  end if;
  if p_category_id is not null then
    select name into v_category_name
    from public.commerce_product_categories
    where id = p_category_id and workspace_id = p_workspace_id and is_active;
    if not found then raise exception 'Category not found or inactive in this workspace' using errcode = '23503'; end if;
  end if;

  update public.commerce_products
  set category_id = p_category_id,
      category = v_category_name,
      updated_at = now()
  where id = p_product_id and workspace_id = p_workspace_id;
  if not found then raise exception 'Product not found in this workspace' using errcode = '23503'; end if;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'catalogue.product_category_set','product',p_product_id,
    jsonb_build_object('category_id',p_category_id,'category',v_category_name));
  return true;
end;
$$;
revoke all on function commerce_private.set_commerce_product_category_internal(uuid,uuid,uuid)
  from public, anon, authenticated, service_role;

create or replace function public.create_commerce_product_category(
  p_workspace_id uuid,p_name text,p_slug text,p_parent_id uuid default null,
  p_description text default null,p_sort_order integer default 0
)
returns uuid
language sql
security definer
set search_path = ''
as $$ select commerce_private.create_commerce_product_category_internal($1,$2,$3,$4,$5,$6); $$;
revoke all on function public.create_commerce_product_category(uuid,text,text,uuid,text,integer) from public,anon;
grant execute on function public.create_commerce_product_category(uuid,text,text,uuid,text,integer) to authenticated;

create or replace function public.update_commerce_product_category(
  p_workspace_id uuid,p_category_id uuid,p_name text,p_slug text,p_parent_id uuid,
  p_description text,p_sort_order integer,p_is_active boolean
)
returns boolean
language sql
security definer
set search_path = ''
as $$ select commerce_private.update_commerce_product_category_internal($1,$2,$3,$4,$5,$6,$7,$8); $$;
revoke all on function public.update_commerce_product_category(uuid,uuid,text,text,uuid,text,integer,boolean) from public,anon;
grant execute on function public.update_commerce_product_category(uuid,uuid,text,text,uuid,text,integer,boolean) to authenticated;

create or replace function public.create_commerce_product_collection(
  p_workspace_id uuid,p_name text,p_slug text,p_description text default null,
  p_is_published boolean default false,p_sort_order integer default 0
)
returns uuid
language sql
security definer
set search_path = ''
as $$ select commerce_private.create_commerce_product_collection_internal($1,$2,$3,$4,$5,$6); $$;
revoke all on function public.create_commerce_product_collection(uuid,text,text,text,boolean,integer) from public,anon;
grant execute on function public.create_commerce_product_collection(uuid,text,text,text,boolean,integer) to authenticated;

create or replace function public.update_commerce_product_collection(
  p_workspace_id uuid,p_collection_id uuid,p_name text,p_slug text,p_description text,
  p_is_published boolean,p_sort_order integer
)
returns boolean
language sql
security definer
set search_path = ''
as $$ select commerce_private.update_commerce_product_collection_internal($1,$2,$3,$4,$5,$6,$7); $$;
revoke all on function public.update_commerce_product_collection(uuid,uuid,text,text,text,boolean,integer) from public,anon;
grant execute on function public.update_commerce_product_collection(uuid,uuid,text,text,text,boolean,integer) to authenticated;

create or replace function public.set_commerce_product_collection_membership(
  p_workspace_id uuid,p_collection_id uuid,p_product_id uuid,p_is_member boolean,p_sort_order integer default 0
)
returns boolean
language sql
security definer
set search_path = ''
as $$ select commerce_private.set_commerce_product_collection_membership_internal($1,$2,$3,$4,$5); $$;
revoke all on function public.set_commerce_product_collection_membership(uuid,uuid,uuid,boolean,integer) from public,anon;
grant execute on function public.set_commerce_product_collection_membership(uuid,uuid,uuid,boolean,integer) to authenticated;

create or replace function public.set_commerce_product_category(
  p_workspace_id uuid,p_product_id uuid,p_category_id uuid
)
returns boolean
language sql
security definer
set search_path = ''
as $$ select commerce_private.set_commerce_product_category_internal($1,$2,$3); $$;
revoke all on function public.set_commerce_product_category(uuid,uuid,uuid) from public,anon;
grant execute on function public.set_commerce_product_category(uuid,uuid,uuid) to authenticated;

-- The public catalogue exposes only active, in-stock products and published
-- collections. No membership tables or private merchant settings are exposed.
create or replace function commerce_private.get_public_storefront(
  p_workspace_slug text,
  p_store_slug text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid;
  v_workspace_name text;
  v_currency char(3);
  v_store_id uuid;
  v_store_name text;
  v_result jsonb;
begin
  if p_workspace_slug is null or p_store_slug is null
    or char_length(p_workspace_slug) > 80
    or char_length(p_store_slug) > 80 then
    return null;
  end if;

  select w.id, w.name, w.default_currency, s.id, s.name
  into v_workspace_id, v_workspace_name, v_currency, v_store_id, v_store_name
  from public.commerce_workspaces w
  join public.commerce_stores s on s.workspace_id = w.id
  join public.commerce_sales_channels sc on sc.workspace_id = w.id
    and sc.kind = 'online_store' and sc.status = 'active'
  where w.slug = lower(p_workspace_slug)
    and s.slug = lower(p_store_slug)
    and s.status = 'active'
  limit 1;

  if not found then return null; end if;

  select jsonb_build_object(
    'workspace', jsonb_build_object('slug',lower(p_workspace_slug),'name',v_workspace_name,'currency',v_currency),
    'store', jsonb_build_object('id',v_store_id,'name',v_store_name,'slug',lower(p_store_slug)),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',p.id,
        'title',p.title,
        'description',p.description,
        'category_id',p.category_id,
        'category',p.category,
        'tags',p.tags,
        'variants',coalesce((
          select jsonb_agg(jsonb_build_object(
            'id',pv.id,
            'title',pv.title,
            'option_values',pv.option_values,
            'price_minor',pv.price_minor,
            'currency',pv.currency,
            'in_stock',true
          ) order by pv.created_at)
          from public.commerce_product_variants pv
          where pv.workspace_id = p.workspace_id and pv.product_id = p.id
            and pv.currency = v_currency
            and exists (
              select 1 from public.commerce_inventory_levels il
              where il.workspace_id = pv.workspace_id and il.variant_id = pv.id
                and il.quantity_on_hand > il.quantity_reserved
            )
        ),'[]'::jsonb)
      ) order by p.created_at desc)
      from public.commerce_products p
      where p.workspace_id = v_workspace_id and p.status = 'active'
        and exists (
          select 1 from public.commerce_product_variants pv
          where pv.workspace_id = p.workspace_id and pv.product_id = p.id
            and pv.currency = v_currency
            and exists (
              select 1 from public.commerce_inventory_levels il
              where il.workspace_id = pv.workspace_id and il.variant_id = pv.id
                and il.quantity_on_hand > il.quantity_reserved
            )
        )
    ),'[]'::jsonb),
    'collections', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',collection.id,
        'name',collection.name,
        'slug',collection.slug,
        'description',collection.description,
        'product_ids',coalesce((
          select jsonb_agg(membership.product_id order by membership.sort_order, product.title)
          from public.commerce_product_collection_products membership
          join public.commerce_products product
            on product.id = membership.product_id and product.workspace_id = membership.workspace_id
          where membership.workspace_id = v_workspace_id
            and membership.collection_id = collection.id
            and product.status = 'active'
            and exists (
              select 1 from public.commerce_product_variants pv
              where pv.workspace_id = product.workspace_id and pv.product_id = product.id
                and pv.currency = v_currency
                and exists (
                  select 1 from public.commerce_inventory_levels il
                  where il.workspace_id = pv.workspace_id and il.variant_id = pv.id
                    and il.quantity_on_hand > il.quantity_reserved
                )
            )
        ),'[]'::jsonb)
      ) order by collection.sort_order, collection.name)
      from public.commerce_product_collections collection
      where collection.workspace_id = v_workspace_id and collection.is_published
        and exists (
          select 1
          from public.commerce_product_collection_products membership
          join public.commerce_products product
            on product.id = membership.product_id and product.workspace_id = membership.workspace_id
          where membership.workspace_id = v_workspace_id
            and membership.collection_id = collection.id
            and product.status = 'active'
            and exists (
              select 1 from public.commerce_product_variants pv
              where pv.workspace_id = product.workspace_id and pv.product_id = product.id
                and pv.currency = v_currency
                and exists (
                  select 1 from public.commerce_inventory_levels il
                  where il.workspace_id = pv.workspace_id and il.variant_id = pv.id
                    and il.quantity_on_hand > il.quantity_reserved
                )
            )
        )
    ),'[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;
revoke all on function commerce_private.get_public_storefront(text,text) from public;
grant usage on schema commerce_private to anon, authenticated;
grant execute on function commerce_private.get_public_storefront(text,text) to anon, authenticated;
