-- Role-specific inventory operations permissions.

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
  if v_actor is null or not commerce_private.has_workspace_permission(p_workspace_id,'inventory.transfer') then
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
  if v_actor is null or not commerce_private.has_workspace_permission(p_workspace_id,'inventory.transfer') then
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
  if v_actor is null or not commerce_private.has_workspace_permission(p_workspace_id,'inventory.transfer') then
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
  if v_actor is null or not commerce_private.has_workspace_permission(p_workspace_id,'inventory.transfer') then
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
  if v_actor is null or not commerce_private.has_workspace_permission(p_workspace_id,'inventory.count') then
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
  if v_actor is null or not commerce_private.has_workspace_permission(p_workspace_id,'purchasing.manage') then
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
