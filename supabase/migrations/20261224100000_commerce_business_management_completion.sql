-- Completion pass for supplier records, multi-line cycle counts and CRM order history.
-- All client-facing functions enforce workspace permissions and write auditable state.

create or replace function public.update_commerce_supplier(
  p_workspace_id uuid,
  p_supplier_id uuid,
  p_display_name text,
  p_legal_name text,
  p_email text,
  p_phone text,
  p_website text,
  p_tax_id text,
  p_address jsonb,
  p_payment_terms_days integer,
  p_preferred_payment_method text,
  p_status text,
  p_notes text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_previous_status text;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'suppliers.manage');
  if p_display_name is null or char_length(btrim(p_display_name)) not between 2 and 160
    or coalesce(p_payment_terms_days,30) not between 0 and 365
    or coalesce(p_status,'') not in ('active','inactive','blocked')
    or (p_address is not null and jsonb_typeof(p_address)<>'object')
    or (p_preferred_payment_method is not null and p_preferred_payment_method not in ('bank_transfer','cash','card','mobile_money','other')) then
    raise exception 'Supplier details or status are invalid' using errcode='22023';
  end if;
  select status into v_previous_status
  from public.commerce_suppliers
  where id=p_supplier_id and workspace_id=p_workspace_id
  for update;
  if not found then raise exception 'Supplier not found in this workspace' using errcode='23503'; end if;

  update public.commerce_suppliers
  set display_name=btrim(p_display_name),
      legal_name=nullif(btrim(p_legal_name),''),
      email=nullif(lower(btrim(p_email)),''),
      phone=nullif(btrim(p_phone),''),
      website=nullif(btrim(p_website),''),
      tax_id=nullif(btrim(p_tax_id),''),
      address=coalesce(p_address,'{}'::jsonb),
      payment_terms_days=p_payment_terms_days,
      preferred_payment_method=p_preferred_payment_method,
      status=p_status,
      notes=nullif(btrim(p_notes),''),
      updated_at=now()
  where id=p_supplier_id and workspace_id=p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'supplier.updated','supplier',p_supplier_id,
    jsonb_build_object('from_status',v_previous_status,'to_status',p_status));
  return true;
end;
$$;
revoke all on function public.update_commerce_supplier(uuid,uuid,text,text,text,text,text,text,jsonb,integer,text,text,text) from public,anon;
grant execute on function public.update_commerce_supplier(uuid,uuid,text,text,text,text,text,text,jsonb,integer,text,text,text) to authenticated;

