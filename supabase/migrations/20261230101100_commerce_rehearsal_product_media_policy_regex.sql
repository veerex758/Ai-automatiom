-- Recreate private product-media object policies with exact UUID + extension matching.
begin;

drop policy if exists commerce_product_media_workspace_read on storage.objects;
drop policy if exists commerce_product_media_manager_insert on storage.objects;
drop policy if exists commerce_product_media_manager_update on storage.objects;
drop policy if exists commerce_product_media_manager_delete on storage.objects;

create policy commerce_product_media_workspace_read
on storage.objects for select to authenticated
using (
  bucket_id='commerce-product-media'
  and exists (
    select 1 from public.commerce_products p
    join public.commerce_workspace_members wm on wm.workspace_id=p.workspace_id
    where p.workspace_id::text=(storage.foldername(name))[1]
      and p.id::text=(storage.foldername(name))[2]
      and wm.user_id=(select auth.uid())
  )
);

create policy commerce_product_media_manager_insert
on storage.objects for insert to authenticated
with check (
  bucket_id='commerce-product-media'
  and exists (
    select 1 from public.commerce_products p
    where p.workspace_id::text=(storage.foldername(name))[1]
      and p.id::text=(storage.foldername(name))[2]
      and commerce_private.has_workspace_role(p.workspace_id,array['owner','admin','manager']::text[])
      and name ~ ('^'||p.workspace_id::text||'/'||p.id::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$')
  )
);

create policy commerce_product_media_manager_update
on storage.objects for update to authenticated
using (
  bucket_id='commerce-product-media'
  and exists (
    select 1 from public.commerce_products p
    where p.workspace_id::text=(storage.foldername(name))[1]
      and p.id::text=(storage.foldername(name))[2]
      and commerce_private.has_workspace_role(p.workspace_id,array['owner','admin','manager']::text[])
  )
)
with check (
  bucket_id='commerce-product-media'
  and exists (
    select 1 from public.commerce_products p
    where p.workspace_id::text=(storage.foldername(name))[1]
      and p.id::text=(storage.foldername(name))[2]
      and commerce_private.has_workspace_role(p.workspace_id,array['owner','admin','manager']::text[])
      and name ~ ('^'||p.workspace_id::text||'/'||p.id::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$')
  )
);

create policy commerce_product_media_manager_delete
on storage.objects for delete to authenticated
using (
  bucket_id='commerce-product-media'
  and exists (
    select 1 from public.commerce_products p
    where p.workspace_id::text=(storage.foldername(name))[1]
      and p.id::text=(storage.foldername(name))[2]
      and commerce_private.has_workspace_role(p.workspace_id,array['owner','admin','manager']::text[])
  )
);

commit;
