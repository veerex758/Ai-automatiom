-- Workspace-scoped custom domains. A domain is publicly routable only after
-- Vercel ownership verification AND DNS configuration are both confirmed.
create table public.commerce_store_domains (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  store_id uuid not null,
  domain text not null unique check (
    char_length(domain) between 4 and 253
    and domain = lower(domain)
    and domain ~ '^[a-z0-9][a-z0-9.-]*[a-z0-9]$'
    and domain !~ '\.\.'
    and domain !~ '-\.'
    and domain !~ '\.-'
  ),
  workspace_slug text not null,
  store_slug text not null,
  status text not null default 'pending_dns'
    check (status in ('pending_dns','active','disabled','error','removed')),
  vercel_verified boolean not null default false,
  dns_verified boolean not null default false,
  required_dns_records jsonb not null default '[]'::jsonb
    check (jsonb_typeof(required_dns_records) = 'array'),
  vercel_project_domain_id text,
  last_checked_at timestamptz,
  last_error_code text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (store_id, workspace_id)
    references public.commerce_stores(id, workspace_id) on delete cascade,
  check (status <> 'active' or (vercel_verified and dns_verified))
);

create index commerce_store_domains_workspace_created_idx
  on public.commerce_store_domains(workspace_id, created_at desc);
create index commerce_store_domains_store_active_idx
  on public.commerce_store_domains(workspace_id, store_id)
  where status = 'active';

alter table public.commerce_store_domains enable row level security;
revoke all on public.commerce_store_domains from public, anon, authenticated;
grant select(domain, workspace_slug, store_slug, status)
  on public.commerce_store_domains to anon;
grant select on public.commerce_store_domains to authenticated;
grant all on public.commerce_store_domains to service_role;

create policy commerce_store_domains_public_route on public.commerce_store_domains
  for select to anon using (status = 'active');

create policy commerce_store_domains_workspace_read on public.commerce_store_domains
  for select to authenticated
  using (commerce_private.has_workspace_role(workspace_id, array['owner','admin']));

create or replace function commerce_private.sync_commerce_store_domain_slugs()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'commerce_stores' then
    update public.commerce_store_domains
    set store_slug = new.slug,
        status = case
          when new.status <> 'active' then 'disabled'
          when vercel_verified and dns_verified then 'active'
          else 'pending_dns'
        end,
        updated_at = now()
    where store_id = new.id and workspace_id = new.workspace_id
      and status <> 'removed';
  elsif tg_table_name = 'commerce_workspaces' then
    update public.commerce_store_domains
    set workspace_slug = new.slug, updated_at = now()
    where workspace_id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function commerce_private.sync_commerce_store_domain_slugs() from public, anon, authenticated;

create trigger commerce_store_domains_sync_store
after update of slug, status on public.commerce_stores
for each row execute function commerce_private.sync_commerce_store_domain_slugs();

create trigger commerce_store_domains_sync_workspace
after update of slug on public.commerce_workspaces
for each row execute function commerce_private.sync_commerce_store_domain_slugs();
