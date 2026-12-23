-- Complete the first warehouse and stock-control operating layer.
-- All writes are workspace-scoped, role-checked and performed in atomic RPCs.

create table public.commerce_inventory_transfers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  reference text not null,
  source_location_id uuid not null,
  destination_location_id uuid not null,
  status text not null default 'draft' check (status in ('draft','in_transit','received','cancelled')),
  notes text,
  created_by uuid not null references auth.users(id) on delete restrict,
  dispatched_by uuid references auth.users(id) on delete restrict,
  received_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  dispatched_at timestamptz,
  received_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (id, workspace_id),
  unique (workspace_id, reference),
  foreign key (source_location_id, workspace_id)
    references public.commerce_inventory_locations(id, workspace_id) on delete restrict,
  foreign key (destination_location_id, workspace_id)
    references public.commerce_inventory_locations(id, workspace_id) on delete restrict,
  check (source_location_id <> destination_location_id),
  check ((status = 'draft' and dispatched_at is null and received_at is null)
    or (status = 'in_transit' and dispatched_at is not null and received_at is null)
    or (status = 'received' and dispatched_at is not null and received_at is not null)
    or (status = 'cancelled' and dispatched_at is null and received_at is null))
);

create table public.commerce_inventory_transfer_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  transfer_id uuid not null,
  variant_id uuid not null,
  quantity integer not null check (quantity between 1 and 1000000000),
  created_at timestamptz not null default now(),
  foreign key (transfer_id, workspace_id)
    references public.commerce_inventory_transfers(id, workspace_id) on delete cascade,
  foreign key (variant_id, workspace_id)
    references public.commerce_product_variants(id, workspace_id) on delete restrict,
  unique (transfer_id, variant_id)
);

create index commerce_inventory_transfers_workspace_created_idx
  on public.commerce_inventory_transfers(workspace_id, created_at desc);
create index commerce_inventory_transfer_items_transfer_idx
  on public.commerce_inventory_transfer_items(workspace_id, transfer_id);

create table public.commerce_inventory_counts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  reference text not null,
  location_id uuid not null,
  status text not null default 'posted' check (status in ('posted','voided')),
  notes text,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  voided_by uuid references auth.users(id) on delete restrict,
  voided_at timestamptz,
  unique (id, workspace_id),
  unique (workspace_id, reference),
  foreign key (location_id, workspace_id)
    references public.commerce_inventory_locations(id, workspace_id) on delete restrict,
  check ((status = 'posted' and voided_at is null) or (status = 'voided' and voided_at is not null))
);

create table public.commerce_inventory_count_lines (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  count_id uuid not null,
  variant_id uuid not null,
  snapshot_on_hand integer not null check (snapshot_on_hand >= 0),
  snapshot_reserved integer not null check (snapshot_reserved >= 0),
  counted_on_hand integer not null check (counted_on_hand >= 0),
  variance integer not null,
  created_at timestamptz not null default now(),
  foreign key (count_id, workspace_id)
    references public.commerce_inventory_counts(id, workspace_id) on delete cascade,
  foreign key (variant_id, workspace_id)
    references public.commerce_product_variants(id, workspace_id) on delete restrict,
  unique (count_id, variant_id),
  check (snapshot_reserved <= snapshot_on_hand),
  check (counted_on_hand - snapshot_on_hand = variance),
  check (counted_on_hand >= snapshot_reserved)
);

create index commerce_inventory_counts_workspace_created_idx
  on public.commerce_inventory_counts(workspace_id, created_at desc);

create table public.commerce_inventory_reorder_rules (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  variant_id uuid not null,
  location_id uuid not null,
  reorder_point integer not null check (reorder_point >= 0),
  target_quantity integer not null check (target_quantity > reorder_point),
  lead_time_days integer not null default 3 check (lead_time_days between 0 and 365),
  preferred_supplier_name text check (preferred_supplier_name is null or char_length(btrim(preferred_supplier_name)) <= 160),
  is_active boolean not null default true,
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (variant_id, workspace_id)
    references public.commerce_product_variants(id, workspace_id) on delete cascade,
  foreign key (location_id, workspace_id)
    references public.commerce_inventory_locations(id, workspace_id) on delete cascade,
  unique (workspace_id, variant_id, location_id)
);

create index commerce_inventory_reorder_rules_active_idx
  on public.commerce_inventory_reorder_rules(workspace_id, location_id)
  where is_active;

alter table public.commerce_inventory_transfers enable row level security;
alter table public.commerce_inventory_transfer_items enable row level security;
alter table public.commerce_inventory_counts enable row level security;
alter table public.commerce_inventory_count_lines enable row level security;
alter table public.commerce_inventory_reorder_rules enable row level security;

revoke all on public.commerce_inventory_transfers from public, anon, authenticated;
revoke all on public.commerce_inventory_transfer_items from public, anon, authenticated;
revoke all on public.commerce_inventory_counts from public, anon, authenticated;
revoke all on public.commerce_inventory_count_lines from public, anon, authenticated;
revoke all on public.commerce_inventory_reorder_rules from public, anon, authenticated;

grant select on public.commerce_inventory_transfers to authenticated;
grant select on public.commerce_inventory_transfer_items to authenticated;
grant select on public.commerce_inventory_counts to authenticated;
grant select on public.commerce_inventory_count_lines to authenticated;
grant select on public.commerce_inventory_reorder_rules to authenticated;

