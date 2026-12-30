begin;

do $$
declare
  v_public boolean;
  v_limit bigint;
  v_types text[];
begin
  select public, file_size_limit, allowed_mime_types
    into v_public, v_limit, v_types
  from storage.buckets
  where id = 'commerce-ai-staging-media';

  if not found then
    raise exception 'AI Store Builder staging bucket is missing';
  end if;
  if v_public is distinct from false then
    raise exception 'AI Store Builder staging images must remain private';
  end if;
  if v_limit <> 4194304 then
    raise exception 'AI Store Builder staging images must be limited to 4 MiB';
  end if;
  if not coalesce(v_types @> array['image/jpeg','image/png','image/webp']::text[], false) then
    raise exception 'AI Store Builder staging bucket must allow only supported raster image types';
  end if;
  if not coalesce((select relrowsecurity from pg_class where oid='public.commerce_ai_staged_images'::regclass), false) then
    raise exception 'AI staging image registry must have row-level security enabled';
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.commerce_ai_staged_images'::regclass
      and conname='commerce_ai_staged_images_store_workspace_fkey'
      and contype='f'
  ) then
    raise exception 'Staged image registry must enforce store/workspace ownership with a composite foreign key';
  end if;
  if exists (
    select 1 from pg_policies
    where schemaname='storage' and tablename='objects'
      and (
        coalesce(qual,'') ilike '%commerce-ai-staging-media%'
        or coalesce(with_check,'') ilike '%commerce-ai-staging-media%'
      )
  ) then
    raise exception 'No browser role may receive direct access to AI staging objects';
  end if;
  if has_table_privilege('anon','public.commerce_ai_staged_images','select')
    or has_table_privilege('authenticated','public.commerce_ai_staged_images','select')
    or has_table_privilege('anon','public.commerce_ai_staged_images','insert')
    or has_table_privilege('authenticated','public.commerce_ai_staged_images','insert') then
    raise exception 'Browser roles must not read or write AI staging image registry records';
  end if;
  if not has_table_privilege('service_role','public.commerce_ai_staged_images','select')
    or not has_table_privilege('service_role','public.commerce_ai_staged_images','insert')
    or not has_table_privilege('service_role','public.commerce_ai_staged_images','delete') then
    raise exception 'The server service role must manage AI staging image registry records';
  end if;
end;
$$;

rollback;