create or replace function public.record_commerce_inventory_count_batch(
  p_workspace_id uuid,
  p_location_id uuid,
  p_lines jsonb,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_count_id uuid;
  v_reference text;
  v_line record;
  v_on_hand integer;
  v_reserved integer;
  v_variance integer;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'inventory.count');
  if p_location_id is null
    or not exists (select 1 from public.commerce_inventory_locations l where l.id=p_location_id and l.workspace_id=p_workspace_id)
    or p_lines is null or jsonb_typeof(p_lines)<>'array'
    or jsonb_array_length(p_lines) not between 1 and 100
    or (p_notes is not null and char_length(p_notes)>500) then
    raise exception 'Invalid cycle count request' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) x
    where jsonb_typeof(x.value)<>'object'
      or coalesce(x.value->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(x.value->>'counted_on_hand','') !~ '^[0-9]{1,10}$'
      or (x.value->>'counted_on_hand')::numeric > 2147483647
  ) then
    raise exception 'Every count line needs a valid variant and non-negative physical quantity' using errcode='22023';
  end if;
  if (select count(*) from jsonb_array_elements(p_lines)) <>
     (select count(distinct x.value->>'variant_id') from jsonb_array_elements(p_lines) x) then
    raise exception 'A variant may appear only once in a cycle count' using errcode='22023';
  end if;

  -- Lock all affected inventory rows in a stable order to avoid count/transfer deadlocks.
  for v_line in
    select r.variant_id::uuid as variant_id,(r.counted_on_hand)::integer as counted_on_hand
    from jsonb_to_recordset(p_lines) as r(variant_id uuid,counted_on_hand integer)
    order by r.variant_id
  loop
    select il.quantity_on_hand,il.quantity_reserved
    into v_on_hand,v_reserved
    from public.commerce_inventory_levels il
    where il.workspace_id=p_workspace_id and il.location_id=p_location_id and il.variant_id=v_line.variant_id
    for update;
    if not found then
      raise exception 'A counted variant has no inventory row at this location' using errcode='23503';
    end if;
    if v_line.counted_on_hand < v_reserved then
      raise exception 'Physical count cannot be lower than reserved stock' using errcode='23514';
    end if;
  end loop;

  v_reference := 'CNT-' || to_char(now(),'YYYYMMDD') || '-' ||
    upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  insert into public.commerce_inventory_counts(workspace_id,reference,location_id,notes,created_by)
  values (p_workspace_id,v_reference,p_location_id,nullif(btrim(coalesce(p_notes,'')),''),v_actor)
  returning id into v_count_id;

  for v_line in
    select r.variant_id::uuid as variant_id,(r.counted_on_hand)::integer as counted_on_hand
    from jsonb_to_recordset(p_lines) as r(variant_id uuid,counted_on_hand integer)
    order by r.variant_id
  loop
    select il.quantity_on_hand,il.quantity_reserved
    into v_on_hand,v_reserved
    from public.commerce_inventory_levels il
    where il.workspace_id=p_workspace_id and il.location_id=p_location_id and il.variant_id=v_line.variant_id
    for update;
    v_variance := v_line.counted_on_hand-v_on_hand;
    insert into public.commerce_inventory_count_lines(
      workspace_id,count_id,variant_id,snapshot_on_hand,snapshot_reserved,counted_on_hand,variance
    ) values (p_workspace_id,v_count_id,v_line.variant_id,v_on_hand,v_reserved,v_line.counted_on_hand,v_variance);
    if v_variance<>0 then
      update public.commerce_inventory_levels
      set quantity_on_hand=v_line.counted_on_hand,updated_at=now()
      where workspace_id=p_workspace_id and location_id=p_location_id and variant_id=v_line.variant_id;
      insert into public.commerce_inventory_adjustments(workspace_id,variant_id,location_id,delta,reason,actor_user_id)
      values (p_workspace_id,v_line.variant_id,p_location_id,v_variance,'Cycle count '||v_reference||' reconciliation',v_actor);
    end if;
  end loop;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'inventory.count_reconciled','inventory_count',v_count_id,
    jsonb_build_object('reference',v_reference,'location_id',p_location_id,
      'line_count',jsonb_array_length(p_lines)));
  return v_count_id;
end;
$$;
revoke all on function public.record_commerce_inventory_count_batch(uuid,uuid,jsonb,text) from public,anon;
grant execute on function public.record_commerce_inventory_count_batch(uuid,uuid,jsonb,text) to authenticated;

create or replace function public.get_commerce_customer_order_history(
  p_workspace_id uuid,
  p_customer_id uuid
)
returns table(
  order_id uuid,
  order_number text,
  order_status text,
  payment_status text,
  currency text,
  total_minor bigint,
  created_at timestamptz,
  item_count bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform commerce_private.require_workspace_permission(p_workspace_id,'crm.read');
  if not exists (
    select 1 from public.commerce_customers c
    where c.id=p_customer_id and c.workspace_id=p_workspace_id
  ) then
    raise exception 'Customer not found in this workspace' using errcode='23503';
  end if;
  return query
  select o.id,o.order_number,o.status,o.payment_status,o.currency::text,o.total_minor,o.created_at,
    count(oi.id)::bigint
  from public.commerce_orders o
  left join public.commerce_order_items oi
    on oi.order_id=o.id and oi.workspace_id=o.workspace_id
  where o.workspace_id=p_workspace_id and o.customer_id=p_customer_id
  group by o.id
  order by o.created_at desc
  limit 100;
end;
$$;
revoke all on function public.get_commerce_customer_order_history(uuid,uuid) from public,anon;
grant execute on function public.get_commerce_customer_order_history(uuid,uuid) to authenticated;