create policy "workspace members read inventory transfers"
  on public.commerce_inventory_transfers for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
create policy "workspace members read inventory transfer lines"
  on public.commerce_inventory_transfer_items for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
create policy "workspace members read inventory counts"
  on public.commerce_inventory_counts for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
create policy "workspace members read inventory count lines"
  on public.commerce_inventory_count_lines for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));
create policy "workspace members read inventory reorder rules"
  on public.commerce_inventory_reorder_rules for select to authenticated
  using ((select commerce_private.is_workspace_member(workspace_id)));

alter table public.commerce_orders
  add column if not exists reservation_expires_at timestamptz,
  add column if not exists reservation_released_at timestamptz,
  add column if not exists reservation_recovery_status text not null default 'active';

alter table public.commerce_orders
  alter column reservation_expires_at set default (now() + interval '30 minutes');

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'commerce_orders_reservation_recovery_status_check'
      and conrelid = 'public.commerce_orders'::regclass
  ) then
    alter table public.commerce_orders
      add constraint commerce_orders_reservation_recovery_status_check
      check (reservation_recovery_status in ('active','released','requires_review'));
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'commerce_orders_reservation_release_timestamp_check'
      and conrelid = 'public.commerce_orders'::regclass
  ) then
    alter table public.commerce_orders
      add constraint commerce_orders_reservation_release_timestamp_check
      check ((reservation_recovery_status = 'released') = (reservation_released_at is not null));
  end if;
end;
$$;

update public.commerce_orders
set reservation_expires_at = created_at + interval '30 minutes'
where reservation_expires_at is null
  and status = 'pending'
  and payment_status = 'failed';

create index if not exists commerce_orders_expired_inventory_reservations_idx
  on public.commerce_orders(reservation_expires_at, created_at)
  where status = 'pending'
    and payment_status = 'failed'
    and reservation_recovery_status = 'active';

create or replace function commerce_private.create_commerce_inventory_transfer_internal(
  p_workspace_id uuid,
  p_source_location_id uuid,
  p_destination_location_id uuid,
  p_items jsonb,
  p_notes text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_transfer_id uuid;
  v_reference text;
  v_line_count integer;
  v_distinct_count integer;
  v_item record;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to manage inventory transfers' using errcode = '42501';
  end if;
  if p_source_location_id is null or p_destination_location_id is null
    or p_source_location_id = p_destination_location_id
    or (p_notes is not null and char_length(p_notes) > 500)
    or p_items is null or jsonb_typeof(p_items) <> 'array'
    or jsonb_array_length(p_items) not between 1 and 100 then
    raise exception 'Invalid inventory transfer request' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.commerce_inventory_locations l
    where l.id = p_source_location_id and l.workspace_id = p_workspace_id
  ) or not exists (
    select 1 from public.commerce_inventory_locations l
    where l.id = p_destination_location_id and l.workspace_id = p_workspace_id
  ) then
    raise exception 'Both transfer locations must belong to this workspace' using errcode = '23503';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) x(value)
    where jsonb_typeof(x.value) <> 'object'
      or coalesce(x.value->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(x.value->>'quantity','') !~ '^[0-9]{1,10}$'
      or (x.value->>'quantity')::numeric not between 1 and 1000000000
  ) then
    raise exception 'Every transfer line needs a valid variant and positive quantity' using errcode = '22023';
  end if;
  select count(*), count(distinct x.value->>'variant_id')
  into v_line_count, v_distinct_count
  from jsonb_array_elements(p_items) x(value);
  if v_line_count <> v_distinct_count then
    raise exception 'Combine duplicate variants into a single transfer line' using errcode = '22023';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(p_items) as requested(variant_id uuid, quantity bigint)
    left join public.commerce_product_variants pv
      on pv.id = requested.variant_id and pv.workspace_id = p_workspace_id
    where pv.id is null
  ) then
    raise exception 'A transfer variant does not belong to this workspace' using errcode = '23503';
  end if;

  v_reference := 'TRF-' || to_char(now(),'YYYYMMDD') || '-' ||
    upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  insert into public.commerce_inventory_transfers(
    workspace_id, reference, source_location_id, destination_location_id, notes, created_by
  ) values (
    p_workspace_id, v_reference, p_source_location_id, p_destination_location_id,
    nullif(btrim(coalesce(p_notes,'')),''), v_actor
  ) returning id into v_transfer_id;

  insert into public.commerce_inventory_transfer_items(workspace_id,transfer_id,variant_id,quantity)
  select p_workspace_id,v_transfer_id,requested.variant_id,requested.quantity::integer
  from jsonb_to_recordset(p_items) as requested(variant_id uuid, quantity bigint);

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'inventory.transfer_created','inventory_transfer',v_transfer_id,
    jsonb_build_object('reference',v_reference,'source_location_id',p_source_location_id,
      'destination_location_id',p_destination_location_id,'line_count',v_line_count));
  return v_transfer_id;
end;
$function$;

revoke all on function commerce_private.create_commerce_inventory_transfer_internal(uuid,uuid,uuid,jsonb,text)
  from public,anon,authenticated;
