-- Private, temporary source images for the conversational AI Store Builder.
-- Uploads and reads are performed only by authenticated Next.js server routes using
-- the Commerce service-role client. No browser role receives direct bucket access.

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values (
  'commerce-ai-staging-media',
  'commerce-ai-staging-media',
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
  where id = 'commerce-ai-staging-media';

  if not found or v_public is distinct from false or v_limit is distinct from 4194304
    or not coalesce(v_types @> array['image/jpeg','image/png','image/webp']::text[], false) then
    raise exception 'Commerce AI staging media bucket has unexpected security settings';
  end if;
end;
$$;

create table public.commerce_ai_staged_images (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  store_id uuid not null references public.commerce_stores(id) on delete cascade,
  object_path text not null unique,
  content_type text not null check (content_type in ('image/jpeg','image/png','image/webp')),
  file_size integer not null check (file_size between 24 and 4194304),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  consumed_at timestamptz,
  constraint commerce_ai_staged_images_expiry_check check (expires_at > created_at),
  constraint commerce_ai_staged_images_store_workspace_fkey
    foreign key (store_id, workspace_id)
    references public.commerce_stores(id, workspace_id)
    on delete cascade,
  constraint commerce_ai_staged_images_path_scope_check check (
    object_path ~ (
      '^' || workspace_id::text || '/' || store_id::text ||
      '/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$'
    )
  )
);

create index commerce_ai_staged_images_workspace_expiry_idx
  on public.commerce_ai_staged_images(workspace_id, expires_at)
  where consumed_at is null;

create index commerce_ai_staged_images_store_created_idx
  on public.commerce_ai_staged_images(store_id, created_at desc);

alter table public.commerce_ai_staged_images enable row level security;

revoke all on table public.commerce_ai_staged_images from public, anon, authenticated;
grant all on table public.commerce_ai_staged_images to service_role;
