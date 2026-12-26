-- Private storefront image storage. Uploads are performed only by authenticated
-- server routes using the Commerce service-role client; no browser role receives
-- direct bucket write permissions.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values (
  'commerce-storefront-media',
  'commerce-storefront-media',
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
  where id = 'commerce-storefront-media';

  if not found or v_public is distinct from false or v_limit is distinct from 4194304
    or not coalesce(v_types @> array['image/jpeg','image/png','image/webp']::text[], false) then
    raise exception 'Commerce storefront media bucket has unexpected security settings';
  end if;
end;
$$;