grant execute on function commerce_private.create_commerce_inventory_transfer_internal(uuid,uuid,uuid,jsonb,text)
  to authenticated;

create or replace function public.create_commerce_inventory_transfer(
  p_workspace_id uuid,
  p_source_location_id uuid,
  p_destination_location_id uuid,
  p_items jsonb,
  p_notes text default null
)
returns uuid
language sql
set search_path = ''
as $function$
  select commerce_private.create_commerce_inventory_transfer_internal(
    p_workspace_id,p_source_location_id,p_destination_location_id,p_items,p_notes
  );
$function$;
revoke all on function public.create_commerce_inventory_transfer(uuid,uuid,uuid,jsonb,text) from public,anon;
grant execute on function public.create_commerce_inventory_transfer(uuid,uuid,uuid,jsonb,text) to authenticated;

create or replace function commerce_private.dispatch_commerce_inventory_transfer_internal(
  p_workspace_id uuid,
  p_transfer_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_transfer public.commerce_inventory_transfers%rowtype;
  v_item record;
  v_on_hand integer;
  v_reserved integer;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id,array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to dispatch inventory transfers' using errcode = '42501';
  end if;
  select * into v_transfer
  from public.commerce_inventory_transfers
  where id=p_transfer_id and workspace_id=p_workspace_id
  for update;
  if not found then raise exception 'Transfer not found in this workspace' using errcode = '23503'; end if;
  if v_transfer.status <> 'draft' then
    raise exception 'Only draft transfers can be dispatched' using errcode = '23514';
  end if;

  for v_item in
    select ti.variant_id,ti.quantity
    from public.commerce_inventory_transfer_items ti
    where ti.transfer_id=p_transfer_id and ti.workspace_id=p_workspace_id
    order by ti.variant_id
  loop
    select il.quantity_on_hand,il.quantity_reserved
    into v_on_hand,v_reserved
    from public.commerce_inventory_levels il
    where il.workspace_id=p_workspace_id
      and il.variant_id=v_item.variant_id
      and il.location_id=v_transfer.source_location_id
    for update;
    if not found or v_on_hand-v_reserved < v_item.quantity then
      raise exception 'Insufficient available stock to dispatch transfer' using errcode = '23514';
    end if;
  end loop;

  for v_item in
    select ti.variant_id,ti.quantity
    from public.commerce_inventory_transfer_items ti
    where ti.transfer_id=p_transfer_id and ti.workspace_id=p_workspace_id
    order by ti.variant_id
  loop
    update public.commerce_inventory_levels
    set quantity_on_hand=quantity_on_hand-v_item.quantity,updated_at=now()
    where workspace_id=p_workspace_id
      and variant_id=v_item.variant_id
      and location_id=v_transfer.source_location_id;
    insert into public.commerce_inventory_adjustments(
      workspace_id,variant_id,location_id,delta,reason,actor_user_id
    ) values (
      p_workspace_id,v_item.variant_id,v_transfer.source_location_id,-v_item.quantity,
      'Warehouse transfer '||v_transfer.reference||' dispatched',v_actor
    );
  end loop;

  update public.commerce_inventory_transfers
  set status='in_transit',dispatched_by=v_actor,dispatched_at=now(),updated_at=now()
  where id=p_transfer_id and workspace_id=p_workspace_id;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'inventory.transfer_dispatched','inventory_transfer',p_transfer_id,
    jsonb_build_object('reference',v_transfer.reference));
  return true;
end;
$function$;
revoke all on function commerce_private.dispatch_commerce_inventory_transfer_internal(uuid,uuid)
  from public,anon,authenticated;
grant execute on function commerce_private.dispatch_commerce_inventory_transfer_internal(uuid,uuid)
  to authenticated;

create or replace function public.dispatch_commerce_inventory_transfer(p_workspace_id uuid,p_transfer_id uuid)
returns boolean language sql set search_path = ''
as $function$
  select commerce_private.dispatch_commerce_inventory_transfer_internal(p_workspace_id,p_transfer_id);
$function$;
revoke all on function public.dispatch_commerce_inventory_transfer(uuid,uuid) from public,anon;
grant execute on function public.dispatch_commerce_inventory_transfer(uuid,uuid) to authenticated;

create or replace function commerce_private.receive_commerce_inventory_transfer_internal(
  p_workspace_id uuid,
  p_transfer_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_transfer public.commerce_inventory_transfers%rowtype;
  v_item record;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id,array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to receive inventory transfers' using errcode = '42501';
  end if;
  select * into v_transfer
  from public.commerce_inventory_transfers
  where id=p_transfer_id and workspace_id=p_workspace_id
  for update;
  if not found then raise exception 'Transfer not found in this workspace' using errcode = '23503'; end if;
  if v_transfer.status <> 'in_transit' then
    raise exception 'Only in-transit transfers can be received' using errcode = '23514';
  end if;

  for v_item in
    select ti.variant_id,ti.quantity
    from public.commerce_inventory_transfer_items ti
    where ti.transfer_id=p_transfer_id and ti.workspace_id=p_workspace_id
    order by ti.variant_id
  loop
    insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id)
    values (p_workspace_id,v_item.variant_id,v_transfer.destination_location_id)
    on conflict (variant_id,location_id) do nothing;

    update public.commerce_inventory_levels
    set quantity_on_hand=quantity_on_hand+v_item.quantity,updated_at=now()
    where workspace_id=p_workspace_id
      and variant_id=v_item.variant_id
      and location_id=v_transfer.destination_location_id;
    if not found then
      raise exception 'Destination inventory row could not be created' using errcode = '23503';
    end if;
    insert into public.commerce_inventory_adjustments(
      workspace_id,variant_id,location_id,delta,reason,actor_user_id
    ) values (
      p_workspace_id,v_item.variant_id,v_transfer.destination_location_id,v_item.quantity,
      'Warehouse transfer '||v_transfer.reference||' received',v_actor
    );
  end loop;

  update public.commerce_inventory_transfers
  set status='received',received_by=v_actor,received_at=now(),updated_at=now()
  where id=p_transfer_id and workspace_id=p_workspace_id;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'inventory.transfer_received','inventory_transfer',p_transfer_id,
    jsonb_build_object('reference',v_transfer.reference));
  return true;
