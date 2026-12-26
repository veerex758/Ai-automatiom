-- Returns and refunds are separate, auditable lifecycles.
-- A refund is never considered complete merely because a provider accepted a request.

create table public.commerce_refund_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  order_id uuid not null,
  payment_attempt_id uuid not null references public.commerce_payment_attempts(id) on delete restrict,
  provider text not null check (provider in ('paystack','flutterwave')),
  original_provider_reference text not null check (char_length(original_provider_reference) between 1 and 180),
  provider_refund_id text,
  provider_refund_reference text,
  amount_minor bigint not null check (amount_minor > 0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  status text not null default 'requested'
    check (status in ('requested','processing','succeeded','failed','needs_attention','needs_reconciliation')),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 128),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  foreign key (order_id, workspace_id) references public.commerce_orders(id, workspace_id) on delete cascade,
  unique (workspace_id, idempotency_key),
  unique (provider, provider_refund_id)
);

create index commerce_refund_requests_order_created_idx
  on public.commerce_refund_requests(workspace_id, order_id, created_at desc);
create index commerce_refund_requests_pending_idx
  on public.commerce_refund_requests(status, updated_at)
  where status in ('requested','processing','needs_attention','needs_reconciliation');

create table public.commerce_return_requests (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  order_id uuid not null,
  order_item_id uuid not null,
  quantity integer not null check (quantity > 0),
  reason text not null check (char_length(btrim(reason)) between 3 and 500),
  status text not null default 'requested'
    check (status in ('requested','approved','rejected','received','cancelled')),
  restock_requested boolean not null default false,
  restocked_at timestamptz,
  created_by uuid not null references auth.users(id) on delete restrict,
  resolved_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  foreign key (order_id, workspace_id) references public.commerce_orders(id, workspace_id) on delete cascade,
  foreign key (order_item_id, workspace_id) references public.commerce_order_items(id, workspace_id) on delete cascade
);

create index commerce_return_requests_order_created_idx
  on public.commerce_return_requests(workspace_id, order_id, created_at desc);
create index commerce_return_requests_pending_idx
  on public.commerce_return_requests(workspace_id, status, created_at)
  where status in ('requested','approved');

alter table public.commerce_refund_requests enable row level security;
alter table public.commerce_return_requests enable row level security;

revoke all on public.commerce_refund_requests from public, anon;
revoke all on public.commerce_return_requests from public, anon;
grant select on public.commerce_refund_requests to authenticated;
grant select on public.commerce_return_requests to authenticated;
grant all on public.commerce_refund_requests to service_role;
grant all on public.commerce_return_requests to service_role;

