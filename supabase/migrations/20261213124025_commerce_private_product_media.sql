-- Private product media storage. Apply only to the dedicated Commerce project.
alter table public.commerce_products
  add column media_object_path text;

alter table public.commerce_products
  add constraint commerce_products_media_path_scope_check
  check (
    media_object_path is null
    or media_object_path ~ (
      '^' || workspace_id::text || '/' || id::text ||
      '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
    )
  );

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values (
  'commerce-product-media',
  'commerce-product-media',
  false,
  4194304,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

do $$
declare
  v_public boolean;
  v_limit bigint;
  v_types text[];
begin
  select public, file_size_limit, allowed_mime_types
  into v_public, v_limit, v_types
  from storage.buckets
  where id = 'commerce-product-media';

  if not found or v_public is distinct from false or v_limit <> 4194304
    or not (v_types @> array['image/jpeg','image/png','image/webp']::text[]) then
    raise exception 'Commerce product media bucket has unexpected security settings';
  end if;
end;
$$;

create policy commerce_product_media_workspace_read
on storage.objects
for select
to authenticated
using (
  bucket_id = 'commerce-product-media'
  and exists (
    select 1
    from public.commerce_products p
    join public.commerce_workspace_members wm
      on wm.workspace_id = p.workspace_id
    where p.workspace_id::text = (storage.foldername(name))[1]
      and p.id::text = (storage.foldername(name))[2]
      and wm.user_id = (select auth.uid())
  )
);

create policy commerce_product_media_manager_insert
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'commerce-product-media'
  and exists (
    select 1
    from public.commerce_products p
    where p.workspace_id::text = (storage.foldername(name))[1]
      and p.id::text = (storage.foldername(name))[2]
      and commerce_private.has_workspace_role(
        p.workspace_id,
        array['owner','admin','manager']::text[]
      )
      and name ~ (
        '^' || p.workspace_id::text || '/' || p.id::text ||
        '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
      )
  )
);

create policy commerce_product_media_manager_update
on storage.objects
for update
to authenticated
using (
  bucket_id = 'commerce-product-media'
  and exists (
    select 1
    from public.commerce_products p
    where p.workspace_id::text = (storage.foldername(name))[1]
      and p.id::text = (storage.foldername(name))[2]
      and commerce_private.has_workspace_role(
        p.workspace_id,
        array['owner','admin','manager']::text[]
      )
  )
)
with check (
  bucket_id = 'commerce-product-media'
  and exists (
    select 1
    from public.commerce_products p
    where p.workspace_id::text = (storage.foldername(name))[1]
      and p.id::text = (storage.foldername(name))[2]
      and commerce_private.has_workspace_role(
        p.workspace_id,
        array['owner','admin','manager']::text[]
      )
      and name ~ (
        '^' || p.workspace_id::text || '/' || p.id::text ||
        '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
      )
  )
);

create policy commerce_product_media_manager_delete
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'commerce-product-media'
  and exists (
    select 1
    from public.commerce_products p
    where p.workspace_id::text = (storage.foldername(name))[1]
      and p.id::text = (storage.foldername(name))[2]
      and commerce_private.has_workspace_role(
        p.workspace_id,
        array['owner','admin','manager']::text[]
      )
  )
);

create or replace function commerce_private.set_commerce_product_media_internal(
  p_workspace_id uuid,
  p_product_id uuid,
  p_media_object_path text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_previous_path text;
begin
  if v_user_id is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to manage product media' using errcode = '42501';
  end if;

  if p_media_object_path is not null and p_media_object_path !~ (
    '^' || p_workspace_id::text || '/' || p_product_id::text ||
    '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
  ) then
    raise exception 'Invalid product media path' using errcode = '22023';
  end if;

  select media_object_path into v_previous_path
  from public.commerce_products
  where id = p_product_id and workspace_id = p_workspace_id
  for update;

  if not found then
    raise exception 'Product not found in this workspace' using errcode = '23503';
  end if;

  update public.commerce_products
  set media_object_path = p_media_object_path,
      updated_at = now()
  where id = p_product_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  )
  values (
    p_workspace_id, v_user_id, 'product.media_changed', 'product', p_product_id,
    jsonb_build_object('has_media', p_media_object_path is not null)
  );

  return v_previous_path;
end;
$$;

revoke all on function commerce_private.set_commerce_product_media_internal(uuid,uuid,text)
  from public, anon;
grant execute on function commerce_private.set_commerce_product_media_internal(uuid,uuid,text)
  to authenticated;

create or replace function public.set_commerce_product_media(
  p_workspace_id uuid,
  p_product_id uuid,
  p_media_object_path text
)
returns text
language sql
set search_path = ''
as $$
  select commerce_private.set_commerce_product_media_internal(
    p_workspace_id, p_product_id, p_media_object_path
  );
$$;

revoke all on function public.set_commerce_product_media(uuid,uuid,text) from public, anon;
grant execute on function public.set_commerce_product_media(uuid,uuid,text) to authenticated;