end;
$function$;
revoke all on function commerce_private.receive_commerce_inventory_transfer_internal(uuid,uuid)
  from public,anon,authenticated;
grant execute on function commerce_private.receive_commerce_inventory_transfer_internal(uuid,uuid)
  to authenticated;

create or replace function public.receive_commerce_inventory_transfer(p_workspace_id uuid,p_transfer_id uuid)
returns boolean language sql set search_path = ''
as $function$
  select commerce_private.receive_commerce_inventory_transfer_internal(p_workspace_id,p_transfer_id);
$function$;
revoke all on function public.receive_commerce_inventory_transfer(uuid,uuid) from public,anon;
grant execute on function public.receive_commerce_inventory_transfer(uuid,uuid) to authenticated;

create or replace function commerce_private.cancel_commerce_inventory_transfer_internal(
  p_workspace_id uuid,
  p_transfer_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id,array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to cancel inventory transfers' using errcode = '42501';
  end if;
  update public.commerce_inventory_transfers
  set status='cancelled',updated_at=now()
  where id=p_transfer_id and workspace_id=p_workspace_id and status='draft';
  if not found then
    raise exception 'Only a draft transfer can be cancelled' using errcode = '23514';
  end if;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'inventory.transfer_cancelled','inventory_transfer',p_transfer_id,'{}'::jsonb);
  return true;
end;
$function$;
revoke all on function commerce_private.cancel_commerce_inventory_transfer_internal(uuid,uuid)
  from public,anon,authenticated;
grant execute on function commerce_private.cancel_commerce_inventory_transfer_internal(uuid,uuid)
  to authenticated;

create or replace function public.cancel_commerce_inventory_transfer(p_workspace_id uuid,p_transfer_id uuid)
returns boolean language sql set search_path = ''
as $function$
  select commerce_private.cancel_commerce_inventory_transfer_internal(p_workspace_id,p_transfer_id);
$function$;
revoke all on function public.cancel_commerce_inventory_transfer(uuid,uuid) from public,anon;
grant execute on function public.cancel_commerce_inventory_transfer(uuid,uuid) to authenticated;

create or replace function commerce_private.record_commerce_inventory_count_internal(
  p_workspace_id uuid,
  p_location_id uuid,
  p_variant_id uuid,
  p_counted_on_hand integer,
  p_notes text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_on_hand integer;
  v_reserved integer;
  v_variance integer;
  v_count_id uuid;
  v_reference text;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id,array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to reconcile inventory counts' using errcode = '42501';
  end if;
  if p_counted_on_hand is null or p_counted_on_hand < 0
    or p_location_id is null or p_variant_id is null
    or (p_notes is not null and char_length(p_notes)>500) then
    raise exception 'Invalid inventory count' using errcode = '22023';
  end if;

  select il.quantity_on_hand,il.quantity_reserved
  into v_on_hand,v_reserved
  from public.commerce_inventory_levels il
  where il.workspace_id=p_workspace_id
    and il.variant_id=p_variant_id
    and il.location_id=p_location_id
  for update;
  if not found then
    raise exception 'Inventory row not found in this workspace' using errcode = '23503';
  end if;
  if p_counted_on_hand < v_reserved then
    raise exception 'Physical count cannot be lower than stock reserved for open orders' using errcode = '23514';
  end if;

  v_variance := p_counted_on_hand-v_on_hand;
  v_reference := 'CNT-' || to_char(now(),'YYYYMMDD') || '-' ||
    upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  insert into public.commerce_inventory_counts(
    workspace_id,reference,location_id,notes,created_by
  ) values (
    p_workspace_id,v_reference,p_location_id,nullif(btrim(coalesce(p_notes,'')),''),v_actor
  ) returning id into v_count_id;

  insert into public.commerce_inventory_count_lines(
    workspace_id,count_id,variant_id,snapshot_on_hand,snapshot_reserved,counted_on_hand,variance
  ) values (
    p_workspace_id,v_count_id,p_variant_id,v_on_hand,v_reserved,p_counted_on_hand,v_variance
  );

  if v_variance <> 0 then
    update public.commerce_inventory_levels
    set quantity_on_hand=p_counted_on_hand,updated_at=now()
    where workspace_id=p_workspace_id and variant_id=p_variant_id and location_id=p_location_id;

    insert into public.commerce_inventory_adjustments(
      workspace_id,variant_id,location_id,delta,reason,actor_user_id
    ) values (
      p_workspace_id,p_variant_id,p_location_id,v_variance,
      'Cycle count '||v_reference||' reconciliation',v_actor
    );
  end if;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'inventory.count_reconciled','inventory_count',v_count_id,
    jsonb_build_object('reference',v_reference,'variant_id',p_variant_id,'location_id',p_location_id,
      'snapshot_on_hand',v_on_hand,'snapshot_reserved',v_reserved,
      'counted_on_hand',p_counted_on_hand,'variance',v_variance));
  return v_count_id;