create policy commerce_refund_requests_read on public.commerce_refund_requests
  for select to authenticated
  using (commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager']));

create policy commerce_return_requests_read on public.commerce_return_requests
  for select to authenticated
  using (commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager']));

create or replace function commerce_private.create_commerce_refund_request_internal(
  p_workspace_id uuid,
  p_order_id uuid,
  p_payment_attempt_id uuid,
  p_amount_minor bigint,
  p_reason text,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_order public.commerce_orders%rowtype;
  v_attempt public.commerce_payment_attempts%rowtype;
  v_reserved bigint;
  v_existing public.commerce_refund_requests%rowtype;
  v_refund_id uuid;
  v_refund_reference text;
begin
  if v_user_id is null or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']) then
    raise exception 'Not permitted to request a refund in this workspace' using errcode = '42501';
  end if;
  if p_amount_minor is null or p_amount_minor <= 0
    or p_reason is null or char_length(btrim(p_reason)) not between 3 and 500
    or p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 128 then
    raise exception 'Invalid refund request' using errcode = '22023';
  end if;

  select * into v_existing from public.commerce_refund_requests
  where workspace_id = p_workspace_id and idempotency_key = p_idempotency_key
  for update;
  if found then
    if v_existing.order_id <> p_order_id
      or v_existing.payment_attempt_id <> p_payment_attempt_id
      or v_existing.amount_minor <> p_amount_minor
      or v_existing.reason <> btrim(p_reason) then
      raise exception 'Idempotency key was reused for a different refund request' using errcode = '23505';
    end if;
    return v_existing.id;
  end if;

  select * into v_order from public.commerce_orders
  where id = p_order_id and workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'Order not found' using errcode = 'P0002'; end if;
  if v_order.payment_status <> 'paid' or v_order.status = 'cancelled' then
    raise exception 'Only paid, non-cancelled orders can be refunded' using errcode = '23514';
  end if;

  select * into v_attempt from public.commerce_payment_attempts
  where id = p_payment_attempt_id and order_id = p_order_id and workspace_id = p_workspace_id
  for update;
  if not found or v_attempt.status <> 'succeeded' or v_attempt.verified_at is null
    or v_attempt.provider not in ('paystack','flutterwave') then
    raise exception 'A successfully verified Paystack or Flutterwave payment is required' using errcode = '23514';
  end if;
  if v_attempt.currency <> v_order.currency then
    raise exception 'Payment currency does not match the order' using errcode = '23514';
  end if;

  select coalesce(sum(amount_minor), 0) into v_reserved
  from public.commerce_refund_requests
  where payment_attempt_id = p_payment_attempt_id
    and status in ('requested','processing','succeeded','needs_attention','needs_reconciliation');

  if p_amount_minor > v_attempt.amount_minor - v_reserved then
    raise exception 'Refund amount exceeds the remaining refundable balance' using errcode = '23514';
  end if;

  v_refund_id := gen_random_uuid();
  v_refund_reference := 'cmr_' || replace(v_refund_id::text, '-', '');

  insert into public.commerce_refund_requests(
    id, workspace_id, order_id, payment_attempt_id, provider, original_provider_reference,
    provider_refund_reference, amount_minor, currency, reason, idempotency_key, created_by
  )
  values (
    v_refund_id, p_workspace_id, p_order_id, p_payment_attempt_id, v_attempt.provider,
    v_attempt.provider_reference, v_refund_reference, p_amount_minor, v_attempt.currency,
    btrim(p_reason), p_idempotency_key, v_user_id
  );

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, v_user_id, 'refund.requested', 'refund', v_refund_id,
    jsonb_build_object('order_id', p_order_id, 'payment_attempt_id', p_payment_attempt_id,
      'amount_minor', p_amount_minor, 'currency', v_attempt.currency, 'provider', v_attempt.provider));

  return v_refund_id;
end;
$$;

revoke all on function commerce_private.create_commerce_refund_request_internal(uuid,uuid,uuid,bigint,text,text) from public, anon;
grant execute on function commerce_private.create_commerce_refund_request_internal(uuid,uuid,uuid,bigint,text,text) to authenticated;

create or replace function public.create_commerce_refund_request(
  p_workspace_id uuid,
  p_order_id uuid,
  p_payment_attempt_id uuid,
  p_amount_minor bigint,
  p_reason text,
  p_idempotency_key text
)
returns uuid
language sql
set search_path = ''
as $$
  select commerce_private.create_commerce_refund_request_internal(
    p_workspace_id, p_order_id, p_payment_attempt_id, p_amount_minor, p_reason, p_idempotency_key
  );
$$;
revoke all on function public.create_commerce_refund_request(uuid,uuid,uuid,bigint,text,text) from public, anon;
grant execute on function public.create_commerce_refund_request(uuid,uuid,uuid,bigint,text,text) to authenticated;

create or replace function public.update_commerce_refund_submission(
  p_refund_id uuid,
  p_status text,
  p_provider_refund_id text default null,
  p_provider_refund_reference text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Only the server may record provider refund submission' using errcode = '42501';
  end if;
  if p_status not in ('processing','succeeded','failed','needs_attention','needs_reconciliation') then
    raise exception 'Invalid provider refund status' using errcode = '22023';
  end if;

  update public.commerce_refund_requests
  set status = p_status,
      provider_refund_id = coalesce(p_provider_refund_id, provider_refund_id),
      provider_refund_reference = coalesce(p_provider_refund_reference, provider_refund_reference),
      updated_at = now(),
      resolved_at = case when p_status in ('succeeded','failed') then coalesce(resolved_at, now()) else null end
  where id = p_refund_id
    and status in ('requested','processing','needs_reconciliation','needs_attention');
  if not found then return false; end if;

  if p_status = 'succeeded' then
    update public.commerce_orders o
    set payment_status = case
      when (
        select coalesce(sum(r.amount_minor),0)
        from public.commerce_refund_requests r
        where r.order_id = o.id and r.status = 'succeeded'
      ) >= o.total_minor then 'refunded'
      else 'paid'
    end,
    updated_at = now()
    where o.id = (select order_id from public.commerce_refund_requests where id = p_refund_id)
      and o.workspace_id = (select workspace_id from public.commerce_refund_requests where id = p_refund_id);
  end if;

  insert into public.commerce_audit_logs(workspace_id, action, entity_type, entity_id, metadata)
  select workspace_id, 'refund.' || p_status, 'refund', id,
    jsonb_build_object('provider', provider, 'amount_minor', amount_minor, 'currency', currency,
      'provider_refund_id', provider_refund_id)
  from public.commerce_refund_requests where id = p_refund_id;

  return true;
end;
$$;
revoke all on function public.update_commerce_refund_submission(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.update_commerce_refund_submission(uuid,text,text,text) to service_role;

create or replace function commerce_private.create_commerce_return_request_internal(
  p_workspace_id uuid,
  p_order_item_id uuid,
  p_quantity integer,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_item public.commerce_order_items%rowtype;
  v_order public.commerce_orders%rowtype;
  v_reserved integer;
  v_id uuid;
begin
  if v_user_id is null or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']) then
    raise exception 'Not permitted to request a return in this workspace' using errcode = '42501';
  end if;
  if p_quantity is null or p_quantity < 1 or p_reason is null
    or char_length(btrim(p_reason)) not between 3 and 500 then
    raise exception 'Invalid return request' using errcode = '22023';
  end if;

  select * into v_item from public.commerce_order_items
  where id = p_order_item_id and workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'Order line not found' using errcode = 'P0002'; end if;

  select * into v_order from public.commerce_orders
  where id = v_item.order_id and workspace_id = p_workspace_id
  for update;
  if v_order.status <> 'fulfilled' or v_order.payment_status not in ('paid','refunded') then
    raise exception 'Only fulfilled paid order lines can be returned' using errcode = '23514';
  end if;

  select coalesce(sum(quantity), 0) into v_reserved
  from public.commerce_return_requests
  where order_item_id = p_order_item_id
    and status in ('requested','approved','received');
  if p_quantity > v_item.quantity - v_reserved then
    raise exception 'Return quantity exceeds the unreturned item quantity' using errcode = '23514';
  end if;

  insert into public.commerce_return_requests(workspace_id, order_id, order_item_id, quantity, reason, created_by)
  values (p_workspace_id, v_item.order_id, p_order_item_id, p_quantity, btrim(p_reason), v_user_id)
  returning id into v_id;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, v_user_id, 'return.requested', 'return', v_id,
    jsonb_build_object('order_id', v_item.order_id, 'order_item_id', p_order_item_id, 'quantity', p_quantity));
  return v_id;
end;
$$;
revoke all on function commerce_private.create_commerce_return_request_internal(uuid,uuid,integer,text) from public, anon;
grant execute on function commerce_private.create_commerce_return_request_internal(uuid,uuid,integer,text) to authenticated;

create or replace function public.create_commerce_return_request(
  p_workspace_id uuid, p_order_item_id uuid, p_quantity integer, p_reason text
)
returns uuid
language sql
set search_path = ''
as $$
  select commerce_private.create_commerce_return_request_internal(p_workspace_id, p_order_item_id, p_quantity, p_reason);
$$;
revoke all on function public.create_commerce_return_request(uuid,uuid,integer,text) from public, anon;
grant execute on function public.create_commerce_return_request(uuid,uuid,integer,text) to authenticated;

create or replace function commerce_private.transition_commerce_return_request_internal(
  p_workspace_id uuid,
  p_return_id uuid,
  p_new_status text,
  p_restock boolean default false
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_return public.commerce_return_requests%rowtype;
  v_item public.commerce_order_items%rowtype;
begin
  if v_user_id is null or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']) then
    raise exception 'Not permitted to manage returns in this workspace' using errcode = '42501';
  end if;
  if p_new_status not in ('approved','rejected','received','cancelled') then
    raise exception 'Invalid return transition' using errcode = '22023';
  end if;

  select * into v_return from public.commerce_return_requests
  where id = p_return_id and workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'Return request not found' using errcode = 'P0002'; end if;

  if v_return.status = 'requested' and p_new_status not in ('approved','rejected','cancelled')
    or v_return.status = 'approved' and p_new_status not in ('received','cancelled')
    or v_return.status in ('rejected','received','cancelled') then
    raise exception 'Invalid return state transition' using errcode = '23514';
  end if;
  if p_restock and p_new_status <> 'received' then
    raise exception 'Inventory can only be restocked when the returned goods are received' using errcode = '22023';
  end if;

  if p_new_status = 'received' then
    select * into v_item from public.commerce_order_items
    where id = v_return.order_item_id and workspace_id = p_workspace_id
    for update;
    if p_restock then
      perform commerce_private.adjust_commerce_inventory_internal(
        p_workspace_id, v_item.variant_id, v_item.location_id, v_return.quantity,
        'Restock received customer return ' || v_return.id::text
      );
    end if;
  end if;

  update public.commerce_return_requests
  set status = p_new_status,
      restock_requested = p_restock,
      restocked_at = case when p_restock then now() else null end,
      resolved_by = v_user_id,
      resolved_at = case when p_new_status in ('rejected','received','cancelled') then now() else null end,
      updated_at = now()
  where id = p_return_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, v_user_id, 'return.' || p_new_status, 'return', p_return_id,
    jsonb_build_object('quantity', v_return.quantity, 'restock', p_restock));
  return true;
end;
$$;
revoke all on function commerce_private.transition_commerce_return_request_internal(uuid,uuid,text,boolean) from public, anon;
grant execute on function commerce_private.transition_commerce_return_request_internal(uuid,uuid,text,boolean) to authenticated;

create or replace function public.transition_commerce_return_request(
  p_workspace_id uuid, p_return_id uuid, p_new_status text, p_restock boolean default false
)
returns boolean
language sql
set search_path = ''
as $$
  select commerce_private.transition_commerce_return_request_internal(p_workspace_id, p_return_id, p_new_status, p_restock);
$$;
revoke all on function public.transition_commerce_return_request(uuid,uuid,text,boolean) from public, anon;
grant execute on function public.transition_commerce_return_request(uuid,uuid,text,boolean) to authenticated;
