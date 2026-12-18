-- Minimal operational evidence for workers and encrypted backup runs.
-- These records are service-role only; merchant pages read them through the server admin client.

create table public.commerce_worker_heartbeats (
  worker_name text primary key check (worker_name ~ '^[a-z0-9][a-z0-9-]{1,63}$'),
  last_seen_at timestamptz not null default now(),
  last_success_at timestamptz,
  last_failure_at timestamptz,
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  last_duration_ms integer check (last_duration_ms is null or last_duration_ms >= 0),
  last_error_code text,
  metadata jsonb not null default '{}'::jsonb check (jsonb_typeof(metadata) = 'object')
);

create table public.commerce_backup_runs (
  id uuid primary key default gen_random_uuid(),
  run_id text not null unique check (char_length(run_id) between 1 and 120),
  status text not null default 'started' check (status in ('started','completed','failed','restore_verified')),
  artifact_uri text,
  sha256 text check (sha256 is null or sha256 ~ '^[0-9a-f]{64}$'),
  size_bytes bigint check (size_bytes is null or size_bytes > 0),
  storage_object_count bigint not null default 0 check (storage_object_count >= 0),
  storage_bytes bigint not null default 0 check (storage_bytes >= 0),
  storage_buckets text[] not null default array[]::text[],
  error_code text,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  restore_verified_at timestamptz,
  restore_target_label text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (status not in ('completed','restore_verified') or (
    artifact_uri is not null and sha256 is not null and size_bytes is not null and completed_at is not null
  )),
  check (status <> 'restore_verified' or (restore_verified_at is not null and restore_target_label is not null))
);

create index commerce_backup_runs_created_idx on public.commerce_backup_runs(started_at desc);

alter table public.commerce_worker_heartbeats enable row level security;
alter table public.commerce_backup_runs enable row level security;
revoke all on public.commerce_worker_heartbeats from public, anon, authenticated;
revoke all on public.commerce_backup_runs from public, anon, authenticated;
grant all on public.commerce_worker_heartbeats to service_role;
grant all on public.commerce_backup_runs to service_role;