end;
$function$;
revoke all on function commerce_private.record_commerce_inventory_count_internal(uuid,uuid,uuid,integer,text)
  from public,anon,authenticated;
grant execute on function commerce_private.record_commerce_inventory_count_internal(uuid,uuid,uuid,integer,text)
  to authenticated;

create or replace function public.record_commerce_inventory_count(
  p_workspace_id uuid,p_location_id uuid,p_variant_id uuid,p_counted_on_hand integer,p_notes text default null
)
returns uuid language sql set search_path = ''
as $function$
  select commerce_private.record_commerce_inventory_count_internal(
    p_workspace_id,p_location_id,p_variant_id,p_counted_on_hand,p_notes
  );
$function$;
revoke all on function public.record_commerce_inventory_count(uuid,uuid,uuid,integer,text) from public,anon;
grant execute on function public.record_commerce_inventory_count(uuid,uuid,uuid,integer,text) to authenticated;

create or replace function commerce_private.upsert_commerce_inventory_reorder_rule_internal(
  p_workspace_id uuid,
  p_location_id uuid,
  p_variant_id uuid,
  p_reorder_point integer,
  p_target_quantity integer,
  p_lead_time_days integer,
  p_preferred_supplier_name text,
  p_is_active boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_rule_id uuid;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id,array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to manage replenishment rules' using errcode = '42501';
  end if;
  if p_reorder_point is null or p_reorder_point < 0
    or p_target_quantity is null or p_target_quantity <= p_reorder_point
    or p_lead_time_days is null or p_lead_time_days not between 0 and 365
    or p_is_active is null
    or (p_preferred_supplier_name is not null and char_length(btrim(p_preferred_supplier_name))>160) then
    raise exception 'Invalid replenishment rule' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.commerce_inventory_locations l
    where l.id=p_location_id and l.workspace_id=p_workspace_id
  ) or not exists (
    select 1 from public.commerce_product_variants pv
    where pv.id=p_variant_id and pv.workspace_id=p_workspace_id
  ) or not exists (
    select 1 from public.commerce_inventory_levels il
    where il.workspace_id=p_workspace_id and il.location_id=p_location_id and il.variant_id=p_variant_id
  ) then
    raise exception 'Replenishment product and location must have a stock row in this workspace' using errcode = '23503';
  end if;

  insert into public.commerce_inventory_reorder_rules(
    workspace_id,location_id,variant_id,reorder_point,target_quantity,lead_time_days,
    preferred_supplier_name,is_active,created_by
  ) values (
    p_workspace_id,p_location_id,p_variant_id,p_reorder_point,p_target_quantity,p_lead_time_days,
    nullif(btrim(coalesce(p_preferred_supplier_name,'')),''),p_is_active,v_actor
  )
  on conflict (workspace_id,variant_id,location_id) do update
  set reorder_point=excluded.reorder_point,
      target_quantity=excluded.target_quantity,
      lead_time_days=excluded.lead_time_days,
      preferred_supplier_name=excluded.preferred_supplier_name,
      is_active=excluded.is_active,
      updated_at=now()
  returning id into v_rule_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'inventory.reorder_rule_saved','inventory_reorder_rule',v_rule_id,
    jsonb_build_object('location_id',p_location_id,'variant_id',p_variant_id,
      'reorder_point',p_reorder_point,'target_quantity',p_target_quantity,
      'lead_time_days',p_lead_time_days,'is_active',p_is_active));
  return v_rule_id;
end;
$function$;
revoke all on function commerce_private.upsert_commerce_inventory_reorder_rule_internal(uuid,uuid,uuid,integer,integer,integer,text,boolean)
  from public,anon,authenticated;
grant execute on function commerce_private.upsert_commerce_inventory_reorder_rule_internal(uuid,uuid,uuid,integer,integer,integer,text,boolean)
  to authenticated;

create or replace function public.upsert_commerce_inventory_reorder_rule(
  p_workspace_id uuid,p_location_id uuid,p_variant_id uuid,p_reorder_point integer,
  p_target_quantity integer,p_lead_time_days integer default 3,
  p_preferred_supplier_name text default null,p_is_active boolean default true
)
returns uuid language sql set search_path = ''
as $function$
  select commerce_private.upsert_commerce_inventory_reorder_rule_internal(
    p_workspace_id,p_location_id,p_variant_id,p_reorder_point,p_target_quantity,
    p_lead_time_days,p_preferred_supplier_name,p_is_active
  );
$function$;
revoke all on function public.upsert_commerce_inventory_reorder_rule(uuid,uuid,uuid,integer,integer,integer,text,boolean)
  from public,anon;
