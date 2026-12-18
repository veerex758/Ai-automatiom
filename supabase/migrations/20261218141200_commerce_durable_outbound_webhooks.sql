-- Durable, workspace-scoped outbound webhook delivery queue.
-- Event rows are enqueued inside the source transaction; delivery is asynchronous.

create table public.commerce_webhook_endpoints (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  label text not null check (char_length(btrim(label)) between 2 and 80),
  url text not null check (url ~ '^https://[^[:space:]]+$' and char_length(url) <= 2048),
  event_types text[] not null check (
    cardinality(event_types) between 1 and 5
    and event_types <@ array[
      'orders.created',
      'orders.status_changed',
      'orders.payment_status_changed',
      'products.created',
      'products.updated'
    ]::text[]
  ),
  is_active boolean not null default true,
  secret_ciphertext text not null,
  secret_iv text not null,
  secret_auth_tag text not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  disabled_at timestamptz,
  unique (id, workspace_id)
);

create index commerce_webhook_endpoints_workspace_created_idx
  on public.commerce_webhook_endpoints(workspace_id, created_at desc);

create table public.commerce_outbound_webhook_deliveries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  endpoint_id uuid not null,
  event_key text not null check (char_length(event_key) between 8 and 240),
  event_type text not null check (event_type in (
    'orders.created','orders.status_changed','orders.payment_status_changed','products.created','products.updated'
  )),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  status text not null default 'queued' check (status in ('queued','delivering','retry','delivered','dead_letter')),
  attempt_count integer not null default 0 check (attempt_count >= 0),
  next_attempt_at timestamptz not null default now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  last_http_status integer,
  last_error_code text,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (endpoint_id, workspace_id) references public.commerce_webhook_endpoints(id, workspace_id) on delete cascade,
  unique(endpoint_id, event_key)
);

create index commerce_outbound_webhook_queue_idx
  on public.commerce_outbound_webhook_deliveries(status, next_attempt_at, created_at)
  where status in ('queued','retry','delivering');
create index commerce_outbound_webhook_workspace_created_idx
  on public.commerce_outbound_webhook_deliveries(workspace_id, created_at desc);

alter table public.commerce_webhook_endpoints enable row level security;
alter table public.commerce_outbound_webhook_deliveries enable row level security;

revoke all on public.commerce_webhook_endpoints from public, anon, authenticated;
revoke all on public.commerce_outbound_webhook_deliveries from public, anon, authenticated;
grant select (id,label,url,event_types,is_active,created_at,updated_at,disabled_at) on public.commerce_webhook_endpoints to authenticated;
grant select on public.commerce_outbound_webhook_deliveries to authenticated;
grant all on public.commerce_webhook_endpoints to service_role;
grant all on public.commerce_outbound_webhook_deliveries to service_role;

create policy commerce_webhook_endpoints_read on public.commerce_webhook_endpoints
  for select to authenticated
  using (commerce_private.has_workspace_role(workspace_id, array['owner','admin']));

create policy commerce_outbound_webhook_deliveries_read on public.commerce_outbound_webhook_deliveries
  for select to authenticated
  using (commerce_private.has_workspace_role(workspace_id, array['owner','admin']));