create or replace function public.report_commerce_worker_heartbeat(
  p_worker_name text,
  p_success boolean,
  p_duration_ms integer default null,
  p_error_code text default null,
  p_metadata jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only service workers may report operational heartbeats' using errcode = '42501';
  end if;
  if p_worker_name is null or p_worker_name !~ '^[a-z0-9][a-z0-9-]{1,63}$'
    or p_success is null
    or (p_duration_ms is not null and p_duration_ms < 0)
    or (p_error_code is not null and p_error_code !~ '^[a-z0-9_:-]{1,80}$')
    or p_metadata is null or jsonb_typeof(p_metadata) <> 'object' then
    raise exception 'Invalid worker heartbeat' using errcode = '22023';
  end if;

  insert into public.commerce_worker_heartbeats(
    worker_name,last_seen_at,last_success_at,last_failure_at,consecutive_failures,
    last_duration_ms,last_error_code,metadata
  )
  values (
    p_worker_name,now(),case when p_success then now() else null end,
    case when p_success then null else now() end,
    case when p_success then 0 else 1 end,
    p_duration_ms,case when p_success then null else p_error_code end,p_metadata
  )
  on conflict (worker_name) do update set
    last_seen_at = now(),
    last_success_at = case when excluded.last_success_at is not null then now() else commerce_worker_heartbeats.last_success_at end,
    last_failure_at = case when excluded.last_failure_at is not null then now() else commerce_worker_heartbeats.last_failure_at end,
    consecutive_failures = case when p_success then 0 else commerce_worker_heartbeats.consecutive_failures + 1 end,
    last_duration_ms = excluded.last_duration_ms,
    last_error_code = excluded.last_error_code,
    metadata = excluded.metadata;
end;
$$;
revoke all on function public.report_commerce_worker_heartbeat(text,boolean,integer,text,jsonb) from public, anon, authenticated;
grant execute on function public.report_commerce_worker_heartbeat(text,boolean,integer,text,jsonb) to service_role;

create or replace function public.start_commerce_backup_run(p_run_id text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the backup worker may start backup records' using errcode = '42501';
  end if;
  if p_run_id is null or char_length(p_run_id) not between 1 and 120 then
    raise exception 'Invalid backup run identifier' using errcode = '22023';
  end if;
  insert into public.commerce_backup_runs(run_id,status)
  values (p_run_id,'started')
  on conflict (run_id) do update set
    status = 'started',
    artifact_uri = null,
    sha256 = null,
    size_bytes = null,
    error_code = null,
    started_at = now(),
    completed_at = null,
    restore_verified_at = null,
    restore_target_label = null,
    updated_at = now()
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.start_commerce_backup_run(text) from public, anon, authenticated;
grant execute on function public.start_commerce_backup_run(text) to service_role;

create or replace function public.finish_commerce_backup_run(
  p_run_id text,
  p_status text,
  p_artifact_uri text default null,
  p_sha256 text default null,
  p_size_bytes bigint default null,
  p_error_code text default null,
  p_storage_object_count bigint default 0,
  p_storage_bytes bigint default 0,
  p_storage_buckets text[] default array[]::text[]
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the backup worker may finish backup records' using errcode = '42501';
  end if;
  if p_run_id is null or char_length(p_run_id) not between 1 and 120
    or p_status not in ('completed','failed')
    or (p_status = 'completed' and (
      p_artifact_uri is null or char_length(p_artifact_uri) not between 1 and 1024
      or p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$'
      or p_size_bytes is null or p_size_bytes <= 0
      or coalesce(p_storage_object_count,0) < 0
      or coalesce(p_storage_bytes,0) < 0
      or coalesce(cardinality(p_storage_buckets),0) <> 2
      or not (p_storage_buckets <@ array['commerce-product-media','commerce-storefront-media']::text[])
    ))
    or (p_status = 'failed' and p_error_code is null)
    or (p_error_code is not null and p_error_code !~ '^[a-z0-9_:-]{1,80}$') then
    raise exception 'Invalid backup completion record' using errcode = '22023';
  end if;

  update public.commerce_backup_runs
  set status = p_status,
      artifact_uri = p_artifact_uri,
      sha256 = p_sha256,
      size_bytes = p_size_bytes,
      storage_object_count = coalesce(p_storage_object_count,0),
      storage_bytes = coalesce(p_storage_bytes,0),
      storage_buckets = coalesce(p_storage_buckets,array[]::text[]),
      error_code = p_error_code,
      completed_at = now(),
      updated_at = now()
  where run_id = p_run_id and status = 'started';
  return found;
end;
$$;
revoke all on function public.finish_commerce_backup_run(text,text,text,text,bigint,text,bigint,bigint,text[]) from public, anon, authenticated;
grant execute on function public.finish_commerce_backup_run(text,text,text,text,bigint,text,bigint,bigint,text[]) to service_role;

create or replace function public.mark_commerce_backup_restore_verified(
  p_run_id text,
  p_restore_target_label text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the restore verification worker may update restore evidence' using errcode = '42501';
  end if;
  if p_run_id is null or p_restore_target_label is null
    or char_length(btrim(p_restore_target_label)) not between 3 and 100 then
    raise exception 'Invalid restore verification record' using errcode = '22023';
  end if;
  update public.commerce_backup_runs
  set status = 'restore_verified',
      restore_verified_at = now(),
      restore_target_label = btrim(p_restore_target_label),
      updated_at = now()
  where run_id = p_run_id and status = 'completed';
  return found;
end;
$$;
revoke all on function public.mark_commerce_backup_restore_verified(text,text) from public, anon, authenticated;
grant execute on function public.mark_commerce_backup_restore_verified(text,text) to service_role;
)
    or coalesce(p_storage_object_count,0) < 0 or coalesce(p_storage_bytes,0) < 0
    or coalesce(cardinality(p_storage_buckets),0) > 20 then
    raise exception 'Invalid backup completion record' using errcode = '22023';
  end if;

  update public.commerce_backup_runs
  set status = p_status,
      artifact_uri = p_artifact_uri,
      sha256 = p_sha256,
      size_bytes = p_size_bytes,
      error_code = p_error_code,
      completed_at = now(),
      updated_at = now()
  where run_id = p_run_id;
  return found;
end;
$$;
revoke all on function public.finish_commerce_backup_run(text,text,text,text,bigint,text) from public, anon, authenticated;
grant execute on function public.finish_commerce_backup_run(text,text,text,text,bigint,text) to service_role;

create or replace function public.mark_commerce_backup_restore_verified(
  p_run_id text,
  p_restore_target_label text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the restore verification worker may update restore evidence' using errcode = '42501';
  end if;
  if p_run_id is null or p_restore_target_label is null
    or char_length(btrim(p_restore_target_label)) not between 3 and 100 then
    raise exception 'Invalid restore verification record' using errcode = '22023';
  end if;
  update public.commerce_backup_runs
  set status = 'restore_verified',
      restore_verified_at = now(),
      restore_target_label = btrim(p_restore_target_label),
      updated_at = now()
  where run_id = p_run_id and status = 'completed';
  return found;
end;
$$;
revoke all on function public.mark_commerce_backup_restore_verified(text,text) from public, anon, authenticated;
grant execute on function public.mark_commerce_backup_restore_verified(text,text) to service_role;