grant execute on function public.upsert_commerce_inventory_reorder_rule(uuid,uuid,uuid,integer,integer,integer,text,boolean)
  to authenticated;

create or replace function public.get_commerce_inventory_replenishment(p_workspace_id uuid)
returns table(
  rule_id uuid,
  variant_id uuid,
  product_title text,
  variant_title text,
  sku text,
  location_id uuid,
  location_name text,
  quantity_on_hand integer,
  quantity_reserved integer,
  available_quantity integer,
  reorder_point integer,
  target_quantity integer,
  recommended_quantity integer,
  lead_time_days integer,
  preferred_supplier_name text
)
language sql
stable
security definer
set search_path = ''
as $function$
  select r.id,pv.id,p.title,pv.title,pv.sku,l.id,l.name,
    il.quantity_on_hand,il.quantity_reserved,
    (il.quantity_on_hand-il.quantity_reserved),
    r.reorder_point,r.target_quantity,
    greatest(0,r.target_quantity-(il.quantity_on_hand-il.quantity_reserved)),
    r.lead_time_days,r.preferred_supplier_name
  from public.commerce_inventory_reorder_rules r
  join public.commerce_product_variants pv
    on pv.id=r.variant_id and pv.workspace_id=r.workspace_id
  join public.commerce_products p
    on p.id=pv.product_id and p.workspace_id=pv.workspace_id
  join public.commerce_inventory_locations l
    on l.id=r.location_id and l.workspace_id=r.workspace_id
  join public.commerce_inventory_levels il
    on il.workspace_id=r.workspace_id and il.variant_id=r.variant_id and il.location_id=r.location_id
  where r.workspace_id=p_workspace_id
    and r.is_active
    and il.quantity_on_hand-il.quantity_reserved <= r.reorder_point
    and commerce_private.is_workspace_member(p_workspace_id)
  order by (il.quantity_on_hand-il.quantity_reserved) asc,p.title,pv.title;
$function$;
revoke all on function public.get_commerce_inventory_replenishment(uuid) from public,anon;
grant execute on function public.get_commerce_inventory_replenishment(uuid) to authenticated;

create or replace function commerce_private.release_expired_commerce_inventory_reservations_internal(
  p_batch_size integer
)
returns table(released_count integer,review_count integer)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_batch_size integer := greatest(1,least(coalesce(p_batch_size,50),200));
  v_order record;
  v_item record;
  v_reserved integer;
  v_needs_review boolean;
  v_released integer := 0;
  v_reviewed integer := 0;
begin
  for v_order in
    select o.id,o.workspace_id,o.order_number
    from public.commerce_orders o
    where o.status='pending'
      and o.payment_status='failed'
      and o.reservation_recovery_status='active'
      and o.reservation_expires_at is not null
      and o.reservation_expires_at <= now()
      and not exists (
        select 1 from public.commerce_payment_attempts pa
        where pa.workspace_id=o.workspace_id and pa.order_id=o.id
          and pa.status in ('pending','succeeded')
      )
    order by o.reservation_expires_at,o.created_at
    limit v_batch_size
    for update of o skip locked
  loop
    v_needs_review := false;
    for v_item in
      select oi.variant_id,oi.location_id,oi.quantity
      from public.commerce_order_items oi
      where oi.workspace_id=v_order.workspace_id and oi.order_id=v_order.id
      order by oi.variant_id,oi.location_id
    loop
      select il.quantity_reserved into v_reserved
      from public.commerce_inventory_levels il
      where il.workspace_id=v_order.workspace_id
        and il.variant_id=v_item.variant_id
        and il.location_id=v_item.location_id
      for update;
      if not found or v_reserved < v_item.quantity then
        v_needs_review := true;
      end if;
    end loop;

    if v_needs_review then
      update public.commerce_orders
      set reservation_recovery_status='requires_review',updated_at=now()
      where id=v_order.id and workspace_id=v_order.workspace_id;
      insert into public.commerce_audit_logs(workspace_id,action,entity_type,entity_id,metadata)
      values (v_order.workspace_id,'inventory.reservation_requires_review','order',v_order.id,
        jsonb_build_object('order_number',v_order.order_number,'reason','reserved_quantity_mismatch'));
      v_reviewed := v_reviewed+1;
      continue;
    end if;

    for v_item in
      select oi.variant_id,oi.location_id,oi.quantity
      from public.commerce_order_items oi
      where oi.workspace_id=v_order.workspace_id and oi.order_id=v_order.id
      order by oi.variant_id,oi.location_id
    loop
      update public.commerce_inventory_levels
      set quantity_reserved=quantity_reserved-v_item.quantity,updated_at=now()
      where workspace_id=v_order.workspace_id
        and variant_id=v_item.variant_id
        and location_id=v_item.location_id;
    end loop;

    update public.commerce_orders
    set status='cancelled',
        reservation_recovery_status='released',
        reservation_released_at=now(),
        updated_at=now()
    where id=v_order.id and workspace_id=v_order.workspace_id;

    insert into public.commerce_audit_logs(workspace_id,action,entity_type,entity_id,metadata)
    values (v_order.workspace_id,'inventory.reservation_released','order',v_order.id,
      jsonb_build_object('order_number',v_order.order_number,'reason','expired_failed_payment'));
    v_released := v_released+1;
  end loop;

  return query select v_released,v_reviewed;