create or replace function commerce_private.enqueue_commerce_outbound_webhook_event(
  p_workspace_id uuid,
  p_event_key text,
  p_event_type text,
  p_payload jsonb
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if p_workspace_id is null or p_event_key is null or char_length(p_event_key) not between 8 and 240
    or p_event_type not in (
      'orders.created','orders.status_changed','orders.payment_status_changed','products.created','products.updated'
    )
    or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Invalid outbound webhook event' using errcode = '22023';
  end if;

  insert into public.commerce_outbound_webhook_deliveries(
    workspace_id, endpoint_id, event_key, event_type, payload
  )
  select p_workspace_id, e.id, p_event_key, p_event_type, p_payload
  from public.commerce_webhook_endpoints e
  where e.workspace_id = p_workspace_id
    and e.is_active
    and p_event_type = any(e.event_types)
  on conflict (endpoint_id, event_key) do nothing;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;
revoke all on function commerce_private.enqueue_commerce_outbound_webhook_event(uuid,text,text,jsonb) from public, anon, authenticated, service_role;

create or replace function commerce_private.capture_commerce_order_webhook_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform commerce_private.enqueue_commerce_outbound_webhook_event(
      new.workspace_id,
      'order:' || new.id::text || ':orders.created:' || coalesce(new.updated_at, new.created_at)::text,
      'orders.created',
      jsonb_build_object(
        'id', new.id,
        'order_number', new.order_number,
        'status', new.status,
        'payment_status', new.payment_status,
        'currency', new.currency,
        'subtotal_minor', new.subtotal_minor,
        'total_minor', new.total_minor,
        'created_at', new.created_at,
        'updated_at', new.updated_at
      )
    );
    return new;
  end if;

  if old.status is distinct from new.status then
    perform commerce_private.enqueue_commerce_outbound_webhook_event(
      new.workspace_id,
      'order:' || new.id::text || ':orders.status_changed:' || coalesce(new.updated_at, new.created_at)::text,
      'orders.status_changed',
      jsonb_build_object(
        'id', new.id,
        'order_number', new.order_number,
        'status', new.status,
        'payment_status', new.payment_status,
        'currency', new.currency,
        'subtotal_minor', new.subtotal_minor,
        'total_minor', new.total_minor,
        'created_at', new.created_at,
        'updated_at', new.updated_at
      )
    );
  end if;

  if old.payment_status is distinct from new.payment_status then
    perform commerce_private.enqueue_commerce_outbound_webhook_event(
      new.workspace_id,
      'order:' || new.id::text || ':orders.payment_status_changed:' || coalesce(new.updated_at, new.created_at)::text,
      'orders.payment_status_changed',
      jsonb_build_object(
        'id', new.id,
        'order_number', new.order_number,
        'status', new.status,
        'payment_status', new.payment_status,
        'currency', new.currency,
        'subtotal_minor', new.subtotal_minor,
        'total_minor', new.total_minor,
        'created_at', new.created_at,
        'updated_at', new.updated_at
      )
    );
  end if;
  return new;
end;
$$;
revoke all on function commerce_private.capture_commerce_order_webhook_event() from public, anon, authenticated, service_role;

create trigger commerce_outbound_webhooks_order_created
after insert on public.commerce_orders
for each row execute function commerce_private.capture_commerce_order_webhook_event();

create trigger commerce_outbound_webhooks_order_state_changed
after update of status, payment_status on public.commerce_orders
for each row execute function commerce_private.capture_commerce_order_webhook_event();

create or replace function commerce_private.capture_commerce_product_webhook_event()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event_type text;
begin
  v_event_type := case when tg_op = 'INSERT' then 'products.created' else 'products.updated' end;
  perform commerce_private.enqueue_commerce_outbound_webhook_event(
    new.workspace_id,
    'product:' || new.id::text || ':' || v_event_type || ':' || coalesce(new.updated_at, new.created_at)::text,
    v_event_type,
    jsonb_build_object(
      'id', new.id,
      'title', new.title,
      'description', left(coalesce(new.description, ''), 1000),
      'category', new.category,
      'tags', new.tags,
      'status', new.status,
      'created_at', new.created_at,
      'updated_at', new.updated_at
    )
  );
  return new;
end;
$$;
revoke all on function commerce_private.capture_commerce_product_webhook_event() from public, anon, authenticated, service_role;

create trigger commerce_outbound_webhooks_product_created
after insert on public.commerce_products
for each row execute function commerce_private.capture_commerce_product_webhook_event();

create trigger commerce_outbound_webhooks_product_updated
after update of title, description, category, tags, status on public.commerce_products
for each row execute function commerce_private.capture_commerce_product_webhook_event();

create or replace function public.claim_commerce_outbound_webhook_deliveries(p_batch_size integer default 10)
returns table (
  delivery_id uuid,
  workspace_id uuid,
  endpoint_id uuid,
  destination_url text,
  event_key text,
  event_type text,
  payload jsonb,
  attempt_count integer,
  lease_token uuid,
  secret_ciphertext text,
  secret_iv text,
  secret_auth_tag text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the server worker may claim outbound webhook deliveries' using errcode = '42501';
  end if;
  if p_batch_size is null or p_batch_size < 1 or p_batch_size > 50 then
    raise exception 'Batch size must be between 1 and 50' using errcode = '22023';
  end if;

  return query
  with candidates as (
    select d.id
    from public.commerce_outbound_webhook_deliveries d
    join public.commerce_webhook_endpoints e on e.id = d.endpoint_id and e.workspace_id = d.workspace_id
    where e.is_active
      and (
        (d.status in ('queued','retry') and d.next_attempt_at <= now())
        or (d.status = 'delivering' and d.lease_expires_at < now())
      )
    order by d.next_attempt_at asc, d.created_at asc
    for update of d skip locked
    limit p_batch_size
  ),
  claimed as (
    update public.commerce_outbound_webhook_deliveries d
    set status = 'delivering',
        attempt_count = d.attempt_count + 1,
        lease_token = gen_random_uuid(),
        lease_expires_at = now() + interval '90 seconds',
        updated_at = now()
    from candidates c
    where d.id = c.id
    returning d.*
  )
  select c.id, c.workspace_id, c.endpoint_id, e.url, c.event_key, c.event_type, c.payload,
         c.attempt_count, c.lease_token, e.secret_ciphertext, e.secret_iv, e.secret_auth_tag
  from claimed c
  join public.commerce_webhook_endpoints e on e.id = c.endpoint_id and e.workspace_id = c.workspace_id;
end;
$$;
revoke all on function public.claim_commerce_outbound_webhook_deliveries(integer) from public, anon, authenticated;
grant execute on function public.claim_commerce_outbound_webhook_deliveries(integer) to service_role;

create or replace function public.finish_commerce_outbound_webhook_delivery(
  p_delivery_id uuid,
  p_lease_token uuid,
  p_success boolean,
  p_http_status integer default null,
  p_error_code text default null
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_delivery public.commerce_outbound_webhook_deliveries%rowtype;
  v_next text;
  v_seconds integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the server worker may finish outbound webhook deliveries' using errcode = '42501';
  end if;
  if p_delivery_id is null or p_lease_token is null or p_success is null
    or (p_error_code is not null and p_error_code !~ '^[a-z0-9_:-]{1,80}$') then
    raise exception 'Invalid outbound webhook completion' using errcode = '22023';
  end if;

  select * into v_delivery
  from public.commerce_outbound_webhook_deliveries
  where id = p_delivery_id and status = 'delivering' and lease_token = p_lease_token
  for update;
  if not found then return 'lease_lost'; end if;

  if p_success then
    update public.commerce_outbound_webhook_deliveries
    set status = 'delivered', delivered_at = now(), last_http_status = p_http_status,
        last_error_code = null, lease_token = null, lease_expires_at = null, updated_at = now()
    where id = p_delivery_id;
    return 'delivered';
  end if;

  if v_delivery.attempt_count >= 12 then
    v_next := 'dead_letter';
    update public.commerce_outbound_webhook_deliveries
    set status = 'dead_letter', last_http_status = p_http_status,
        last_error_code = p_error_code, lease_token = null, lease_expires_at = null,
        updated_at = now()
    where id = p_delivery_id;
  else
    v_next := 'retry';
    v_seconds := least(21600, (10 * power(2, greatest(0, v_delivery.attempt_count - 1)))::integer);
    update public.commerce_outbound_webhook_deliveries
    set status = 'retry', next_attempt_at = now() + make_interval(secs => v_seconds),
        last_http_status = p_http_status, last_error_code = p_error_code,
        lease_token = null, lease_expires_at = null, updated_at = now()
    where id = p_delivery_id;
  end if;
  return v_next;
end;
$$;
revoke all on function public.finish_commerce_outbound_webhook_delivery(uuid,uuid,boolean,integer,text) from public, anon, authenticated;
grant execute on function public.finish_commerce_outbound_webhook_delivery(uuid,uuid,boolean,integer,text) to service_role;

create or replace function public.retry_commerce_outbound_webhook_delivery(
  p_workspace_id uuid,
  p_delivery_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
begin
  if v_user_id is null or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin']) then
    raise exception 'Not permitted to retry webhook deliveries' using errcode = '42501';
  end if;

  update public.commerce_outbound_webhook_deliveries
  set status = 'queued', attempt_count = 0, next_attempt_at = now(),
      lease_token = null, lease_expires_at = null, last_http_status = null,
      last_error_code = null, updated_at = now()
  where id = p_delivery_id and workspace_id = p_workspace_id and status = 'dead_letter';
  if not found then return false; end if;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, v_user_id, 'webhook_delivery.retried', 'webhook_delivery', p_delivery_id, '{}'::jsonb);
  return true;
end;
$$;
revoke all on function public.retry_commerce_outbound_webhook_delivery(uuid,uuid) from public, anon;
grant execute on function public.retry_commerce_outbound_webhook_delivery(uuid,uuid) to authenticated;
