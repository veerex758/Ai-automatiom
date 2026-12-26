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
  where id = 'commerce-storefront-media';

  if not found then
    raise exception 'Commerce storefront media bucket is missing';
  end if;
  if v_public is distinct from false then
    raise exception 'Commerce storefront media bucket must remain private';
  end if;
  if v_limit is distinct from 4194304 then
    raise exception 'Commerce storefront media bucket must enforce a 4 MB limit';
  end if;
  if not coalesce(v_types @> array['image/jpeg','image/png','image/webp']::text[], false) then
    raise exception 'Commerce storefront media bucket has an unsafe MIME allowlist';
  end if;
end;
$$;

rollback;