end;
$function$;
revoke all on function commerce_private.release_expired_commerce_inventory_reservations_internal(integer)
  from public,anon,authenticated;
grant execute on function commerce_private.release_expired_commerce_inventory_reservations_internal(integer)
  to service_role;

create or replace function public.release_expired_commerce_inventory_reservations(p_batch_size integer default 50)
returns table(released_count integer,review_count integer)
language sql
security definer
set search_path = ''
as $function$
  select * from commerce_private.release_expired_commerce_inventory_reservations_internal(p_batch_size);
$function$;
revoke all on function public.release_expired_commerce_inventory_reservations(integer) from public,anon,authenticated;
grant execute on function public.release_expired_commerce_inventory_reservations(integer) to service_role;

create or replace function commerce_private.create_commerce_payment_retry_internal(
  p_workspace_id uuid,
  p_order_id uuid,
  p_provider text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_actor uuid := (select auth.uid());
  v_attempt_id uuid;
  v_amount_minor bigint;
  v_currency char(3);
  v_order_status text;
  v_payment_status text;
  v_reservation_expires_at timestamptz;
  v_recovery_status text;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id,array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to retry a payment for this workspace' using errcode = '42501';
  end if;
  if p_provider is null or p_provider not in ('paystack','flutterwave') then
    raise exception 'Only supported online providers can be retried' using errcode = '22023';
  end if;

  select o.total_minor,o.currency,o.status,o.payment_status,
    o.reservation_expires_at,o.reservation_recovery_status
  into v_amount_minor,v_currency,v_order_status,v_payment_status,
    v_reservation_expires_at,v_recovery_status
  from public.commerce_orders o
  where o.id=p_order_id and o.workspace_id=p_workspace_id
  for update;
  if not found then raise exception 'Order not found' using errcode = '23503'; end if;
  -- Check for an existing attempt before order payment state. The first retry
  -- changes payment_status back to pending; a duplicate must return the stable
  -- "already pending" outcome rather than fail the reservation eligibility guard.
  if exists (
    select 1 from public.commerce_payment_attempts pa
    where pa.workspace_id=p_workspace_id and pa.order_id=p_order_id and pa.status='pending'
  ) then
    raise exception 'A payment attempt is already pending for this order' using errcode = '55000';
  end if;

  if v_order_status <> 'pending' or v_payment_status <> 'failed'
    or v_recovery_status <> 'active'
    or v_reservation_expires_at is null or v_reservation_expires_at <= now() then
    raise exception 'This order reservation has expired or is no longer retryable' using errcode = '23514';
  end if;

  if exists (
    select 1 from public.commerce_order_items oi
    left join public.commerce_inventory_levels il
      on il.workspace_id=oi.workspace_id and il.variant_id=oi.variant_id and il.location_id=oi.location_id
    where oi.workspace_id=p_workspace_id and oi.order_id=p_order_id
      and (il.id is null or il.quantity_reserved < oi.quantity)
  ) then
    raise exception 'Reserved inventory is no longer available for this retry' using errcode = '23514';
  end if;

  insert into public.commerce_payment_attempts(workspace_id,order_id,provider,amount_minor,currency,status)
  values (p_workspace_id,p_order_id,p_provider,v_amount_minor,v_currency,'pending')
  returning id into v_attempt_id;

  update public.commerce_orders
  set payment_status='pending',updated_at=now()
  where id=p_order_id and workspace_id=p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'payment.retry_created','payment_attempt',v_attempt_id,
    jsonb_build_object('provider',p_provider,'order_id',p_order_id,'reservation_expires_at',v_reservation_expires_at));
  return v_attempt_id;
end;
$function$;

