-- Workspace-scoped developer API credentials and a server-only fixed-window limiter.
-- Plaintext credentials are never stored. The API only exposes explicitly scoped read endpoints.

create table public.commerce_api_keys (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 2 and 80),
  key_prefix text not null unique check (char_length(key_prefix) between 12 and 24),
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  scopes text[] not null check (
    cardinality(scopes) between 1 and 2
    and scopes <@ array['catalog:read', 'orders:read']::text[]
  ),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  constraint commerce_api_keys_expiry_check check (expires_at > created_at)
);

create index commerce_api_keys_workspace_created_idx
  on public.commerce_api_keys(workspace_id, created_at desc);
create index commerce_api_keys_workspace_active_idx
  on public.commerce_api_keys(workspace_id, expires_at)
  where revoked_at is null;

create table public.commerce_api_rate_limits (
  api_key_id uuid not null,
  window_started_at timestamptz not null,
  request_count integer not null check (request_count > 0),
  primary key (api_key_id, window_started_at)
);

alter table public.commerce_api_keys enable row level security;
alter table public.commerce_api_rate_limits enable row level security;

revoke all on table public.commerce_api_keys from public, anon, authenticated;
revoke all on table public.commerce_api_rate_limits from public, anon, authenticated;
grant all on table public.commerce_api_keys to service_role;
grant all on table public.commerce_api_rate_limits to service_role;

create or replace function public.consume_commerce_api_rate_limit(
  p_api_key_id uuid,
  p_limit integer default 60
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window timestamptz := date_trunc('minute', now());
  v_count integer;
begin
  if p_api_key_id is null or p_limit is null or p_limit < 1 or p_limit > 1000 then
    raise exception 'Invalid API rate-limit request' using errcode = '22023';
  end if;

  insert into public.commerce_api_rate_limits(api_key_id, window_started_at, request_count)
  values (p_api_key_id, v_window, 1)
  on conflict (api_key_id, window_started_at)
  do update set request_count = public.commerce_api_rate_limits.request_count + 1
  returning request_count into v_count;

  -- Keep only a small rolling window per key; this table is operational state, not an audit log.
  delete from public.commerce_api_rate_limits
  where api_key_id = p_api_key_id
    and window_started_at < v_window - interval '5 minutes';

  return v_count <= p_limit;
end;
$$;

revoke all on function public.consume_commerce_api_rate_limit(uuid, integer) from public, anon, authenticated;
grant execute on function public.consume_commerce_api_rate_limit(uuid, integer) to service_role;
