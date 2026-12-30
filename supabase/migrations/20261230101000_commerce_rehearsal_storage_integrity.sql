-- Restore the isolated Commerce storage baseline when a previously recorded
-- storage migration did not leave its expected bucket/policy state behind.
-- Safe to re-run: buckets and policies are created only when absent.
begin;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values
  ('commerce-product-media','commerce-product-media',false,4194304,array['image/jpeg','image/png','image/webp']),
  ('commerce-storefront-media','commerce-storefront-media',false,4194304,array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

do $$
declare
  v_bucket record;
begin
  for v_bucket in
    select id,public,file_size_limit,allowed_mime_types
    from storage.buckets
    where id in ('commerce-product-media','commerce-storefront-media')
  loop
    if v_bucket.public is distinct from false
      or v_bucket.file_size_limit is distinct from 4194304
      or not coalesce(v_bucket.allowed_mime_types @> array['image/jpeg','image/png','image/webp']::text[],false) then
      raise exception 'Commerce media bucket % has unexpected security settings',v_bucket.id;
    end if;
  end loop;
  if (select count(*) from storage.buckets where id in ('commerce-product-media','commerce-storefront-media')) <> 2 then
    raise exception 'Expected private Commerce media buckets were not created';
  end if;
end;
$$;

do $$
begin
  if not exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='commerce_product_media_workspace_read') then
    execute $policy$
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
      )
    $policy$;
  end if;

  if not exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='commerce_product_media_manager_insert') then
    execute $policy$
      create policy commerce_product_media_manager_insert
      on storage.objects for insert to authenticated
      with check (
        bucket_id='commerce-product-media'
        and exists (
          select 1 from public.commerce_products p
          where p.workspace_id::text=(storage.foldername(name))[1]
            and p.id::text=(storage.foldername(name))[2]
            and commerce_private.has_workspace_role(p.workspace_id,array['owner','admin','manager']::text[])
            and name ~ ('^'||p.workspace_id::text||'/'||p.id::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(jpg|png|webp)$')
        )
      )
    $policy$;
  end if;

  if not exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='commerce_product_media_manager_update') then
    execute $policy$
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
            and name ~ ('^'||p.workspace_id::text||'/'||p.id::text||'/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(jpg|png|webp)$')
        )
      )
    $policy$;
  end if;

  if not exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='commerce_product_media_manager_delete') then
    execute $policy$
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
      )
    $policy$;
  end if;
end;
$$;

commit;