create or replace function commerce_private.create_guest_commerce_payment_retry(
  p_public_token text,
  p_provider text,
  p_rate_limit_key text,
  p_payment_reference text,
  p_provider_environment text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order_id uuid;
  v_workspace_id uuid;
  v_order_status text;
  v_payment_status text;
  v_order_number text;
  v_total_minor bigint;
  v_currency char(3);
  v_customer_email text;
  v_customer_name text;
  v_customer_phone text;
  v_existing_attempt_id uuid;
  v_existing_environment text;
  v_attempt_id uuid;
  v_rate_window timestamptz;
  v_rate_attempts integer;
  v_reservation_expires_at timestamptz;
  v_recovery_status text;
begin
  if p_public_token is null or p_public_token !~ '^[0-9a-f]{32}$'
    or p_provider is null or p_provider not in ('paystack','flutterwave')
    or p_rate_limit_key is null or p_rate_limit_key !~ '^[0-9a-f]{64}$'
    or p_payment_reference is null or p_payment_reference !~ '^commerce[-_][0-9a-f]{32}$'
    or p_provider_environment is null or p_provider_environment not in ('sandbox','production') then
    raise exception 'Invalid payment retry request' using errcode = '22023';
  end if;

  select o.id,o.workspace_id,o.status,o.payment_status,o.order_number,
    o.total_minor,o.currency,c.email,c.full_name,c.phone,
    o.reservation_expires_at,o.reservation_recovery_status
  into v_order_id,v_workspace_id,v_order_status,v_payment_status,v_order_number,
    v_total_minor,v_currency,v_customer_email,v_customer_name,v_customer_phone,
    v_reservation_expires_at,v_recovery_status
  from public.commerce_orders o
  join public.commerce_customers c on c.id=o.customer_id and c.workspace_id=o.workspace_id
  where o.public_token=p_public_token
  for update of o;

  if not found then return jsonb_build_object('error','not_found'); end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_order_id::text || ':guest-payment-retry',0)
  );

  select pa.id,pa.provider_environment
  into v_existing_attempt_id,v_existing_environment
  from public.commerce_payment_attempts pa
  where pa.workspace_id=v_workspace_id and pa.order_id=v_order_id and pa.status='pending'
  order by pa.created_at desc limit 1 for update;

  -- Idempotent duplicates must resolve to the original pending attempt even
  -- after the first request moved the order payment state back to pending.
  -- This never creates a new attempt and never releases its stock hold.
  if v_existing_attempt_id is not null then
    if v_existing_environment is distinct from p_provider_environment then
      return jsonb_build_object('error','payment_environment_mismatch');
    end if;
    return jsonb_build_object(
      'existing',true,'order_id',v_order_id,'order_number',v_order_number,
      'public_token',p_public_token,'payment_attempt_id',v_existing_attempt_id,
      'provider_environment',v_existing_environment
    );
  end if;

  if v_order_status <> 'pending' or v_payment_status <> 'failed'
    or v_recovery_status <> 'active'
    or v_reservation_expires_at is null or v_reservation_expires_at <= now() then
    return jsonb_build_object('error','not_retryable');
  end if;

  if exists (
    select 1 from public.commerce_order_items oi
    left join public.commerce_inventory_levels il
      on il.workspace_id=oi.workspace_id and il.variant_id=oi.variant_id and il.location_id=oi.location_id
    where oi.workspace_id=v_workspace_id and oi.order_id=v_order_id
      and (il.id is null or il.quantity_reserved < oi.quantity)
  ) then
    return jsonb_build_object('error','stock_reservation_missing');
  end if;

  delete from commerce_private.guest_checkout_rate_limits
  where updated_at < now()-interval '2 days';

  insert into commerce_private.guest_checkout_rate_limits(rate_key,window_started_at,attempt_count,updated_at)
  values(p_rate_limit_key,now(),1,now())
  on conflict(rate_key) do update
  set attempt_count=case
        when commerce_private.guest_checkout_rate_limits.window_started_at < now()-interval '15 minutes' then 1
        else commerce_private.guest_checkout_rate_limits.attempt_count+1 end,
      window_started_at=case
        when commerce_private.guest_checkout_rate_limits.window_started_at < now()-interval '15 minutes' then now()
        else commerce_private.guest_checkout_rate_limits.window_started_at end,
      updated_at=now()
  returning window_started_at,attempt_count into v_rate_window,v_rate_attempts;

  if v_rate_attempts > 10 then return jsonb_build_object('error','rate_limited'); end if;

  insert into public.commerce_payment_attempts(
    workspace_id,order_id,provider,provider_reference,amount_minor,currency,status,provider_environment
  ) values (
    v_workspace_id,v_order_id,p_provider,p_payment_reference,v_total_minor,v_currency,'pending',p_provider_environment
  ) returning id into v_attempt_id;

  update public.commerce_orders set payment_status='pending',updated_at=now()
  where id=v_order_id and workspace_id=v_workspace_id;

  insert into public.commerce_audit_logs(workspace_id,action,entity_type,entity_id,metadata)
  values(v_workspace_id,'guest_payment.retry_created','payment_attempt',v_attempt_id,
    jsonb_build_object('provider',p_provider,'order_number',v_order_number,
      'provider_environment',p_provider_environment,'reservation_expires_at',v_reservation_expires_at));

  return jsonb_build_object(
    'existing',false,'order_id',v_order_id,'order_number',v_order_number,
    'public_token',p_public_token,'payment_attempt_id',v_attempt_id,
    'provider_reference',p_payment_reference,'amount_minor',v_total_minor,
    'currency',v_currency,'customer_email',v_customer_email,
    'customer_name',v_customer_name,'customer_phone',v_customer_phone,
    'provider_environment',p_provider_environment
  );
end;
$function$;

revoke all on function commerce_private.create_guest_commerce_payment_retry(text,text,text,text,text)
  from public,anon,authenticated;
grant execute on function commerce_private.create_guest_commerce_payment_retry(text,text,text,text,text)
  to service_role;

drop function if exists public.create_guest_commerce_payment_retry(text,text,text,text);
create or replace function public.create_guest_commerce_payment_retry(
  p_public_token text,p_provider text,p_rate_limit_key text,p_payment_reference text,p_provider_environment text
)
returns jsonb
language sql
set search_path = ''
as $function$
  select commerce_private.create_guest_commerce_payment_retry(
    p_public_token,p_provider,p_rate_limit_key,p_payment_reference,p_provider_environment
  );
$function$;
revoke all on function public.create_guest_commerce_payment_retry(text,text,text,text,text)
  from public,anon,authenticated;
grant execute on function public.create_guest_commerce_payment_retry(text,text,text,text,text)
  to service_role;
