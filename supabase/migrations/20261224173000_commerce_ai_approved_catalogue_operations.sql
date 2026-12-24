-- Extend the existing human-in-the-loop agent approval workflow.
-- The model can prepare catalogue and replenishment operations, but the
-- database revalidates the exact snapshot at approval time and delegates writes
-- to Commerce's existing validated RPCs inside the same transaction.

alter table public.commerce_ai_action_approvals
  drop constraint if exists commerce_ai_action_approvals_tool_key_check;

alter table public.commerce_ai_action_approvals
  add constraint commerce_ai_action_approvals_tool_key_check
  check (tool_key in (
    'variant_price_update',
    'inventory_adjustment',
    'product_status_update',
    'product_create',
    'product_update',
    'inventory_reorder_rule_upsert'
  ));

create or replace function commerce_private.request_commerce_ai_action_approval_internal(
  p_workspace_id uuid,
  p_tool_key text,
  p_arguments jsonb,
  p_rationale text,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_role text;
  v_id uuid;
  v_variant_id uuid;
  v_product_id uuid;
  v_location_id uuid;
  v_rule public.commerce_inventory_reorder_rules%rowtype;
  v_expected_rule jsonb;
  v_product public.commerce_products%rowtype;
  v_variant public.commerce_product_variants%rowtype;
  v_inventory public.commerce_inventory_levels%rowtype;
begin
  if v_actor is null or p_tool_key is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to request Commerce agent actions' using errcode = '42501';
  end if;
  if p_tool_key not in (
    'variant_price_update','inventory_adjustment','product_status_update',
    'product_create','product_update','inventory_reorder_rule_upsert'
  ) or p_arguments is null or jsonb_typeof(p_arguments) <> 'object'
    or p_rationale is null or char_length(btrim(p_rationale)) not between 10 and 500
    or p_idempotency_key is null or char_length(p_idempotency_key) not between 16 and 128 then
    raise exception 'Invalid AI action proposal' using errcode = '22023';
  end if;

  select wm.role into v_role
  from public.commerce_workspace_members wm
  where wm.workspace_id = p_workspace_id and wm.user_id = v_actor;

  if p_tool_key = 'variant_price_update' then
    if not (p_arguments ?& array['variant_id','price_minor','reason'])
      or (p_arguments ? 'expected_price_minor' and (
        (select count(*) from jsonb_object_keys(p_arguments)) <> 4
        or not (p_arguments ?& array['variant_id','expected_price_minor','price_minor','reason'])
        or coalesce(p_arguments->>'expected_price_minor','') !~ '^[0-9]{1,12}$'
      ))
      or (not (p_arguments ? 'expected_price_minor')
        and (select count(*) from jsonb_object_keys(p_arguments)) <> 3)
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$'
      or char_length(coalesce(p_arguments->>'reason','')) not between 10 and 240
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid variant price proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Variant not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Variant price snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_price_minor'
      and (p_arguments->>'expected_price_minor')::bigint = (p_arguments->>'price_minor')::bigint then
      raise exception 'Proposed price must differ from the current price' using errcode = '22023';
    end if;

  elsif p_tool_key = 'inventory_adjustment' then
    if not (p_arguments ?& array['variant_id','location_id','delta','reason'])
      or (p_arguments ? 'expected_quantity_on_hand' and (
        (select count(*) from jsonb_object_keys(p_arguments)) <> 5
        or not (p_arguments ?& array['variant_id','location_id','expected_quantity_on_hand','delta','reason'])
        or coalesce(p_arguments->>'expected_quantity_on_hand','') !~ '^[0-9]{1,10}$'
      ))
      or (not (p_arguments ? 'expected_quantity_on_hand')
        and (select count(*) from jsonb_object_keys(p_arguments)) <> 4)
      or coalesce(p_arguments->>'delta','') !~ '^-?[0-9]{1,6}$'
      or char_length(coalesce(p_arguments->>'reason','')) not between 10 and 240
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid inventory adjustment proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if (p_arguments->>'delta')::integer = 0
      or abs((p_arguments->>'delta')::integer) > 100000
      or ((p_arguments ? 'expected_quantity_on_hand')
        and (p_arguments->>'expected_quantity_on_hand')::bigint + (p_arguments->>'delta')::bigint < 0) then
      raise exception 'Inventory adjustment is outside the permitted range' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id = v_variant_id and pv.workspace_id = p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations il where il.id = v_location_id and il.workspace_id = p_workspace_id) then
      raise exception 'Inventory variant or location not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_quantity_on_hand' then
      select * into v_inventory from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id;
      if not found or v_inventory.quantity_on_hand <> (p_arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'The inventory snapshot is no longer current; refresh the proposal' using errcode = '23514';
      end if;
    end if;

  elsif p_tool_key = 'product_status_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) not in (2,3)
      or not (p_arguments ?& array['product_id','status'])
      or (p_arguments ? 'expected_status' and not (p_arguments ?& array['product_id','expected_status','status']))
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid product status proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Product not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_status' and v_product.status <> p_arguments->>'expected_status' then
      raise exception 'Product status snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_status'
      and (p_arguments->>'expected_status')=(p_arguments->>'status') then
      raise exception 'Proposed product status must differ from the current status' using errcode = '22023';
    end if;

  elsif p_tool_key = 'product_create' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 7
      or not (p_arguments ?& array['title','description','sku','price_minor','initial_stock','location_id','status'])
      or coalesce(p_arguments->>'status','') not in ('draft','active')
      or coalesce(p_arguments->>'title','') !~ '^.{2,200}($)'
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 2000)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'initial_stock','') !~ '^[0-9]{1,6}$'
      or (p_arguments->>'initial_stock')::integer > 100000
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid new product proposal' using errcode = '22023';
    end if;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id) then
      raise exception 'Product inventory location not found in this workspace' using errcode = '23503';
    end if;

  elsif p_tool_key = 'product_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 12
      or not (p_arguments ?& array['product_id','variant_id','expected_title','expected_description','expected_status','expected_sku','expected_price_minor','title','description','status','sku','price_minor'])
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'expected_title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'expected_status','') not in ('draft','active','archived')
      or coalesce(p_arguments->>'status','') not in ('draft','active','archived')
      or (p_arguments->'expected_description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_description','')) > 5000)
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 5000)
      or (p_arguments->'expected_sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_sku','')) > 80)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'expected_price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$' then
      raise exception 'Invalid full product update proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then raise exception 'Product not found in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id;
    if not found then raise exception 'Product variant not found in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from p_arguments->>'expected_title'
      or v_product.description is distinct from p_arguments->>'expected_description'
      or v_product.status is distinct from p_arguments->>'expected_status'
      or v_variant.sku is distinct from p_arguments->>'expected_sku'
      or v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;

  elsif p_tool_key = 'inventory_reorder_rule_upsert' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 8
      or not (p_arguments ?& array['variant_id','location_id','reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active','expected_rule'])
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(p_arguments->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or (p_arguments->>'target_quantity')::bigint <= (p_arguments->>'reorder_point')::bigint
      or coalesce(p_arguments->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (p_arguments->>'lead_time_days')::integer > 365
      or (p_arguments->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'preferred_supplier_name','')) > 160)
      or coalesce(p_arguments->>'is_active','') not in ('true','false')
      or not (p_arguments ? 'expected_rule') then
      raise exception 'Invalid inventory reorder rule proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    v_expected_rule := p_arguments->'expected_rule';
    if v_expected_rule <> 'null'::jsonb and (
      jsonb_typeof(v_expected_rule) <> 'object'
      or (select count(*) from jsonb_object_keys(v_expected_rule)) <> 5
      or not (v_expected_rule ?& array['reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active'])
      or coalesce(v_expected_rule->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (v_expected_rule->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(v_expected_rule->>'preferred_supplier_name','')) > 160)
      or coalesce(v_expected_rule->>'is_active','') not in ('true','false')
    ) then
      raise exception 'Invalid expected replenishment rule snapshot' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id=v_variant_id and pv.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_levels il where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id and il.location_id=v_location_id) then
      raise exception 'Replenishment rule product/location has no inventory row in this workspace' using errcode = '23503';
    end if;
    select * into v_rule
    from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id;
    if v_expected_rule = 'null'::jsonb and found then
      raise exception 'A replenishment rule was created after this proposal; refresh it' using errcode = '23514';
    elsif v_expected_rule <> 'null'::jsonb and (
      not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean
    ) then
      raise exception 'The replenishment rule changed after this proposal; refresh it' using errcode = '23514';
    end if;
  end if;

  select a.id into v_id
  from public.commerce_ai_action_approvals a
  where a.workspace_id = p_workspace_id and a.idempotency_key = p_idempotency_key;
  if found then
    if not exists (
      select 1 from public.commerce_ai_action_approvals a
      where a.id = v_id and a.requested_by = v_actor
        and a.tool_key = p_tool_key and a.arguments = p_arguments
    ) then
      raise exception 'Idempotency key was already used for a different proposal' using errcode = '23505';
    end if;
    return v_id;
  end if;

  insert into public.commerce_ai_action_approvals(
    workspace_id, requested_by, tool_key, arguments, rationale, idempotency_key
  ) values (
    p_workspace_id, v_actor, p_tool_key, p_arguments, btrim(p_rationale), p_idempotency_key
  ) returning id into v_id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  ) values (
    p_workspace_id, v_actor, 'ai_action.proposed', 'ai_action_approval', v_id,
    jsonb_build_object('tool_key', p_tool_key, 'requester_role', v_role)
  );

  return v_id;
end;
$$;
revoke all on function commerce_private.request_commerce_ai_action_approval_internal(uuid,text,jsonb,text,text)
  from public, anon, authenticated, service_role;

create or replace function commerce_private.decide_commerce_ai_action_approval_internal(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_approval public.commerce_ai_action_approvals%rowtype;
  v_result jsonb;
  v_new_on_hand integer;
  v_variant_id uuid;
  v_location_id uuid;
  v_product_id uuid;
  v_price_minor bigint;
  v_delta integer;
  v_status text;
  v_product public.commerce_products%rowtype;
  v_variant public.commerce_product_variants%rowtype;
  v_rule public.commerce_inventory_reorder_rules%rowtype;
  v_expected_rule jsonb;
  v_rule_id uuid;
  v_created_product_id uuid;
  v_created_variant_id uuid;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin']::text[]
  ) then
    raise exception 'Only another workspace owner or admin can approve AI actions' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'Decision must be approve or reject' using errcode = '22023';
  end if;

  select * into v_approval
  from public.commerce_ai_action_approvals a
  where a.id = p_approval_id and a.workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'AI approval not found' using errcode = 'P0002'; end if;
  if v_approval.status <> 'pending' then
    raise exception 'This AI approval has already been decided' using errcode = '23514';
  end if;
  if v_approval.expires_at <= now() then
    update public.commerce_ai_action_approvals
    set status = 'expired', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.expired','ai_action_approval',p_approval_id,'{}'::jsonb);
    return jsonb_build_object('status','expired');
  end if;
  if v_approval.requested_by = v_actor then
    raise exception 'The requester cannot approve their own AI action' using errcode = '42501';
  end if;

  if p_decision = 'reject' then
    update public.commerce_ai_action_approvals
    set status = 'rejected', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.rejected','ai_action_approval',p_approval_id,
      jsonb_build_object('tool_key',v_approval.tool_key));
    return jsonb_build_object('status','rejected');
  end if;

  if v_approval.tool_key = 'variant_price_update' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_price_minor := (v_approval.arguments->>'price_minor')::bigint;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id
    for update;
    if not found then raise exception 'Variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'The variant price changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_product from public.commerce_products p
    where p.id=v_variant.product_id and p.workspace_id=p_workspace_id for update;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_product.status,v_variant.sku,v_price_minor
    );
    v_result := jsonb_build_object(
      'product_id',v_product.id,'variant_id',v_variant_id,
      'previous_price_minor',v_variant.price_minor,'price_minor',v_price_minor
    );

  elsif v_approval.tool_key = 'inventory_adjustment' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_delta := (v_approval.arguments->>'delta')::integer;
    if v_approval.arguments ? 'expected_quantity_on_hand' then
      select il.quantity_on_hand into v_new_on_hand
      from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id for update;
      if not found or v_new_on_hand <> (v_approval.arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'Stock changed after this proposal; recount and prepare a new action' using errcode = '23514';
      end if;
    end if;
    v_new_on_hand := commerce_private.adjust_commerce_inventory_internal(
      p_workspace_id, v_variant_id, v_location_id, v_delta,
      'AI-approved: ' || (v_approval.arguments->>'reason')
    );
    v_result := jsonb_build_object(
      'variant_id',v_variant_id,'location_id',v_location_id,
      'delta',v_delta,'quantity_on_hand',v_new_on_hand
    );

  elsif v_approval.tool_key = 'product_status_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_status := v_approval.arguments->>'status';
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_status'
      and v_product.status <> v_approval.arguments->>'expected_status' then
      raise exception 'Product status changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.product_id=v_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Product has no variant to update' using errcode = '23503'; end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_status,v_variant.sku,v_variant.price_minor
    );
    v_result := jsonb_build_object('product_id',v_product_id,'previous_status',v_product.status,'status',v_status);

  elsif v_approval.tool_key = 'product_create' then
    v_created_product_id := public.create_commerce_product(
      p_workspace_id,
      v_approval.arguments->>'title',
      v_approval.arguments->>'description',
      v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint,
      (v_approval.arguments->>'initial_stock')::integer,
      (v_approval.arguments->>'location_id')::uuid
    );
    select * into v_product
    from public.commerce_products p
    where p.id=v_created_product_id and p.workspace_id=p_workspace_id
    for update;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.product_id=v_created_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Created product variant could not be verified' using errcode = '23503'; end if;

    -- The existing create RPC produces an active record. Apply the merchant's
    -- approved target status in this same transaction so draft stays private.
    if v_approval.arguments->>'status' <> v_product.status then
      perform public.update_commerce_product(
        p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
        v_approval.arguments->>'status',v_variant.sku,v_variant.price_minor
      );
    end if;
    v_result := jsonb_build_object(
      'product_id',v_created_product_id,'variant_id',v_variant.id,
      'title',v_approval.arguments->>'title','status',v_approval.arguments->>'status',
      'price_minor',v_variant.price_minor,
      'initial_stock',(v_approval.arguments->>'initial_stock')::integer,
      'location_id',v_approval.arguments->>'location_id'
    );

  elsif v_approval.tool_key = 'product_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from v_approval.arguments->>'expected_title'
      or v_product.description is distinct from v_approval.arguments->>'expected_description'
      or v_product.status is distinct from v_approval.arguments->>'expected_status'
      or v_variant.sku is distinct from v_approval.arguments->>'expected_sku'
      or v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant changed after this proposal; review a fresh snapshot' using errcode = '23514';
    end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product_id,v_variant_id,
      v_approval.arguments->>'title',v_approval.arguments->>'description',
      v_approval.arguments->>'status',v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint
    );
    v_result := jsonb_build_object(
      'product_id',v_product_id,'variant_id',v_variant_id,
      'previous_title',v_product.title,'title',v_approval.arguments->>'title',
      'previous_status',v_product.status,'status',v_approval.arguments->>'status',
      'previous_sku',v_variant.sku,'sku',v_approval.arguments->>'sku',
      'previous_price_minor',v_variant.price_minor,'price_minor',(v_approval.arguments->>'price_minor')::bigint
    );

  elsif v_approval.tool_key = 'inventory_reorder_rule_upsert' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_expected_rule := v_approval.arguments->'expected_rule';
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      p_workspace_id::text || ':' || v_variant_id::text || ':' || v_location_id::text || ':reorder-rule', 0
    ));
    select * into v_rule from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id
    for update;
    if v_expected_rule = 'null'::jsonb then
      if found then raise exception 'A reorder rule was added after this proposal; review the current rule' using errcode = '23514'; end if;
    elsif not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean then
      raise exception 'The reorder rule changed after this proposal; review the current rule' using errcode = '23514';
    end if;
    v_rule_id := public.upsert_commerce_inventory_reorder_rule(
      p_workspace_id,v_location_id,v_variant_id,
      (v_approval.arguments->>'reorder_point')::integer,
      (v_approval.arguments->>'target_quantity')::integer,
      (v_approval.arguments->>'lead_time_days')::integer,
      v_approval.arguments->>'preferred_supplier_name',
      (v_approval.arguments->>'is_active')::boolean
    );
    v_result := jsonb_build_object(
      'rule_id',v_rule_id,'variant_id',v_variant_id,'location_id',v_location_id,
      'reorder_point',(v_approval.arguments->>'reorder_point')::integer,
      'target_quantity',(v_approval.arguments->>'target_quantity')::integer,
      'lead_time_days',(v_approval.arguments->>'lead_time_days')::integer,
      'preferred_supplier_name',v_approval.arguments->'preferred_supplier_name',
      'is_active',(v_approval.arguments->>'is_active')::boolean
    );

  else
    raise exception 'Unsupported approved tool' using errcode = '22023';
  end if;

  update public.commerce_ai_action_approvals
  set status = 'approved', decided_by = v_actor, decided_at = now(), executed_at = now(), result = v_result
  where id = p_approval_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'ai_action.approved_and_executed','ai_action_approval',p_approval_id,
    jsonb_build_object('tool_key',v_approval.tool_key,'requester_id',v_approval.requested_by,'result',v_result));

  return jsonb_build_object('status','approved','result',v_result);
end;
$$;
revoke all on function commerce_private.decide_commerce_ai_action_approval_internal(uuid,uuid,text)
  from public, anon, authenticated, service_role;

create or replace function public.request_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_tool_key text,
  p_arguments jsonb,
  p_rationale text,
  p_idempotency_key text
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select commerce_private.request_commerce_ai_action_approval_internal(
    p_workspace_id,p_tool_key,p_arguments,p_rationale,p_idempotency_key
  );
$$;
revoke all on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) from public, anon;
grant execute on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) to authenticated;

create or replace function public.decide_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select commerce_private.decide_commerce_ai_action_approval_internal(
    p_workspace_id,p_approval_id,p_decision
  );
$$;
revoke all on function public.decide_commerce_ai_action_approval(uuid,uuid,text) from public, anon;
grant execute on function public.decide_commerce_ai_action_approval(uuid,uuid,text) to authenticated;

      or char_length(coalesce(p_arguments->>'reason','')) not between 10 and 240
      or (p_arguments ? 'expected_price_minor' and (
        not (p_arguments ?& array['variant_id','expected_price_minor','price_minor','reason'])
        or coalesce(p_arguments->>'expected_price_minor','') !~ '^[0-9]{1,12} '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid variant price proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Variant not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Variant price snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_price_minor'
      and (p_arguments->>'expected_price_minor')::bigint = (p_arguments->>'price_minor')::bigint then
      raise exception 'Proposed price must differ from the current price' using errcode = '22023';
    end if;

  elsif p_tool_key = 'inventory_adjustment' then
    if (select count(*) from jsonb_object_keys(p_arguments)) not in (4,5)
      or not (p_arguments ?& array['variant_id','location_id','delta','reason'])
      or (p_arguments ? 'expected_quantity_on_hand' and not (p_arguments ?& array['variant_id','location_id','expected_quantity_on_hand','delta','reason']))
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid inventory adjustment proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if (p_arguments->>'delta')::integer = 0
      or abs((p_arguments->>'delta')::integer) > 100000
      or ((p_arguments ? 'expected_quantity_on_hand')
        and (p_arguments->>'expected_quantity_on_hand')::bigint + (p_arguments->>'delta')::bigint < 0) then
      raise exception 'Inventory adjustment is outside the permitted range' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id = v_variant_id and pv.workspace_id = p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations il where il.id = v_location_id and il.workspace_id = p_workspace_id) then
      raise exception 'Inventory variant or location not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_quantity_on_hand' then
      select * into v_inventory from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id;
      if not found or v_inventory.quantity_on_hand <> (p_arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'The inventory snapshot is no longer current; refresh the proposal' using errcode = '23514';
      end if;
    end if;

  elsif p_tool_key = 'product_status_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) not in (2,3)
      or not (p_arguments ?& array['product_id','status'])
      or (p_arguments ? 'expected_status' and not (p_arguments ?& array['product_id','expected_status','status']))
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid product status proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Product not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_status' and v_product.status <> p_arguments->>'expected_status' then
      raise exception 'Product status snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_status'
      and (p_arguments->>'expected_status')=(p_arguments->>'status') then
      raise exception 'Proposed product status must differ from the current status' using errcode = '22023';
    end if;

  elsif p_tool_key = 'product_create' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 7
      or not (p_arguments ?& array['title','description','sku','price_minor','initial_stock','location_id','status'])
      or coalesce(p_arguments->>'status','') not in ('draft','active')
      or coalesce(p_arguments->>'title','') !~ '^.{2,200}($)'
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 2000)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'initial_stock','') !~ '^[0-9]{1,6}$'
      or (p_arguments->>'initial_stock')::integer > 100000
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid new product proposal' using errcode = '22023';
    end if;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id) then
      raise exception 'Product inventory location not found in this workspace' using errcode = '23503';
    end if;

  elsif p_tool_key = 'product_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 12
      or not (p_arguments ?& array['product_id','variant_id','expected_title','expected_description','expected_status','expected_sku','expected_price_minor','title','description','status','sku','price_minor'])
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'expected_title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'expected_status','') not in ('draft','active','archived')
      or coalesce(p_arguments->>'status','') not in ('draft','active','archived')
      or (p_arguments->'expected_description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_description','')) > 5000)
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 5000)
      or (p_arguments->'expected_sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_sku','')) > 80)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'expected_price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$' then
      raise exception 'Invalid full product update proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then raise exception 'Product not found in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id;
    if not found then raise exception 'Product variant not found in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from p_arguments->>'expected_title'
      or v_product.description is distinct from p_arguments->>'expected_description'
      or v_product.status is distinct from p_arguments->>'expected_status'
      or v_variant.sku is distinct from p_arguments->>'expected_sku'
      or v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;

  elsif p_tool_key = 'inventory_reorder_rule_upsert' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 8
      or not (p_arguments ?& array['variant_id','location_id','reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active','expected_rule'])
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(p_arguments->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or (p_arguments->>'target_quantity')::bigint <= (p_arguments->>'reorder_point')::bigint
      or coalesce(p_arguments->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (p_arguments->>'lead_time_days')::integer > 365
      or (p_arguments->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'preferred_supplier_name','')) > 160)
      or coalesce(p_arguments->>'is_active','') not in ('true','false')
      or not (p_arguments ? 'expected_rule') then
      raise exception 'Invalid inventory reorder rule proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    v_expected_rule := p_arguments->'expected_rule';
    if v_expected_rule <> 'null'::jsonb and (
      jsonb_typeof(v_expected_rule) <> 'object'
      or (select count(*) from jsonb_object_keys(v_expected_rule)) <> 5
      or not (v_expected_rule ?& array['reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active'])
      or coalesce(v_expected_rule->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (v_expected_rule->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(v_expected_rule->>'preferred_supplier_name','')) > 160)
      or coalesce(v_expected_rule->>'is_active','') not in ('true','false')
    ) then
      raise exception 'Invalid expected replenishment rule snapshot' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id=v_variant_id and pv.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_levels il where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id and il.location_id=v_location_id) then
      raise exception 'Replenishment rule product/location has no inventory row in this workspace' using errcode = '23503';
    end if;
    select * into v_rule
    from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id;
    if v_expected_rule = 'null'::jsonb and found then
      raise exception 'A replenishment rule was created after this proposal; refresh it' using errcode = '23514';
    elsif v_expected_rule <> 'null'::jsonb and (
      not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean
    ) then
      raise exception 'The replenishment rule changed after this proposal; refresh it' using errcode = '23514';
    end if;
  end if;

  select a.id into v_id
  from public.commerce_ai_action_approvals a
  where a.workspace_id = p_workspace_id and a.idempotency_key = p_idempotency_key;
  if found then
    if not exists (
      select 1 from public.commerce_ai_action_approvals a
      where a.id = v_id and a.requested_by = v_actor
        and a.tool_key = p_tool_key and a.arguments = p_arguments
    ) then
      raise exception 'Idempotency key was already used for a different proposal' using errcode = '23505';
    end if;
    return v_id;
  end if;

  insert into public.commerce_ai_action_approvals(
    workspace_id, requested_by, tool_key, arguments, rationale, idempotency_key
  ) values (
    p_workspace_id, v_actor, p_tool_key, p_arguments, btrim(p_rationale), p_idempotency_key
  ) returning id into v_id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  ) values (
    p_workspace_id, v_actor, 'ai_action.proposed', 'ai_action_approval', v_id,
    jsonb_build_object('tool_key', p_tool_key, 'requester_role', v_role)
  );

  return v_id;
end;
$$;
revoke all on function commerce_private.request_commerce_ai_action_approval_internal(uuid,text,jsonb,text,text)
  from public, anon, authenticated, service_role;

create or replace function commerce_private.decide_commerce_ai_action_approval_internal(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_approval public.commerce_ai_action_approvals%rowtype;
  v_result jsonb;
  v_new_on_hand integer;
  v_variant_id uuid;
  v_location_id uuid;
  v_product_id uuid;
  v_price_minor bigint;
  v_delta integer;
  v_status text;
  v_product public.commerce_products%rowtype;
  v_variant public.commerce_product_variants%rowtype;
  v_rule public.commerce_inventory_reorder_rules%rowtype;
  v_expected_rule jsonb;
  v_rule_id uuid;
  v_created_product_id uuid;
  v_created_variant_id uuid;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin']::text[]
  ) then
    raise exception 'Only another workspace owner or admin can approve AI actions' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'Decision must be approve or reject' using errcode = '22023';
  end if;

  select * into v_approval
  from public.commerce_ai_action_approvals a
  where a.id = p_approval_id and a.workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'AI approval not found' using errcode = 'P0002'; end if;
  if v_approval.status <> 'pending' then
    raise exception 'This AI approval has already been decided' using errcode = '23514';
  end if;
  if v_approval.expires_at <= now() then
    update public.commerce_ai_action_approvals
    set status = 'expired', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.expired','ai_action_approval',p_approval_id,'{}'::jsonb);
    return jsonb_build_object('status','expired');
  end if;
  if v_approval.requested_by = v_actor then
    raise exception 'The requester cannot approve their own AI action' using errcode = '42501';
  end if;

  if p_decision = 'reject' then
    update public.commerce_ai_action_approvals
    set status = 'rejected', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.rejected','ai_action_approval',p_approval_id,
      jsonb_build_object('tool_key',v_approval.tool_key));
    return jsonb_build_object('status','rejected');
  end if;

  if v_approval.tool_key = 'variant_price_update' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_price_minor := (v_approval.arguments->>'price_minor')::bigint;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id
    for update;
    if not found then raise exception 'Variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'The variant price changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_product from public.commerce_products p
    where p.id=v_variant.product_id and p.workspace_id=p_workspace_id for update;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_product.status,v_variant.sku,v_price_minor
    );
    v_result := jsonb_build_object(
      'product_id',v_product.id,'variant_id',v_variant_id,
      'previous_price_minor',v_variant.price_minor,'price_minor',v_price_minor
    );

  elsif v_approval.tool_key = 'inventory_adjustment' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_delta := (v_approval.arguments->>'delta')::integer;
    if v_approval.arguments ? 'expected_quantity_on_hand' then
      select il.quantity_on_hand into v_new_on_hand
      from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id for update;
      if not found or v_new_on_hand <> (v_approval.arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'Stock changed after this proposal; recount and prepare a new action' using errcode = '23514';
      end if;
    end if;
    v_new_on_hand := commerce_private.adjust_commerce_inventory_internal(
      p_workspace_id, v_variant_id, v_location_id, v_delta,
      'AI-approved: ' || (v_approval.arguments->>'reason')
    );
    v_result := jsonb_build_object(
      'variant_id',v_variant_id,'location_id',v_location_id,
      'delta',v_delta,'quantity_on_hand',v_new_on_hand
    );

  elsif v_approval.tool_key = 'product_status_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_status := v_approval.arguments->>'status';
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_status'
      and v_product.status <> v_approval.arguments->>'expected_status' then
      raise exception 'Product status changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.product_id=v_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Product has no variant to update' using errcode = '23503'; end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_status,v_variant.sku,v_variant.price_minor
    );
    v_result := jsonb_build_object('product_id',v_product_id,'previous_status',v_product.status,'status',v_status);

  elsif v_approval.tool_key = 'product_create' then
    v_created_product_id := public.create_commerce_product(
      p_workspace_id,
      v_approval.arguments->>'title',
      v_approval.arguments->>'description',
      v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint,
      (v_approval.arguments->>'initial_stock')::integer,
      (v_approval.arguments->>'location_id')::uuid
    );
    select * into v_product
    from public.commerce_products p
    where p.id=v_created_product_id and p.workspace_id=p_workspace_id
    for update;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.product_id=v_created_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Created product variant could not be verified' using errcode = '23503'; end if;

    -- The existing create RPC produces an active record. Apply the merchant's
    -- approved target status in this same transaction so draft stays private.
    if v_approval.arguments->>'status' <> v_product.status then
      perform public.update_commerce_product(
        p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
        v_approval.arguments->>'status',v_variant.sku,v_variant.price_minor
      );
    end if;
    v_result := jsonb_build_object(
      'product_id',v_created_product_id,'variant_id',v_variant.id,
      'title',v_approval.arguments->>'title','status',v_approval.arguments->>'status',
      'price_minor',v_variant.price_minor,
      'initial_stock',(v_approval.arguments->>'initial_stock')::integer,
      'location_id',v_approval.arguments->>'location_id'
    );

  elsif v_approval.tool_key = 'product_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from v_approval.arguments->>'expected_title'
      or v_product.description is distinct from v_approval.arguments->>'expected_description'
      or v_product.status is distinct from v_approval.arguments->>'expected_status'
      or v_variant.sku is distinct from v_approval.arguments->>'expected_sku'
      or v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant changed after this proposal; review a fresh snapshot' using errcode = '23514';
    end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product_id,v_variant_id,
      v_approval.arguments->>'title',v_approval.arguments->>'description',
      v_approval.arguments->>'status',v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint
    );
    v_result := jsonb_build_object(
      'product_id',v_product_id,'variant_id',v_variant_id,
      'previous_title',v_product.title,'title',v_approval.arguments->>'title',
      'previous_status',v_product.status,'status',v_approval.arguments->>'status',
      'previous_sku',v_variant.sku,'sku',v_approval.arguments->>'sku',
      'previous_price_minor',v_variant.price_minor,'price_minor',(v_approval.arguments->>'price_minor')::bigint
    );

  elsif v_approval.tool_key = 'inventory_reorder_rule_upsert' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_expected_rule := v_approval.arguments->'expected_rule';
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      p_workspace_id::text || ':' || v_variant_id::text || ':' || v_location_id::text || ':reorder-rule', 0
    ));
    select * into v_rule from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id
    for update;
    if v_expected_rule = 'null'::jsonb then
      if found then raise exception 'A reorder rule was added after this proposal; review the current rule' using errcode = '23514'; end if;
    elsif not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean then
      raise exception 'The reorder rule changed after this proposal; review the current rule' using errcode = '23514';
    end if;
    v_rule_id := public.upsert_commerce_inventory_reorder_rule(
      p_workspace_id,v_location_id,v_variant_id,
      (v_approval.arguments->>'reorder_point')::integer,
      (v_approval.arguments->>'target_quantity')::integer,
      (v_approval.arguments->>'lead_time_days')::integer,
      v_approval.arguments->>'preferred_supplier_name',
      (v_approval.arguments->>'is_active')::boolean
    );
    v_result := jsonb_build_object(
      'rule_id',v_rule_id,'variant_id',v_variant_id,'location_id',v_location_id,
      'reorder_point',(v_approval.arguments->>'reorder_point')::integer,
      'target_quantity',(v_approval.arguments->>'target_quantity')::integer,
      'lead_time_days',(v_approval.arguments->>'lead_time_days')::integer,
      'preferred_supplier_name',v_approval.arguments->'preferred_supplier_name',
      'is_active',(v_approval.arguments->>'is_active')::boolean
    );

  else
    raise exception 'Unsupported approved tool' using errcode = '22023';
  end if;

  update public.commerce_ai_action_approvals
  set status = 'approved', decided_by = v_actor, decided_at = now(), executed_at = now(), result = v_result
  where id = p_approval_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'ai_action.approved_and_executed','ai_action_approval',p_approval_id,
    jsonb_build_object('tool_key',v_approval.tool_key,'requester_id',v_approval.requested_by,'result',v_result));

  return jsonb_build_object('status','approved','result',v_result);
end;
$$;
revoke all on function commerce_private.decide_commerce_ai_action_approval_internal(uuid,uuid,text)
  from public, anon, authenticated, service_role;

create or replace function public.request_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_tool_key text,
  p_arguments jsonb,
  p_rationale text,
  p_idempotency_key text
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select commerce_private.request_commerce_ai_action_approval_internal(
    p_workspace_id,p_tool_key,p_arguments,p_rationale,p_idempotency_key
  );
$$;
revoke all on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) from public, anon;
grant execute on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) to authenticated;

create or replace function public.decide_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select commerce_private.decide_commerce_ai_action_approval_internal(
    p_workspace_id,p_approval_id,p_decision
  );
$$;
revoke all on function public.decide_commerce_ai_action_approval(uuid,uuid,text) from public, anon;
grant execute on function public.decide_commerce_ai_action_approval(uuid,uuid,text) to authenticated;

      ))
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid variant price proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Variant not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Variant price snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_price_minor'
      and (p_arguments->>'expected_price_minor')::bigint = (p_arguments->>'price_minor')::bigint then
      raise exception 'Proposed price must differ from the current price' using errcode = '22023';
    end if;

  elsif p_tool_key = 'inventory_adjustment' then
    if (select count(*) from jsonb_object_keys(p_arguments)) not in (4,5)
      or not (p_arguments ?& array['variant_id','location_id','delta','reason'])
      or (p_arguments ? 'expected_quantity_on_hand' and not (p_arguments ?& array['variant_id','location_id','expected_quantity_on_hand','delta','reason']))
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid inventory adjustment proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if (p_arguments->>'delta')::integer = 0
      or abs((p_arguments->>'delta')::integer) > 100000
      or ((p_arguments ? 'expected_quantity_on_hand')
        and (p_arguments->>'expected_quantity_on_hand')::bigint + (p_arguments->>'delta')::bigint < 0) then
      raise exception 'Inventory adjustment is outside the permitted range' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id = v_variant_id and pv.workspace_id = p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations il where il.id = v_location_id and il.workspace_id = p_workspace_id) then
      raise exception 'Inventory variant or location not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_quantity_on_hand' then
      select * into v_inventory from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id;
      if not found or v_inventory.quantity_on_hand <> (p_arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'The inventory snapshot is no longer current; refresh the proposal' using errcode = '23514';
      end if;
    end if;

  elsif p_tool_key = 'product_status_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) not in (2,3)
      or not (p_arguments ?& array['product_id','status'])
      or (p_arguments ? 'expected_status' and not (p_arguments ?& array['product_id','expected_status','status']))
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid product status proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Product not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_status' and v_product.status <> p_arguments->>'expected_status' then
      raise exception 'Product status snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_status'
      and (p_arguments->>'expected_status')=(p_arguments->>'status') then
      raise exception 'Proposed product status must differ from the current status' using errcode = '22023';
    end if;

  elsif p_tool_key = 'product_create' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 7
      or not (p_arguments ?& array['title','description','sku','price_minor','initial_stock','location_id','status'])
      or coalesce(p_arguments->>'status','') not in ('draft','active')
      or coalesce(p_arguments->>'title','') !~ '^.{2,200}($)'
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 2000)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'initial_stock','') !~ '^[0-9]{1,6}$'
      or (p_arguments->>'initial_stock')::integer > 100000
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid new product proposal' using errcode = '22023';
    end if;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id) then
      raise exception 'Product inventory location not found in this workspace' using errcode = '23503';
    end if;

  elsif p_tool_key = 'product_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 12
      or not (p_arguments ?& array['product_id','variant_id','expected_title','expected_description','expected_status','expected_sku','expected_price_minor','title','description','status','sku','price_minor'])
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'expected_title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'expected_status','') not in ('draft','active','archived')
      or coalesce(p_arguments->>'status','') not in ('draft','active','archived')
      or (p_arguments->'expected_description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_description','')) > 5000)
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 5000)
      or (p_arguments->'expected_sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_sku','')) > 80)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'expected_price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$' then
      raise exception 'Invalid full product update proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then raise exception 'Product not found in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id;
    if not found then raise exception 'Product variant not found in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from p_arguments->>'expected_title'
      or v_product.description is distinct from p_arguments->>'expected_description'
      or v_product.status is distinct from p_arguments->>'expected_status'
      or v_variant.sku is distinct from p_arguments->>'expected_sku'
      or v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;

  elsif p_tool_key = 'inventory_reorder_rule_upsert' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 8
      or not (p_arguments ?& array['variant_id','location_id','reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active','expected_rule'])
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(p_arguments->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or (p_arguments->>'target_quantity')::bigint <= (p_arguments->>'reorder_point')::bigint
      or coalesce(p_arguments->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (p_arguments->>'lead_time_days')::integer > 365
      or (p_arguments->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'preferred_supplier_name','')) > 160)
      or coalesce(p_arguments->>'is_active','') not in ('true','false')
      or not (p_arguments ? 'expected_rule') then
      raise exception 'Invalid inventory reorder rule proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    v_expected_rule := p_arguments->'expected_rule';
    if v_expected_rule <> 'null'::jsonb and (
      jsonb_typeof(v_expected_rule) <> 'object'
      or (select count(*) from jsonb_object_keys(v_expected_rule)) <> 5
      or not (v_expected_rule ?& array['reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active'])
      or coalesce(v_expected_rule->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (v_expected_rule->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(v_expected_rule->>'preferred_supplier_name','')) > 160)
      or coalesce(v_expected_rule->>'is_active','') not in ('true','false')
    ) then
      raise exception 'Invalid expected replenishment rule snapshot' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id=v_variant_id and pv.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_levels il where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id and il.location_id=v_location_id) then
      raise exception 'Replenishment rule product/location has no inventory row in this workspace' using errcode = '23503';
    end if;
    select * into v_rule
    from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id;
    if v_expected_rule = 'null'::jsonb and found then
      raise exception 'A replenishment rule was created after this proposal; refresh it' using errcode = '23514';
    elsif v_expected_rule <> 'null'::jsonb and (
      not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean
    ) then
      raise exception 'The replenishment rule changed after this proposal; refresh it' using errcode = '23514';
    end if;
  end if;

  select a.id into v_id
  from public.commerce_ai_action_approvals a
  where a.workspace_id = p_workspace_id and a.idempotency_key = p_idempotency_key;
  if found then
    if not exists (
      select 1 from public.commerce_ai_action_approvals a
      where a.id = v_id and a.requested_by = v_actor
        and a.tool_key = p_tool_key and a.arguments = p_arguments
    ) then
      raise exception 'Idempotency key was already used for a different proposal' using errcode = '23505';
    end if;
    return v_id;
  end if;

  insert into public.commerce_ai_action_approvals(
    workspace_id, requested_by, tool_key, arguments, rationale, idempotency_key
  ) values (
    p_workspace_id, v_actor, p_tool_key, p_arguments, btrim(p_rationale), p_idempotency_key
  ) returning id into v_id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  ) values (
    p_workspace_id, v_actor, 'ai_action.proposed', 'ai_action_approval', v_id,
    jsonb_build_object('tool_key', p_tool_key, 'requester_role', v_role)
  );

  return v_id;
end;
$$;
revoke all on function commerce_private.request_commerce_ai_action_approval_internal(uuid,text,jsonb,text,text)
  from public, anon, authenticated, service_role;

create or replace function commerce_private.decide_commerce_ai_action_approval_internal(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_approval public.commerce_ai_action_approvals%rowtype;
  v_result jsonb;
  v_new_on_hand integer;
  v_variant_id uuid;
  v_location_id uuid;
  v_product_id uuid;
  v_price_minor bigint;
  v_delta integer;
  v_status text;
  v_product public.commerce_products%rowtype;
  v_variant public.commerce_product_variants%rowtype;
  v_rule public.commerce_inventory_reorder_rules%rowtype;
  v_expected_rule jsonb;
  v_rule_id uuid;
  v_created_product_id uuid;
  v_created_variant_id uuid;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin']::text[]
  ) then
    raise exception 'Only another workspace owner or admin can approve AI actions' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'Decision must be approve or reject' using errcode = '22023';
  end if;

  select * into v_approval
  from public.commerce_ai_action_approvals a
  where a.id = p_approval_id and a.workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'AI approval not found' using errcode = 'P0002'; end if;
  if v_approval.status <> 'pending' then
    raise exception 'This AI approval has already been decided' using errcode = '23514';
  end if;
  if v_approval.expires_at <= now() then
    update public.commerce_ai_action_approvals
    set status = 'expired', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.expired','ai_action_approval',p_approval_id,'{}'::jsonb);
    return jsonb_build_object('status','expired');
  end if;
  if v_approval.requested_by = v_actor then
    raise exception 'The requester cannot approve their own AI action' using errcode = '42501';
  end if;

  if p_decision = 'reject' then
    update public.commerce_ai_action_approvals
    set status = 'rejected', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.rejected','ai_action_approval',p_approval_id,
      jsonb_build_object('tool_key',v_approval.tool_key));
    return jsonb_build_object('status','rejected');
  end if;

  if v_approval.tool_key = 'variant_price_update' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_price_minor := (v_approval.arguments->>'price_minor')::bigint;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id
    for update;
    if not found then raise exception 'Variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'The variant price changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_product from public.commerce_products p
    where p.id=v_variant.product_id and p.workspace_id=p_workspace_id for update;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_product.status,v_variant.sku,v_price_minor
    );
    v_result := jsonb_build_object(
      'product_id',v_product.id,'variant_id',v_variant_id,
      'previous_price_minor',v_variant.price_minor,'price_minor',v_price_minor
    );

  elsif v_approval.tool_key = 'inventory_adjustment' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_delta := (v_approval.arguments->>'delta')::integer;
    if v_approval.arguments ? 'expected_quantity_on_hand' then
      select il.quantity_on_hand into v_new_on_hand
      from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id for update;
      if not found or v_new_on_hand <> (v_approval.arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'Stock changed after this proposal; recount and prepare a new action' using errcode = '23514';
      end if;
    end if;
    v_new_on_hand := commerce_private.adjust_commerce_inventory_internal(
      p_workspace_id, v_variant_id, v_location_id, v_delta,
      'AI-approved: ' || (v_approval.arguments->>'reason')
    );
    v_result := jsonb_build_object(
      'variant_id',v_variant_id,'location_id',v_location_id,
      'delta',v_delta,'quantity_on_hand',v_new_on_hand
    );

  elsif v_approval.tool_key = 'product_status_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_status := v_approval.arguments->>'status';
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_status'
      and v_product.status <> v_approval.arguments->>'expected_status' then
      raise exception 'Product status changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.product_id=v_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Product has no variant to update' using errcode = '23503'; end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_status,v_variant.sku,v_variant.price_minor
    );
    v_result := jsonb_build_object('product_id',v_product_id,'previous_status',v_product.status,'status',v_status);

  elsif v_approval.tool_key = 'product_create' then
    v_created_product_id := public.create_commerce_product(
      p_workspace_id,
      v_approval.arguments->>'title',
      v_approval.arguments->>'description',
      v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint,
      (v_approval.arguments->>'initial_stock')::integer,
      (v_approval.arguments->>'location_id')::uuid
    );
    select * into v_product
    from public.commerce_products p
    where p.id=v_created_product_id and p.workspace_id=p_workspace_id
    for update;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.product_id=v_created_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Created product variant could not be verified' using errcode = '23503'; end if;

    -- The existing create RPC produces an active record. Apply the merchant's
    -- approved target status in this same transaction so draft stays private.
    if v_approval.arguments->>'status' <> v_product.status then
      perform public.update_commerce_product(
        p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
        v_approval.arguments->>'status',v_variant.sku,v_variant.price_minor
      );
    end if;
    v_result := jsonb_build_object(
      'product_id',v_created_product_id,'variant_id',v_variant.id,
      'title',v_approval.arguments->>'title','status',v_approval.arguments->>'status',
      'price_minor',v_variant.price_minor,
      'initial_stock',(v_approval.arguments->>'initial_stock')::integer,
      'location_id',v_approval.arguments->>'location_id'
    );

  elsif v_approval.tool_key = 'product_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from v_approval.arguments->>'expected_title'
      or v_product.description is distinct from v_approval.arguments->>'expected_description'
      or v_product.status is distinct from v_approval.arguments->>'expected_status'
      or v_variant.sku is distinct from v_approval.arguments->>'expected_sku'
      or v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant changed after this proposal; review a fresh snapshot' using errcode = '23514';
    end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product_id,v_variant_id,
      v_approval.arguments->>'title',v_approval.arguments->>'description',
      v_approval.arguments->>'status',v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint
    );
    v_result := jsonb_build_object(
      'product_id',v_product_id,'variant_id',v_variant_id,
      'previous_title',v_product.title,'title',v_approval.arguments->>'title',
      'previous_status',v_product.status,'status',v_approval.arguments->>'status',
      'previous_sku',v_variant.sku,'sku',v_approval.arguments->>'sku',
      'previous_price_minor',v_variant.price_minor,'price_minor',(v_approval.arguments->>'price_minor')::bigint
    );

  elsif v_approval.tool_key = 'inventory_reorder_rule_upsert' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_expected_rule := v_approval.arguments->'expected_rule';
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      p_workspace_id::text || ':' || v_variant_id::text || ':' || v_location_id::text || ':reorder-rule', 0
    ));
    select * into v_rule from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id
    for update;
    if v_expected_rule = 'null'::jsonb then
      if found then raise exception 'A reorder rule was added after this proposal; review the current rule' using errcode = '23514'; end if;
    elsif not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean then
      raise exception 'The reorder rule changed after this proposal; review the current rule' using errcode = '23514';
    end if;
    v_rule_id := public.upsert_commerce_inventory_reorder_rule(
      p_workspace_id,v_location_id,v_variant_id,
      (v_approval.arguments->>'reorder_point')::integer,
      (v_approval.arguments->>'target_quantity')::integer,
      (v_approval.arguments->>'lead_time_days')::integer,
      v_approval.arguments->>'preferred_supplier_name',
      (v_approval.arguments->>'is_active')::boolean
    );
    v_result := jsonb_build_object(
      'rule_id',v_rule_id,'variant_id',v_variant_id,'location_id',v_location_id,
      'reorder_point',(v_approval.arguments->>'reorder_point')::integer,
      'target_quantity',(v_approval.arguments->>'target_quantity')::integer,
      'lead_time_days',(v_approval.arguments->>'lead_time_days')::integer,
      'preferred_supplier_name',v_approval.arguments->'preferred_supplier_name',
      'is_active',(v_approval.arguments->>'is_active')::boolean
    );

  else
    raise exception 'Unsupported approved tool' using errcode = '22023';
  end if;

  update public.commerce_ai_action_approvals
  set status = 'approved', decided_by = v_actor, decided_at = now(), executed_at = now(), result = v_result
  where id = p_approval_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'ai_action.approved_and_executed','ai_action_approval',p_approval_id,
    jsonb_build_object('tool_key',v_approval.tool_key,'requester_id',v_approval.requested_by,'result',v_result));

  return jsonb_build_object('status','approved','result',v_result);
end;
$$;
revoke all on function commerce_private.decide_commerce_ai_action_approval_internal(uuid,uuid,text)
  from public, anon, authenticated, service_role;

create or replace function public.request_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_tool_key text,
  p_arguments jsonb,
  p_rationale text,
  p_idempotency_key text
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select commerce_private.request_commerce_ai_action_approval_internal(
    p_workspace_id,p_tool_key,p_arguments,p_rationale,p_idempotency_key
  );
$$;
revoke all on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) from public, anon;
grant execute on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) to authenticated;

create or replace function public.decide_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select commerce_private.decide_commerce_ai_action_approval_internal(
    p_workspace_id,p_approval_id,p_decision
  );
$$;
revoke all on function public.decide_commerce_ai_action_approval(uuid,uuid,text) from public, anon;
grant execute on function public.decide_commerce_ai_action_approval(uuid,uuid,text) to authenticated;

      or char_length(coalesce(p_arguments->>'reason','')) not between 10 and 240
      or (p_arguments ? 'expected_quantity_on_hand' and (
        not (p_arguments ?& array['variant_id','location_id','expected_quantity_on_hand','delta','reason'])
        or coalesce(p_arguments->>'expected_quantity_on_hand','') !~ '^[0-9]{1,10} '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid inventory adjustment proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if (p_arguments->>'delta')::integer = 0
      or abs((p_arguments->>'delta')::integer) > 100000
      or ((p_arguments ? 'expected_quantity_on_hand')
        and (p_arguments->>'expected_quantity_on_hand')::bigint + (p_arguments->>'delta')::bigint < 0) then
      raise exception 'Inventory adjustment is outside the permitted range' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id = v_variant_id and pv.workspace_id = p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations il where il.id = v_location_id and il.workspace_id = p_workspace_id) then
      raise exception 'Inventory variant or location not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_quantity_on_hand' then
      select * into v_inventory from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id;
      if not found or v_inventory.quantity_on_hand <> (p_arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'The inventory snapshot is no longer current; refresh the proposal' using errcode = '23514';
      end if;
    end if;

  elsif p_tool_key = 'product_status_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) not in (2,3)
      or not (p_arguments ?& array['product_id','status'])
      or (p_arguments ? 'expected_status' and not (p_arguments ?& array['product_id','expected_status','status']))
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid product status proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Product not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_status' and v_product.status <> p_arguments->>'expected_status' then
      raise exception 'Product status snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_status'
      and (p_arguments->>'expected_status')=(p_arguments->>'status') then
      raise exception 'Proposed product status must differ from the current status' using errcode = '22023';
    end if;

  elsif p_tool_key = 'product_create' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 7
      or not (p_arguments ?& array['title','description','sku','price_minor','initial_stock','location_id','status'])
      or coalesce(p_arguments->>'status','') not in ('draft','active')
      or coalesce(p_arguments->>'title','') !~ '^.{2,200}($)'
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 2000)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'initial_stock','') !~ '^[0-9]{1,6}$'
      or (p_arguments->>'initial_stock')::integer > 100000
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid new product proposal' using errcode = '22023';
    end if;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id) then
      raise exception 'Product inventory location not found in this workspace' using errcode = '23503';
    end if;

  elsif p_tool_key = 'product_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 12
      or not (p_arguments ?& array['product_id','variant_id','expected_title','expected_description','expected_status','expected_sku','expected_price_minor','title','description','status','sku','price_minor'])
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'expected_title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'expected_status','') not in ('draft','active','archived')
      or coalesce(p_arguments->>'status','') not in ('draft','active','archived')
      or (p_arguments->'expected_description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_description','')) > 5000)
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 5000)
      or (p_arguments->'expected_sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_sku','')) > 80)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'expected_price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$' then
      raise exception 'Invalid full product update proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then raise exception 'Product not found in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id;
    if not found then raise exception 'Product variant not found in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from p_arguments->>'expected_title'
      or v_product.description is distinct from p_arguments->>'expected_description'
      or v_product.status is distinct from p_arguments->>'expected_status'
      or v_variant.sku is distinct from p_arguments->>'expected_sku'
      or v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;

  elsif p_tool_key = 'inventory_reorder_rule_upsert' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 8
      or not (p_arguments ?& array['variant_id','location_id','reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active','expected_rule'])
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(p_arguments->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or (p_arguments->>'target_quantity')::bigint <= (p_arguments->>'reorder_point')::bigint
      or coalesce(p_arguments->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (p_arguments->>'lead_time_days')::integer > 365
      or (p_arguments->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'preferred_supplier_name','')) > 160)
      or coalesce(p_arguments->>'is_active','') not in ('true','false')
      or not (p_arguments ? 'expected_rule') then
      raise exception 'Invalid inventory reorder rule proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    v_expected_rule := p_arguments->'expected_rule';
    if v_expected_rule <> 'null'::jsonb and (
      jsonb_typeof(v_expected_rule) <> 'object'
      or (select count(*) from jsonb_object_keys(v_expected_rule)) <> 5
      or not (v_expected_rule ?& array['reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active'])
      or coalesce(v_expected_rule->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (v_expected_rule->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(v_expected_rule->>'preferred_supplier_name','')) > 160)
      or coalesce(v_expected_rule->>'is_active','') not in ('true','false')
    ) then
      raise exception 'Invalid expected replenishment rule snapshot' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id=v_variant_id and pv.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_levels il where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id and il.location_id=v_location_id) then
      raise exception 'Replenishment rule product/location has no inventory row in this workspace' using errcode = '23503';
    end if;
    select * into v_rule
    from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id;
    if v_expected_rule = 'null'::jsonb and found then
      raise exception 'A replenishment rule was created after this proposal; refresh it' using errcode = '23514';
    elsif v_expected_rule <> 'null'::jsonb and (
      not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean
    ) then
      raise exception 'The replenishment rule changed after this proposal; refresh it' using errcode = '23514';
    end if;
  end if;

  select a.id into v_id
  from public.commerce_ai_action_approvals a
  where a.workspace_id = p_workspace_id and a.idempotency_key = p_idempotency_key;
  if found then
    if not exists (
      select 1 from public.commerce_ai_action_approvals a
      where a.id = v_id and a.requested_by = v_actor
        and a.tool_key = p_tool_key and a.arguments = p_arguments
    ) then
      raise exception 'Idempotency key was already used for a different proposal' using errcode = '23505';
    end if;
    return v_id;
  end if;

  insert into public.commerce_ai_action_approvals(
    workspace_id, requested_by, tool_key, arguments, rationale, idempotency_key
  ) values (
    p_workspace_id, v_actor, p_tool_key, p_arguments, btrim(p_rationale), p_idempotency_key
  ) returning id into v_id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  ) values (
    p_workspace_id, v_actor, 'ai_action.proposed', 'ai_action_approval', v_id,
    jsonb_build_object('tool_key', p_tool_key, 'requester_role', v_role)
  );

  return v_id;
end;
$$;
revoke all on function commerce_private.request_commerce_ai_action_approval_internal(uuid,text,jsonb,text,text)
  from public, anon, authenticated, service_role;

create or replace function commerce_private.decide_commerce_ai_action_approval_internal(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_approval public.commerce_ai_action_approvals%rowtype;
  v_result jsonb;
  v_new_on_hand integer;
  v_variant_id uuid;
  v_location_id uuid;
  v_product_id uuid;
  v_price_minor bigint;
  v_delta integer;
  v_status text;
  v_product public.commerce_products%rowtype;
  v_variant public.commerce_product_variants%rowtype;
  v_rule public.commerce_inventory_reorder_rules%rowtype;
  v_expected_rule jsonb;
  v_rule_id uuid;
  v_created_product_id uuid;
  v_created_variant_id uuid;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin']::text[]
  ) then
    raise exception 'Only another workspace owner or admin can approve AI actions' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'Decision must be approve or reject' using errcode = '22023';
  end if;

  select * into v_approval
  from public.commerce_ai_action_approvals a
  where a.id = p_approval_id and a.workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'AI approval not found' using errcode = 'P0002'; end if;
  if v_approval.status <> 'pending' then
    raise exception 'This AI approval has already been decided' using errcode = '23514';
  end if;
  if v_approval.expires_at <= now() then
    update public.commerce_ai_action_approvals
    set status = 'expired', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.expired','ai_action_approval',p_approval_id,'{}'::jsonb);
    return jsonb_build_object('status','expired');
  end if;
  if v_approval.requested_by = v_actor then
    raise exception 'The requester cannot approve their own AI action' using errcode = '42501';
  end if;

  if p_decision = 'reject' then
    update public.commerce_ai_action_approvals
    set status = 'rejected', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.rejected','ai_action_approval',p_approval_id,
      jsonb_build_object('tool_key',v_approval.tool_key));
    return jsonb_build_object('status','rejected');
  end if;

  if v_approval.tool_key = 'variant_price_update' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_price_minor := (v_approval.arguments->>'price_minor')::bigint;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id
    for update;
    if not found then raise exception 'Variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'The variant price changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_product from public.commerce_products p
    where p.id=v_variant.product_id and p.workspace_id=p_workspace_id for update;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_product.status,v_variant.sku,v_price_minor
    );
    v_result := jsonb_build_object(
      'product_id',v_product.id,'variant_id',v_variant_id,
      'previous_price_minor',v_variant.price_minor,'price_minor',v_price_minor
    );

  elsif v_approval.tool_key = 'inventory_adjustment' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_delta := (v_approval.arguments->>'delta')::integer;
    if v_approval.arguments ? 'expected_quantity_on_hand' then
      select il.quantity_on_hand into v_new_on_hand
      from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id for update;
      if not found or v_new_on_hand <> (v_approval.arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'Stock changed after this proposal; recount and prepare a new action' using errcode = '23514';
      end if;
    end if;
    v_new_on_hand := commerce_private.adjust_commerce_inventory_internal(
      p_workspace_id, v_variant_id, v_location_id, v_delta,
      'AI-approved: ' || (v_approval.arguments->>'reason')
    );
    v_result := jsonb_build_object(
      'variant_id',v_variant_id,'location_id',v_location_id,
      'delta',v_delta,'quantity_on_hand',v_new_on_hand
    );

  elsif v_approval.tool_key = 'product_status_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_status := v_approval.arguments->>'status';
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_status'
      and v_product.status <> v_approval.arguments->>'expected_status' then
      raise exception 'Product status changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.product_id=v_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Product has no variant to update' using errcode = '23503'; end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_status,v_variant.sku,v_variant.price_minor
    );
    v_result := jsonb_build_object('product_id',v_product_id,'previous_status',v_product.status,'status',v_status);

  elsif v_approval.tool_key = 'product_create' then
    v_created_product_id := public.create_commerce_product(
      p_workspace_id,
      v_approval.arguments->>'title',
      v_approval.arguments->>'description',
      v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint,
      (v_approval.arguments->>'initial_stock')::integer,
      (v_approval.arguments->>'location_id')::uuid
    );
    select * into v_product
    from public.commerce_products p
    where p.id=v_created_product_id and p.workspace_id=p_workspace_id
    for update;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.product_id=v_created_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Created product variant could not be verified' using errcode = '23503'; end if;

    -- The existing create RPC produces an active record. Apply the merchant's
    -- approved target status in this same transaction so draft stays private.
    if v_approval.arguments->>'status' <> v_product.status then
      perform public.update_commerce_product(
        p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
        v_approval.arguments->>'status',v_variant.sku,v_variant.price_minor
      );
    end if;
    v_result := jsonb_build_object(
      'product_id',v_created_product_id,'variant_id',v_variant.id,
      'title',v_approval.arguments->>'title','status',v_approval.arguments->>'status',
      'price_minor',v_variant.price_minor,
      'initial_stock',(v_approval.arguments->>'initial_stock')::integer,
      'location_id',v_approval.arguments->>'location_id'
    );

  elsif v_approval.tool_key = 'product_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from v_approval.arguments->>'expected_title'
      or v_product.description is distinct from v_approval.arguments->>'expected_description'
      or v_product.status is distinct from v_approval.arguments->>'expected_status'
      or v_variant.sku is distinct from v_approval.arguments->>'expected_sku'
      or v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant changed after this proposal; review a fresh snapshot' using errcode = '23514';
    end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product_id,v_variant_id,
      v_approval.arguments->>'title',v_approval.arguments->>'description',
      v_approval.arguments->>'status',v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint
    );
    v_result := jsonb_build_object(
      'product_id',v_product_id,'variant_id',v_variant_id,
      'previous_title',v_product.title,'title',v_approval.arguments->>'title',
      'previous_status',v_product.status,'status',v_approval.arguments->>'status',
      'previous_sku',v_variant.sku,'sku',v_approval.arguments->>'sku',
      'previous_price_minor',v_variant.price_minor,'price_minor',(v_approval.arguments->>'price_minor')::bigint
    );

  elsif v_approval.tool_key = 'inventory_reorder_rule_upsert' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_expected_rule := v_approval.arguments->'expected_rule';
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      p_workspace_id::text || ':' || v_variant_id::text || ':' || v_location_id::text || ':reorder-rule', 0
    ));
    select * into v_rule from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id
    for update;
    if v_expected_rule = 'null'::jsonb then
      if found then raise exception 'A reorder rule was added after this proposal; review the current rule' using errcode = '23514'; end if;
    elsif not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean then
      raise exception 'The reorder rule changed after this proposal; review the current rule' using errcode = '23514';
    end if;
    v_rule_id := public.upsert_commerce_inventory_reorder_rule(
      p_workspace_id,v_location_id,v_variant_id,
      (v_approval.arguments->>'reorder_point')::integer,
      (v_approval.arguments->>'target_quantity')::integer,
      (v_approval.arguments->>'lead_time_days')::integer,
      v_approval.arguments->>'preferred_supplier_name',
      (v_approval.arguments->>'is_active')::boolean
    );
    v_result := jsonb_build_object(
      'rule_id',v_rule_id,'variant_id',v_variant_id,'location_id',v_location_id,
      'reorder_point',(v_approval.arguments->>'reorder_point')::integer,
      'target_quantity',(v_approval.arguments->>'target_quantity')::integer,
      'lead_time_days',(v_approval.arguments->>'lead_time_days')::integer,
      'preferred_supplier_name',v_approval.arguments->'preferred_supplier_name',
      'is_active',(v_approval.arguments->>'is_active')::boolean
    );

  else
    raise exception 'Unsupported approved tool' using errcode = '22023';
  end if;

  update public.commerce_ai_action_approvals
  set status = 'approved', decided_by = v_actor, decided_at = now(), executed_at = now(), result = v_result
  where id = p_approval_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'ai_action.approved_and_executed','ai_action_approval',p_approval_id,
    jsonb_build_object('tool_key',v_approval.tool_key,'requester_id',v_approval.requested_by,'result',v_result));

  return jsonb_build_object('status','approved','result',v_result);
end;
$$;
revoke all on function commerce_private.decide_commerce_ai_action_approval_internal(uuid,uuid,text)
  from public, anon, authenticated, service_role;

create or replace function public.request_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_tool_key text,
  p_arguments jsonb,
  p_rationale text,
  p_idempotency_key text
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select commerce_private.request_commerce_ai_action_approval_internal(
    p_workspace_id,p_tool_key,p_arguments,p_rationale,p_idempotency_key
  );
$$;
revoke all on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) from public, anon;
grant execute on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) to authenticated;

create or replace function public.decide_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select commerce_private.decide_commerce_ai_action_approval_internal(
    p_workspace_id,p_approval_id,p_decision
  );
$$;
revoke all on function public.decide_commerce_ai_action_approval(uuid,uuid,text) from public, anon;
grant execute on function public.decide_commerce_ai_action_approval(uuid,uuid,text) to authenticated;

      or char_length(coalesce(p_arguments->>'reason','')) not between 10 and 240
      or (p_arguments ? 'expected_price_minor' and (
        not (p_arguments ?& array['variant_id','expected_price_minor','price_minor','reason'])
        or coalesce(p_arguments->>'expected_price_minor','') !~ '^[0-9]{1,12} '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid variant price proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Variant not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Variant price snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_price_minor'
      and (p_arguments->>'expected_price_minor')::bigint = (p_arguments->>'price_minor')::bigint then
      raise exception 'Proposed price must differ from the current price' using errcode = '22023';
    end if;

  elsif p_tool_key = 'inventory_adjustment' then
    if (select count(*) from jsonb_object_keys(p_arguments)) not in (4,5)
      or not (p_arguments ?& array['variant_id','location_id','delta','reason'])
      or (p_arguments ? 'expected_quantity_on_hand' and not (p_arguments ?& array['variant_id','location_id','expected_quantity_on_hand','delta','reason']))
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid inventory adjustment proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if (p_arguments->>'delta')::integer = 0
      or abs((p_arguments->>'delta')::integer) > 100000
      or ((p_arguments ? 'expected_quantity_on_hand')
        and (p_arguments->>'expected_quantity_on_hand')::bigint + (p_arguments->>'delta')::bigint < 0) then
      raise exception 'Inventory adjustment is outside the permitted range' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id = v_variant_id and pv.workspace_id = p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations il where il.id = v_location_id and il.workspace_id = p_workspace_id) then
      raise exception 'Inventory variant or location not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_quantity_on_hand' then
      select * into v_inventory from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id;
      if not found or v_inventory.quantity_on_hand <> (p_arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'The inventory snapshot is no longer current; refresh the proposal' using errcode = '23514';
      end if;
    end if;

  elsif p_tool_key = 'product_status_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) not in (2,3)
      or not (p_arguments ?& array['product_id','status'])
      or (p_arguments ? 'expected_status' and not (p_arguments ?& array['product_id','expected_status','status']))
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid product status proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Product not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_status' and v_product.status <> p_arguments->>'expected_status' then
      raise exception 'Product status snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_status'
      and (p_arguments->>'expected_status')=(p_arguments->>'status') then
      raise exception 'Proposed product status must differ from the current status' using errcode = '22023';
    end if;

  elsif p_tool_key = 'product_create' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 7
      or not (p_arguments ?& array['title','description','sku','price_minor','initial_stock','location_id','status'])
      or coalesce(p_arguments->>'status','') not in ('draft','active')
      or coalesce(p_arguments->>'title','') !~ '^.{2,200}($)'
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 2000)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'initial_stock','') !~ '^[0-9]{1,6}$'
      or (p_arguments->>'initial_stock')::integer > 100000
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid new product proposal' using errcode = '22023';
    end if;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id) then
      raise exception 'Product inventory location not found in this workspace' using errcode = '23503';
    end if;

  elsif p_tool_key = 'product_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 12
      or not (p_arguments ?& array['product_id','variant_id','expected_title','expected_description','expected_status','expected_sku','expected_price_minor','title','description','status','sku','price_minor'])
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'expected_title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'expected_status','') not in ('draft','active','archived')
      or coalesce(p_arguments->>'status','') not in ('draft','active','archived')
      or (p_arguments->'expected_description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_description','')) > 5000)
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 5000)
      or (p_arguments->'expected_sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_sku','')) > 80)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'expected_price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$' then
      raise exception 'Invalid full product update proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then raise exception 'Product not found in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id;
    if not found then raise exception 'Product variant not found in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from p_arguments->>'expected_title'
      or v_product.description is distinct from p_arguments->>'expected_description'
      or v_product.status is distinct from p_arguments->>'expected_status'
      or v_variant.sku is distinct from p_arguments->>'expected_sku'
      or v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;

  elsif p_tool_key = 'inventory_reorder_rule_upsert' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 8
      or not (p_arguments ?& array['variant_id','location_id','reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active','expected_rule'])
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(p_arguments->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or (p_arguments->>'target_quantity')::bigint <= (p_arguments->>'reorder_point')::bigint
      or coalesce(p_arguments->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (p_arguments->>'lead_time_days')::integer > 365
      or (p_arguments->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'preferred_supplier_name','')) > 160)
      or coalesce(p_arguments->>'is_active','') not in ('true','false')
      or not (p_arguments ? 'expected_rule') then
      raise exception 'Invalid inventory reorder rule proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    v_expected_rule := p_arguments->'expected_rule';
    if v_expected_rule <> 'null'::jsonb and (
      jsonb_typeof(v_expected_rule) <> 'object'
      or (select count(*) from jsonb_object_keys(v_expected_rule)) <> 5
      or not (v_expected_rule ?& array['reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active'])
      or coalesce(v_expected_rule->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (v_expected_rule->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(v_expected_rule->>'preferred_supplier_name','')) > 160)
      or coalesce(v_expected_rule->>'is_active','') not in ('true','false')
    ) then
      raise exception 'Invalid expected replenishment rule snapshot' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id=v_variant_id and pv.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_levels il where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id and il.location_id=v_location_id) then
      raise exception 'Replenishment rule product/location has no inventory row in this workspace' using errcode = '23503';
    end if;
    select * into v_rule
    from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id;
    if v_expected_rule = 'null'::jsonb and found then
      raise exception 'A replenishment rule was created after this proposal; refresh it' using errcode = '23514';
    elsif v_expected_rule <> 'null'::jsonb and (
      not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean
    ) then
      raise exception 'The replenishment rule changed after this proposal; refresh it' using errcode = '23514';
    end if;
  end if;

  select a.id into v_id
  from public.commerce_ai_action_approvals a
  where a.workspace_id = p_workspace_id and a.idempotency_key = p_idempotency_key;
  if found then
    if not exists (
      select 1 from public.commerce_ai_action_approvals a
      where a.id = v_id and a.requested_by = v_actor
        and a.tool_key = p_tool_key and a.arguments = p_arguments
    ) then
      raise exception 'Idempotency key was already used for a different proposal' using errcode = '23505';
    end if;
    return v_id;
  end if;

  insert into public.commerce_ai_action_approvals(
    workspace_id, requested_by, tool_key, arguments, rationale, idempotency_key
  ) values (
    p_workspace_id, v_actor, p_tool_key, p_arguments, btrim(p_rationale), p_idempotency_key
  ) returning id into v_id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  ) values (
    p_workspace_id, v_actor, 'ai_action.proposed', 'ai_action_approval', v_id,
    jsonb_build_object('tool_key', p_tool_key, 'requester_role', v_role)
  );

  return v_id;
end;
$$;
revoke all on function commerce_private.request_commerce_ai_action_approval_internal(uuid,text,jsonb,text,text)
  from public, anon, authenticated, service_role;

create or replace function commerce_private.decide_commerce_ai_action_approval_internal(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_approval public.commerce_ai_action_approvals%rowtype;
  v_result jsonb;
  v_new_on_hand integer;
  v_variant_id uuid;
  v_location_id uuid;
  v_product_id uuid;
  v_price_minor bigint;
  v_delta integer;
  v_status text;
  v_product public.commerce_products%rowtype;
  v_variant public.commerce_product_variants%rowtype;
  v_rule public.commerce_inventory_reorder_rules%rowtype;
  v_expected_rule jsonb;
  v_rule_id uuid;
  v_created_product_id uuid;
  v_created_variant_id uuid;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin']::text[]
  ) then
    raise exception 'Only another workspace owner or admin can approve AI actions' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'Decision must be approve or reject' using errcode = '22023';
  end if;

  select * into v_approval
  from public.commerce_ai_action_approvals a
  where a.id = p_approval_id and a.workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'AI approval not found' using errcode = 'P0002'; end if;
  if v_approval.status <> 'pending' then
    raise exception 'This AI approval has already been decided' using errcode = '23514';
  end if;
  if v_approval.expires_at <= now() then
    update public.commerce_ai_action_approvals
    set status = 'expired', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.expired','ai_action_approval',p_approval_id,'{}'::jsonb);
    return jsonb_build_object('status','expired');
  end if;
  if v_approval.requested_by = v_actor then
    raise exception 'The requester cannot approve their own AI action' using errcode = '42501';
  end if;

  if p_decision = 'reject' then
    update public.commerce_ai_action_approvals
    set status = 'rejected', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.rejected','ai_action_approval',p_approval_id,
      jsonb_build_object('tool_key',v_approval.tool_key));
    return jsonb_build_object('status','rejected');
  end if;

  if v_approval.tool_key = 'variant_price_update' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_price_minor := (v_approval.arguments->>'price_minor')::bigint;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id
    for update;
    if not found then raise exception 'Variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'The variant price changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_product from public.commerce_products p
    where p.id=v_variant.product_id and p.workspace_id=p_workspace_id for update;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_product.status,v_variant.sku,v_price_minor
    );
    v_result := jsonb_build_object(
      'product_id',v_product.id,'variant_id',v_variant_id,
      'previous_price_minor',v_variant.price_minor,'price_minor',v_price_minor
    );

  elsif v_approval.tool_key = 'inventory_adjustment' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_delta := (v_approval.arguments->>'delta')::integer;
    if v_approval.arguments ? 'expected_quantity_on_hand' then
      select il.quantity_on_hand into v_new_on_hand
      from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id for update;
      if not found or v_new_on_hand <> (v_approval.arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'Stock changed after this proposal; recount and prepare a new action' using errcode = '23514';
      end if;
    end if;
    v_new_on_hand := commerce_private.adjust_commerce_inventory_internal(
      p_workspace_id, v_variant_id, v_location_id, v_delta,
      'AI-approved: ' || (v_approval.arguments->>'reason')
    );
    v_result := jsonb_build_object(
      'variant_id',v_variant_id,'location_id',v_location_id,
      'delta',v_delta,'quantity_on_hand',v_new_on_hand
    );

  elsif v_approval.tool_key = 'product_status_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_status := v_approval.arguments->>'status';
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_status'
      and v_product.status <> v_approval.arguments->>'expected_status' then
      raise exception 'Product status changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.product_id=v_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Product has no variant to update' using errcode = '23503'; end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_status,v_variant.sku,v_variant.price_minor
    );
    v_result := jsonb_build_object('product_id',v_product_id,'previous_status',v_product.status,'status',v_status);

  elsif v_approval.tool_key = 'product_create' then
    v_created_product_id := public.create_commerce_product(
      p_workspace_id,
      v_approval.arguments->>'title',
      v_approval.arguments->>'description',
      v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint,
      (v_approval.arguments->>'initial_stock')::integer,
      (v_approval.arguments->>'location_id')::uuid
    );
    select * into v_product
    from public.commerce_products p
    where p.id=v_created_product_id and p.workspace_id=p_workspace_id
    for update;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.product_id=v_created_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Created product variant could not be verified' using errcode = '23503'; end if;

    -- The existing create RPC produces an active record. Apply the merchant's
    -- approved target status in this same transaction so draft stays private.
    if v_approval.arguments->>'status' <> v_product.status then
      perform public.update_commerce_product(
        p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
        v_approval.arguments->>'status',v_variant.sku,v_variant.price_minor
      );
    end if;
    v_result := jsonb_build_object(
      'product_id',v_created_product_id,'variant_id',v_variant.id,
      'title',v_approval.arguments->>'title','status',v_approval.arguments->>'status',
      'price_minor',v_variant.price_minor,
      'initial_stock',(v_approval.arguments->>'initial_stock')::integer,
      'location_id',v_approval.arguments->>'location_id'
    );

  elsif v_approval.tool_key = 'product_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from v_approval.arguments->>'expected_title'
      or v_product.description is distinct from v_approval.arguments->>'expected_description'
      or v_product.status is distinct from v_approval.arguments->>'expected_status'
      or v_variant.sku is distinct from v_approval.arguments->>'expected_sku'
      or v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant changed after this proposal; review a fresh snapshot' using errcode = '23514';
    end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product_id,v_variant_id,
      v_approval.arguments->>'title',v_approval.arguments->>'description',
      v_approval.arguments->>'status',v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint
    );
    v_result := jsonb_build_object(
      'product_id',v_product_id,'variant_id',v_variant_id,
      'previous_title',v_product.title,'title',v_approval.arguments->>'title',
      'previous_status',v_product.status,'status',v_approval.arguments->>'status',
      'previous_sku',v_variant.sku,'sku',v_approval.arguments->>'sku',
      'previous_price_minor',v_variant.price_minor,'price_minor',(v_approval.arguments->>'price_minor')::bigint
    );

  elsif v_approval.tool_key = 'inventory_reorder_rule_upsert' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_expected_rule := v_approval.arguments->'expected_rule';
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      p_workspace_id::text || ':' || v_variant_id::text || ':' || v_location_id::text || ':reorder-rule', 0
    ));
    select * into v_rule from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id
    for update;
    if v_expected_rule = 'null'::jsonb then
      if found then raise exception 'A reorder rule was added after this proposal; review the current rule' using errcode = '23514'; end if;
    elsif not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean then
      raise exception 'The reorder rule changed after this proposal; review the current rule' using errcode = '23514';
    end if;
    v_rule_id := public.upsert_commerce_inventory_reorder_rule(
      p_workspace_id,v_location_id,v_variant_id,
      (v_approval.arguments->>'reorder_point')::integer,
      (v_approval.arguments->>'target_quantity')::integer,
      (v_approval.arguments->>'lead_time_days')::integer,
      v_approval.arguments->>'preferred_supplier_name',
      (v_approval.arguments->>'is_active')::boolean
    );
    v_result := jsonb_build_object(
      'rule_id',v_rule_id,'variant_id',v_variant_id,'location_id',v_location_id,
      'reorder_point',(v_approval.arguments->>'reorder_point')::integer,
      'target_quantity',(v_approval.arguments->>'target_quantity')::integer,
      'lead_time_days',(v_approval.arguments->>'lead_time_days')::integer,
      'preferred_supplier_name',v_approval.arguments->'preferred_supplier_name',
      'is_active',(v_approval.arguments->>'is_active')::boolean
    );

  else
    raise exception 'Unsupported approved tool' using errcode = '22023';
  end if;

  update public.commerce_ai_action_approvals
  set status = 'approved', decided_by = v_actor, decided_at = now(), executed_at = now(), result = v_result
  where id = p_approval_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'ai_action.approved_and_executed','ai_action_approval',p_approval_id,
    jsonb_build_object('tool_key',v_approval.tool_key,'requester_id',v_approval.requested_by,'result',v_result));

  return jsonb_build_object('status','approved','result',v_result);
end;
$$;
revoke all on function commerce_private.decide_commerce_ai_action_approval_internal(uuid,uuid,text)
  from public, anon, authenticated, service_role;

create or replace function public.request_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_tool_key text,
  p_arguments jsonb,
  p_rationale text,
  p_idempotency_key text
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select commerce_private.request_commerce_ai_action_approval_internal(
    p_workspace_id,p_tool_key,p_arguments,p_rationale,p_idempotency_key
  );
$$;
revoke all on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) from public, anon;
grant execute on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) to authenticated;

create or replace function public.decide_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select commerce_private.decide_commerce_ai_action_approval_internal(
    p_workspace_id,p_approval_id,p_decision
  );
$$;
revoke all on function public.decide_commerce_ai_action_approval(uuid,uuid,text) from public, anon;
grant execute on function public.decide_commerce_ai_action_approval(uuid,uuid,text) to authenticated;

      ))
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid variant price proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Variant not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Variant price snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_price_minor'
      and (p_arguments->>'expected_price_minor')::bigint = (p_arguments->>'price_minor')::bigint then
      raise exception 'Proposed price must differ from the current price' using errcode = '22023';
    end if;

  elsif p_tool_key = 'inventory_adjustment' then
    if (select count(*) from jsonb_object_keys(p_arguments)) not in (4,5)
      or not (p_arguments ?& array['variant_id','location_id','delta','reason'])
      or (p_arguments ? 'expected_quantity_on_hand' and not (p_arguments ?& array['variant_id','location_id','expected_quantity_on_hand','delta','reason']))
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid inventory adjustment proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if (p_arguments->>'delta')::integer = 0
      or abs((p_arguments->>'delta')::integer) > 100000
      or ((p_arguments ? 'expected_quantity_on_hand')
        and (p_arguments->>'expected_quantity_on_hand')::bigint + (p_arguments->>'delta')::bigint < 0) then
      raise exception 'Inventory adjustment is outside the permitted range' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id = v_variant_id and pv.workspace_id = p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations il where il.id = v_location_id and il.workspace_id = p_workspace_id) then
      raise exception 'Inventory variant or location not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_quantity_on_hand' then
      select * into v_inventory from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id;
      if not found or v_inventory.quantity_on_hand <> (p_arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'The inventory snapshot is no longer current; refresh the proposal' using errcode = '23514';
      end if;
    end if;

  elsif p_tool_key = 'product_status_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) not in (2,3)
      or not (p_arguments ?& array['product_id','status'])
      or (p_arguments ? 'expected_status' and not (p_arguments ?& array['product_id','expected_status','status']))
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid product status proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Product not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_status' and v_product.status <> p_arguments->>'expected_status' then
      raise exception 'Product status snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_status'
      and (p_arguments->>'expected_status')=(p_arguments->>'status') then
      raise exception 'Proposed product status must differ from the current status' using errcode = '22023';
    end if;

  elsif p_tool_key = 'product_create' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 7
      or not (p_arguments ?& array['title','description','sku','price_minor','initial_stock','location_id','status'])
      or coalesce(p_arguments->>'status','') not in ('draft','active')
      or coalesce(p_arguments->>'title','') !~ '^.{2,200}($)'
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 2000)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'initial_stock','') !~ '^[0-9]{1,6}$'
      or (p_arguments->>'initial_stock')::integer > 100000
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid new product proposal' using errcode = '22023';
    end if;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id) then
      raise exception 'Product inventory location not found in this workspace' using errcode = '23503';
    end if;

  elsif p_tool_key = 'product_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 12
      or not (p_arguments ?& array['product_id','variant_id','expected_title','expected_description','expected_status','expected_sku','expected_price_minor','title','description','status','sku','price_minor'])
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'expected_title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'expected_status','') not in ('draft','active','archived')
      or coalesce(p_arguments->>'status','') not in ('draft','active','archived')
      or (p_arguments->'expected_description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_description','')) > 5000)
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 5000)
      or (p_arguments->'expected_sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_sku','')) > 80)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'expected_price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$' then
      raise exception 'Invalid full product update proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then raise exception 'Product not found in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id;
    if not found then raise exception 'Product variant not found in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from p_arguments->>'expected_title'
      or v_product.description is distinct from p_arguments->>'expected_description'
      or v_product.status is distinct from p_arguments->>'expected_status'
      or v_variant.sku is distinct from p_arguments->>'expected_sku'
      or v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;

  elsif p_tool_key = 'inventory_reorder_rule_upsert' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 8
      or not (p_arguments ?& array['variant_id','location_id','reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active','expected_rule'])
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(p_arguments->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or (p_arguments->>'target_quantity')::bigint <= (p_arguments->>'reorder_point')::bigint
      or coalesce(p_arguments->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (p_arguments->>'lead_time_days')::integer > 365
      or (p_arguments->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'preferred_supplier_name','')) > 160)
      or coalesce(p_arguments->>'is_active','') not in ('true','false')
      or not (p_arguments ? 'expected_rule') then
      raise exception 'Invalid inventory reorder rule proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    v_expected_rule := p_arguments->'expected_rule';
    if v_expected_rule <> 'null'::jsonb and (
      jsonb_typeof(v_expected_rule) <> 'object'
      or (select count(*) from jsonb_object_keys(v_expected_rule)) <> 5
      or not (v_expected_rule ?& array['reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active'])
      or coalesce(v_expected_rule->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (v_expected_rule->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(v_expected_rule->>'preferred_supplier_name','')) > 160)
      or coalesce(v_expected_rule->>'is_active','') not in ('true','false')
    ) then
      raise exception 'Invalid expected replenishment rule snapshot' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id=v_variant_id and pv.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_levels il where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id and il.location_id=v_location_id) then
      raise exception 'Replenishment rule product/location has no inventory row in this workspace' using errcode = '23503';
    end if;
    select * into v_rule
    from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id;
    if v_expected_rule = 'null'::jsonb and found then
      raise exception 'A replenishment rule was created after this proposal; refresh it' using errcode = '23514';
    elsif v_expected_rule <> 'null'::jsonb and (
      not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean
    ) then
      raise exception 'The replenishment rule changed after this proposal; refresh it' using errcode = '23514';
    end if;
  end if;

  select a.id into v_id
  from public.commerce_ai_action_approvals a
  where a.workspace_id = p_workspace_id and a.idempotency_key = p_idempotency_key;
  if found then
    if not exists (
      select 1 from public.commerce_ai_action_approvals a
      where a.id = v_id and a.requested_by = v_actor
        and a.tool_key = p_tool_key and a.arguments = p_arguments
    ) then
      raise exception 'Idempotency key was already used for a different proposal' using errcode = '23505';
    end if;
    return v_id;
  end if;

  insert into public.commerce_ai_action_approvals(
    workspace_id, requested_by, tool_key, arguments, rationale, idempotency_key
  ) values (
    p_workspace_id, v_actor, p_tool_key, p_arguments, btrim(p_rationale), p_idempotency_key
  ) returning id into v_id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  ) values (
    p_workspace_id, v_actor, 'ai_action.proposed', 'ai_action_approval', v_id,
    jsonb_build_object('tool_key', p_tool_key, 'requester_role', v_role)
  );

  return v_id;
end;
$$;
revoke all on function commerce_private.request_commerce_ai_action_approval_internal(uuid,text,jsonb,text,text)
  from public, anon, authenticated, service_role;

create or replace function commerce_private.decide_commerce_ai_action_approval_internal(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_approval public.commerce_ai_action_approvals%rowtype;
  v_result jsonb;
  v_new_on_hand integer;
  v_variant_id uuid;
  v_location_id uuid;
  v_product_id uuid;
  v_price_minor bigint;
  v_delta integer;
  v_status text;
  v_product public.commerce_products%rowtype;
  v_variant public.commerce_product_variants%rowtype;
  v_rule public.commerce_inventory_reorder_rules%rowtype;
  v_expected_rule jsonb;
  v_rule_id uuid;
  v_created_product_id uuid;
  v_created_variant_id uuid;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin']::text[]
  ) then
    raise exception 'Only another workspace owner or admin can approve AI actions' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'Decision must be approve or reject' using errcode = '22023';
  end if;

  select * into v_approval
  from public.commerce_ai_action_approvals a
  where a.id = p_approval_id and a.workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'AI approval not found' using errcode = 'P0002'; end if;
  if v_approval.status <> 'pending' then
    raise exception 'This AI approval has already been decided' using errcode = '23514';
  end if;
  if v_approval.expires_at <= now() then
    update public.commerce_ai_action_approvals
    set status = 'expired', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.expired','ai_action_approval',p_approval_id,'{}'::jsonb);
    return jsonb_build_object('status','expired');
  end if;
  if v_approval.requested_by = v_actor then
    raise exception 'The requester cannot approve their own AI action' using errcode = '42501';
  end if;

  if p_decision = 'reject' then
    update public.commerce_ai_action_approvals
    set status = 'rejected', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.rejected','ai_action_approval',p_approval_id,
      jsonb_build_object('tool_key',v_approval.tool_key));
    return jsonb_build_object('status','rejected');
  end if;

  if v_approval.tool_key = 'variant_price_update' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_price_minor := (v_approval.arguments->>'price_minor')::bigint;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id
    for update;
    if not found then raise exception 'Variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'The variant price changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_product from public.commerce_products p
    where p.id=v_variant.product_id and p.workspace_id=p_workspace_id for update;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_product.status,v_variant.sku,v_price_minor
    );
    v_result := jsonb_build_object(
      'product_id',v_product.id,'variant_id',v_variant_id,
      'previous_price_minor',v_variant.price_minor,'price_minor',v_price_minor
    );

  elsif v_approval.tool_key = 'inventory_adjustment' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_delta := (v_approval.arguments->>'delta')::integer;
    if v_approval.arguments ? 'expected_quantity_on_hand' then
      select il.quantity_on_hand into v_new_on_hand
      from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id for update;
      if not found or v_new_on_hand <> (v_approval.arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'Stock changed after this proposal; recount and prepare a new action' using errcode = '23514';
      end if;
    end if;
    v_new_on_hand := commerce_private.adjust_commerce_inventory_internal(
      p_workspace_id, v_variant_id, v_location_id, v_delta,
      'AI-approved: ' || (v_approval.arguments->>'reason')
    );
    v_result := jsonb_build_object(
      'variant_id',v_variant_id,'location_id',v_location_id,
      'delta',v_delta,'quantity_on_hand',v_new_on_hand
    );

  elsif v_approval.tool_key = 'product_status_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_status := v_approval.arguments->>'status';
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_status'
      and v_product.status <> v_approval.arguments->>'expected_status' then
      raise exception 'Product status changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.product_id=v_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Product has no variant to update' using errcode = '23503'; end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_status,v_variant.sku,v_variant.price_minor
    );
    v_result := jsonb_build_object('product_id',v_product_id,'previous_status',v_product.status,'status',v_status);

  elsif v_approval.tool_key = 'product_create' then
    v_created_product_id := public.create_commerce_product(
      p_workspace_id,
      v_approval.arguments->>'title',
      v_approval.arguments->>'description',
      v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint,
      (v_approval.arguments->>'initial_stock')::integer,
      (v_approval.arguments->>'location_id')::uuid
    );
    select * into v_product
    from public.commerce_products p
    where p.id=v_created_product_id and p.workspace_id=p_workspace_id
    for update;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.product_id=v_created_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Created product variant could not be verified' using errcode = '23503'; end if;

    -- The existing create RPC produces an active record. Apply the merchant's
    -- approved target status in this same transaction so draft stays private.
    if v_approval.arguments->>'status' <> v_product.status then
      perform public.update_commerce_product(
        p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
        v_approval.arguments->>'status',v_variant.sku,v_variant.price_minor
      );
    end if;
    v_result := jsonb_build_object(
      'product_id',v_created_product_id,'variant_id',v_variant.id,
      'title',v_approval.arguments->>'title','status',v_approval.arguments->>'status',
      'price_minor',v_variant.price_minor,
      'initial_stock',(v_approval.arguments->>'initial_stock')::integer,
      'location_id',v_approval.arguments->>'location_id'
    );

  elsif v_approval.tool_key = 'product_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from v_approval.arguments->>'expected_title'
      or v_product.description is distinct from v_approval.arguments->>'expected_description'
      or v_product.status is distinct from v_approval.arguments->>'expected_status'
      or v_variant.sku is distinct from v_approval.arguments->>'expected_sku'
      or v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant changed after this proposal; review a fresh snapshot' using errcode = '23514';
    end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product_id,v_variant_id,
      v_approval.arguments->>'title',v_approval.arguments->>'description',
      v_approval.arguments->>'status',v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint
    );
    v_result := jsonb_build_object(
      'product_id',v_product_id,'variant_id',v_variant_id,
      'previous_title',v_product.title,'title',v_approval.arguments->>'title',
      'previous_status',v_product.status,'status',v_approval.arguments->>'status',
      'previous_sku',v_variant.sku,'sku',v_approval.arguments->>'sku',
      'previous_price_minor',v_variant.price_minor,'price_minor',(v_approval.arguments->>'price_minor')::bigint
    );

  elsif v_approval.tool_key = 'inventory_reorder_rule_upsert' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_expected_rule := v_approval.arguments->'expected_rule';
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      p_workspace_id::text || ':' || v_variant_id::text || ':' || v_location_id::text || ':reorder-rule', 0
    ));
    select * into v_rule from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id
    for update;
    if v_expected_rule = 'null'::jsonb then
      if found then raise exception 'A reorder rule was added after this proposal; review the current rule' using errcode = '23514'; end if;
    elsif not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean then
      raise exception 'The reorder rule changed after this proposal; review the current rule' using errcode = '23514';
    end if;
    v_rule_id := public.upsert_commerce_inventory_reorder_rule(
      p_workspace_id,v_location_id,v_variant_id,
      (v_approval.arguments->>'reorder_point')::integer,
      (v_approval.arguments->>'target_quantity')::integer,
      (v_approval.arguments->>'lead_time_days')::integer,
      v_approval.arguments->>'preferred_supplier_name',
      (v_approval.arguments->>'is_active')::boolean
    );
    v_result := jsonb_build_object(
      'rule_id',v_rule_id,'variant_id',v_variant_id,'location_id',v_location_id,
      'reorder_point',(v_approval.arguments->>'reorder_point')::integer,
      'target_quantity',(v_approval.arguments->>'target_quantity')::integer,
      'lead_time_days',(v_approval.arguments->>'lead_time_days')::integer,
      'preferred_supplier_name',v_approval.arguments->'preferred_supplier_name',
      'is_active',(v_approval.arguments->>'is_active')::boolean
    );

  else
    raise exception 'Unsupported approved tool' using errcode = '22023';
  end if;

  update public.commerce_ai_action_approvals
  set status = 'approved', decided_by = v_actor, decided_at = now(), executed_at = now(), result = v_result
  where id = p_approval_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'ai_action.approved_and_executed','ai_action_approval',p_approval_id,
    jsonb_build_object('tool_key',v_approval.tool_key,'requester_id',v_approval.requested_by,'result',v_result));

  return jsonb_build_object('status','approved','result',v_result);
end;
$$;
revoke all on function commerce_private.decide_commerce_ai_action_approval_internal(uuid,uuid,text)
  from public, anon, authenticated, service_role;

create or replace function public.request_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_tool_key text,
  p_arguments jsonb,
  p_rationale text,
  p_idempotency_key text
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select commerce_private.request_commerce_ai_action_approval_internal(
    p_workspace_id,p_tool_key,p_arguments,p_rationale,p_idempotency_key
  );
$$;
revoke all on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) from public, anon;
grant execute on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) to authenticated;

create or replace function public.decide_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select commerce_private.decide_commerce_ai_action_approval_internal(
    p_workspace_id,p_approval_id,p_decision
  );
$$;
revoke all on function public.decide_commerce_ai_action_approval(uuid,uuid,text) from public, anon;
grant execute on function public.decide_commerce_ai_action_approval(uuid,uuid,text) to authenticated;

      ))
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid inventory adjustment proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if (p_arguments->>'delta')::integer = 0
      or abs((p_arguments->>'delta')::integer) > 100000
      or ((p_arguments ? 'expected_quantity_on_hand')
        and (p_arguments->>'expected_quantity_on_hand')::bigint + (p_arguments->>'delta')::bigint < 0) then
      raise exception 'Inventory adjustment is outside the permitted range' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id = v_variant_id and pv.workspace_id = p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations il where il.id = v_location_id and il.workspace_id = p_workspace_id) then
      raise exception 'Inventory variant or location not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_quantity_on_hand' then
      select * into v_inventory from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id;
      if not found or v_inventory.quantity_on_hand <> (p_arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'The inventory snapshot is no longer current; refresh the proposal' using errcode = '23514';
      end if;
    end if;

  elsif p_tool_key = 'product_status_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) not in (2,3)
      or not (p_arguments ?& array['product_id','status'])
      or (p_arguments ? 'expected_status' and not (p_arguments ?& array['product_id','expected_status','status']))
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid product status proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Product not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_status' and v_product.status <> p_arguments->>'expected_status' then
      raise exception 'Product status snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_status'
      and (p_arguments->>'expected_status')=(p_arguments->>'status') then
      raise exception 'Proposed product status must differ from the current status' using errcode = '22023';
    end if;

  elsif p_tool_key = 'product_create' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 7
      or not (p_arguments ?& array['title','description','sku','price_minor','initial_stock','location_id','status'])
      or coalesce(p_arguments->>'status','') not in ('draft','active')
      or coalesce(p_arguments->>'title','') !~ '^.{2,200}($)'
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 2000)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'initial_stock','') !~ '^[0-9]{1,6}$'
      or (p_arguments->>'initial_stock')::integer > 100000
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid new product proposal' using errcode = '22023';
    end if;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id) then
      raise exception 'Product inventory location not found in this workspace' using errcode = '23503';
    end if;

  elsif p_tool_key = 'product_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 12
      or not (p_arguments ?& array['product_id','variant_id','expected_title','expected_description','expected_status','expected_sku','expected_price_minor','title','description','status','sku','price_minor'])
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'expected_title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'expected_status','') not in ('draft','active','archived')
      or coalesce(p_arguments->>'status','') not in ('draft','active','archived')
      or (p_arguments->'expected_description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_description','')) > 5000)
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 5000)
      or (p_arguments->'expected_sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_sku','')) > 80)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'expected_price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$' then
      raise exception 'Invalid full product update proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then raise exception 'Product not found in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id;
    if not found then raise exception 'Product variant not found in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from p_arguments->>'expected_title'
      or v_product.description is distinct from p_arguments->>'expected_description'
      or v_product.status is distinct from p_arguments->>'expected_status'
      or v_variant.sku is distinct from p_arguments->>'expected_sku'
      or v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;

  elsif p_tool_key = 'inventory_reorder_rule_upsert' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 8
      or not (p_arguments ?& array['variant_id','location_id','reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active','expected_rule'])
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(p_arguments->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or (p_arguments->>'target_quantity')::bigint <= (p_arguments->>'reorder_point')::bigint
      or coalesce(p_arguments->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (p_arguments->>'lead_time_days')::integer > 365
      or (p_arguments->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'preferred_supplier_name','')) > 160)
      or coalesce(p_arguments->>'is_active','') not in ('true','false')
      or not (p_arguments ? 'expected_rule') then
      raise exception 'Invalid inventory reorder rule proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    v_expected_rule := p_arguments->'expected_rule';
    if v_expected_rule <> 'null'::jsonb and (
      jsonb_typeof(v_expected_rule) <> 'object'
      or (select count(*) from jsonb_object_keys(v_expected_rule)) <> 5
      or not (v_expected_rule ?& array['reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active'])
      or coalesce(v_expected_rule->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (v_expected_rule->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(v_expected_rule->>'preferred_supplier_name','')) > 160)
      or coalesce(v_expected_rule->>'is_active','') not in ('true','false')
    ) then
      raise exception 'Invalid expected replenishment rule snapshot' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id=v_variant_id and pv.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_levels il where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id and il.location_id=v_location_id) then
      raise exception 'Replenishment rule product/location has no inventory row in this workspace' using errcode = '23503';
    end if;
    select * into v_rule
    from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id;
    if v_expected_rule = 'null'::jsonb and found then
      raise exception 'A replenishment rule was created after this proposal; refresh it' using errcode = '23514';
    elsif v_expected_rule <> 'null'::jsonb and (
      not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean
    ) then
      raise exception 'The replenishment rule changed after this proposal; refresh it' using errcode = '23514';
    end if;
  end if;

  select a.id into v_id
  from public.commerce_ai_action_approvals a
  where a.workspace_id = p_workspace_id and a.idempotency_key = p_idempotency_key;
  if found then
    if not exists (
      select 1 from public.commerce_ai_action_approvals a
      where a.id = v_id and a.requested_by = v_actor
        and a.tool_key = p_tool_key and a.arguments = p_arguments
    ) then
      raise exception 'Idempotency key was already used for a different proposal' using errcode = '23505';
    end if;
    return v_id;
  end if;

  insert into public.commerce_ai_action_approvals(
    workspace_id, requested_by, tool_key, arguments, rationale, idempotency_key
  ) values (
    p_workspace_id, v_actor, p_tool_key, p_arguments, btrim(p_rationale), p_idempotency_key
  ) returning id into v_id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  ) values (
    p_workspace_id, v_actor, 'ai_action.proposed', 'ai_action_approval', v_id,
    jsonb_build_object('tool_key', p_tool_key, 'requester_role', v_role)
  );

  return v_id;
end;
$$;
revoke all on function commerce_private.request_commerce_ai_action_approval_internal(uuid,text,jsonb,text,text)
  from public, anon, authenticated, service_role;

create or replace function commerce_private.decide_commerce_ai_action_approval_internal(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_approval public.commerce_ai_action_approvals%rowtype;
  v_result jsonb;
  v_new_on_hand integer;
  v_variant_id uuid;
  v_location_id uuid;
  v_product_id uuid;
  v_price_minor bigint;
  v_delta integer;
  v_status text;
  v_product public.commerce_products%rowtype;
  v_variant public.commerce_product_variants%rowtype;
  v_rule public.commerce_inventory_reorder_rules%rowtype;
  v_expected_rule jsonb;
  v_rule_id uuid;
  v_created_product_id uuid;
  v_created_variant_id uuid;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin']::text[]
  ) then
    raise exception 'Only another workspace owner or admin can approve AI actions' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'Decision must be approve or reject' using errcode = '22023';
  end if;

  select * into v_approval
  from public.commerce_ai_action_approvals a
  where a.id = p_approval_id and a.workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'AI approval not found' using errcode = 'P0002'; end if;
  if v_approval.status <> 'pending' then
    raise exception 'This AI approval has already been decided' using errcode = '23514';
  end if;
  if v_approval.expires_at <= now() then
    update public.commerce_ai_action_approvals
    set status = 'expired', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.expired','ai_action_approval',p_approval_id,'{}'::jsonb);
    return jsonb_build_object('status','expired');
  end if;
  if v_approval.requested_by = v_actor then
    raise exception 'The requester cannot approve their own AI action' using errcode = '42501';
  end if;

  if p_decision = 'reject' then
    update public.commerce_ai_action_approvals
    set status = 'rejected', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.rejected','ai_action_approval',p_approval_id,
      jsonb_build_object('tool_key',v_approval.tool_key));
    return jsonb_build_object('status','rejected');
  end if;

  if v_approval.tool_key = 'variant_price_update' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_price_minor := (v_approval.arguments->>'price_minor')::bigint;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id
    for update;
    if not found then raise exception 'Variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'The variant price changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_product from public.commerce_products p
    where p.id=v_variant.product_id and p.workspace_id=p_workspace_id for update;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_product.status,v_variant.sku,v_price_minor
    );
    v_result := jsonb_build_object(
      'product_id',v_product.id,'variant_id',v_variant_id,
      'previous_price_minor',v_variant.price_minor,'price_minor',v_price_minor
    );

  elsif v_approval.tool_key = 'inventory_adjustment' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_delta := (v_approval.arguments->>'delta')::integer;
    if v_approval.arguments ? 'expected_quantity_on_hand' then
      select il.quantity_on_hand into v_new_on_hand
      from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id for update;
      if not found or v_new_on_hand <> (v_approval.arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'Stock changed after this proposal; recount and prepare a new action' using errcode = '23514';
      end if;
    end if;
    v_new_on_hand := commerce_private.adjust_commerce_inventory_internal(
      p_workspace_id, v_variant_id, v_location_id, v_delta,
      'AI-approved: ' || (v_approval.arguments->>'reason')
    );
    v_result := jsonb_build_object(
      'variant_id',v_variant_id,'location_id',v_location_id,
      'delta',v_delta,'quantity_on_hand',v_new_on_hand
    );

  elsif v_approval.tool_key = 'product_status_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_status := v_approval.arguments->>'status';
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_status'
      and v_product.status <> v_approval.arguments->>'expected_status' then
      raise exception 'Product status changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.product_id=v_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Product has no variant to update' using errcode = '23503'; end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_status,v_variant.sku,v_variant.price_minor
    );
    v_result := jsonb_build_object('product_id',v_product_id,'previous_status',v_product.status,'status',v_status);

  elsif v_approval.tool_key = 'product_create' then
    v_created_product_id := public.create_commerce_product(
      p_workspace_id,
      v_approval.arguments->>'title',
      v_approval.arguments->>'description',
      v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint,
      (v_approval.arguments->>'initial_stock')::integer,
      (v_approval.arguments->>'location_id')::uuid
    );
    select * into v_product
    from public.commerce_products p
    where p.id=v_created_product_id and p.workspace_id=p_workspace_id
    for update;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.product_id=v_created_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Created product variant could not be verified' using errcode = '23503'; end if;

    -- The existing create RPC produces an active record. Apply the merchant's
    -- approved target status in this same transaction so draft stays private.
    if v_approval.arguments->>'status' <> v_product.status then
      perform public.update_commerce_product(
        p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
        v_approval.arguments->>'status',v_variant.sku,v_variant.price_minor
      );
    end if;
    v_result := jsonb_build_object(
      'product_id',v_created_product_id,'variant_id',v_variant.id,
      'title',v_approval.arguments->>'title','status',v_approval.arguments->>'status',
      'price_minor',v_variant.price_minor,
      'initial_stock',(v_approval.arguments->>'initial_stock')::integer,
      'location_id',v_approval.arguments->>'location_id'
    );

  elsif v_approval.tool_key = 'product_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from v_approval.arguments->>'expected_title'
      or v_product.description is distinct from v_approval.arguments->>'expected_description'
      or v_product.status is distinct from v_approval.arguments->>'expected_status'
      or v_variant.sku is distinct from v_approval.arguments->>'expected_sku'
      or v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant changed after this proposal; review a fresh snapshot' using errcode = '23514';
    end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product_id,v_variant_id,
      v_approval.arguments->>'title',v_approval.arguments->>'description',
      v_approval.arguments->>'status',v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint
    );
    v_result := jsonb_build_object(
      'product_id',v_product_id,'variant_id',v_variant_id,
      'previous_title',v_product.title,'title',v_approval.arguments->>'title',
      'previous_status',v_product.status,'status',v_approval.arguments->>'status',
      'previous_sku',v_variant.sku,'sku',v_approval.arguments->>'sku',
      'previous_price_minor',v_variant.price_minor,'price_minor',(v_approval.arguments->>'price_minor')::bigint
    );

  elsif v_approval.tool_key = 'inventory_reorder_rule_upsert' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_expected_rule := v_approval.arguments->'expected_rule';
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      p_workspace_id::text || ':' || v_variant_id::text || ':' || v_location_id::text || ':reorder-rule', 0
    ));
    select * into v_rule from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id
    for update;
    if v_expected_rule = 'null'::jsonb then
      if found then raise exception 'A reorder rule was added after this proposal; review the current rule' using errcode = '23514'; end if;
    elsif not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean then
      raise exception 'The reorder rule changed after this proposal; review the current rule' using errcode = '23514';
    end if;
    v_rule_id := public.upsert_commerce_inventory_reorder_rule(
      p_workspace_id,v_location_id,v_variant_id,
      (v_approval.arguments->>'reorder_point')::integer,
      (v_approval.arguments->>'target_quantity')::integer,
      (v_approval.arguments->>'lead_time_days')::integer,
      v_approval.arguments->>'preferred_supplier_name',
      (v_approval.arguments->>'is_active')::boolean
    );
    v_result := jsonb_build_object(
      'rule_id',v_rule_id,'variant_id',v_variant_id,'location_id',v_location_id,
      'reorder_point',(v_approval.arguments->>'reorder_point')::integer,
      'target_quantity',(v_approval.arguments->>'target_quantity')::integer,
      'lead_time_days',(v_approval.arguments->>'lead_time_days')::integer,
      'preferred_supplier_name',v_approval.arguments->'preferred_supplier_name',
      'is_active',(v_approval.arguments->>'is_active')::boolean
    );

  else
    raise exception 'Unsupported approved tool' using errcode = '22023';
  end if;

  update public.commerce_ai_action_approvals
  set status = 'approved', decided_by = v_actor, decided_at = now(), executed_at = now(), result = v_result
  where id = p_approval_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'ai_action.approved_and_executed','ai_action_approval',p_approval_id,
    jsonb_build_object('tool_key',v_approval.tool_key,'requester_id',v_approval.requested_by,'result',v_result));

  return jsonb_build_object('status','approved','result',v_result);
end;
$$;
revoke all on function commerce_private.decide_commerce_ai_action_approval_internal(uuid,uuid,text)
  from public, anon, authenticated, service_role;

create or replace function public.request_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_tool_key text,
  p_arguments jsonb,
  p_rationale text,
  p_idempotency_key text
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select commerce_private.request_commerce_ai_action_approval_internal(
    p_workspace_id,p_tool_key,p_arguments,p_rationale,p_idempotency_key
  );
$$;
revoke all on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) from public, anon;
grant execute on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) to authenticated;

create or replace function public.decide_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select commerce_private.decide_commerce_ai_action_approval_internal(
    p_workspace_id,p_approval_id,p_decision
  );
$$;
revoke all on function public.decide_commerce_ai_action_approval(uuid,uuid,text) from public, anon;
grant execute on function public.decide_commerce_ai_action_approval(uuid,uuid,text) to authenticated;

      or char_length(coalesce(p_arguments->>'reason','')) not between 10 and 240
      or (p_arguments ? 'expected_price_minor' and (
        not (p_arguments ?& array['variant_id','expected_price_minor','price_minor','reason'])
        or coalesce(p_arguments->>'expected_price_minor','') !~ '^[0-9]{1,12} '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid variant price proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Variant not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Variant price snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_price_minor'
      and (p_arguments->>'expected_price_minor')::bigint = (p_arguments->>'price_minor')::bigint then
      raise exception 'Proposed price must differ from the current price' using errcode = '22023';
    end if;

  elsif p_tool_key = 'inventory_adjustment' then
    if (select count(*) from jsonb_object_keys(p_arguments)) not in (4,5)
      or not (p_arguments ?& array['variant_id','location_id','delta','reason'])
      or (p_arguments ? 'expected_quantity_on_hand' and not (p_arguments ?& array['variant_id','location_id','expected_quantity_on_hand','delta','reason']))
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid inventory adjustment proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if (p_arguments->>'delta')::integer = 0
      or abs((p_arguments->>'delta')::integer) > 100000
      or ((p_arguments ? 'expected_quantity_on_hand')
        and (p_arguments->>'expected_quantity_on_hand')::bigint + (p_arguments->>'delta')::bigint < 0) then
      raise exception 'Inventory adjustment is outside the permitted range' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id = v_variant_id and pv.workspace_id = p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations il where il.id = v_location_id and il.workspace_id = p_workspace_id) then
      raise exception 'Inventory variant or location not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_quantity_on_hand' then
      select * into v_inventory from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id;
      if not found or v_inventory.quantity_on_hand <> (p_arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'The inventory snapshot is no longer current; refresh the proposal' using errcode = '23514';
      end if;
    end if;

  elsif p_tool_key = 'product_status_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) not in (2,3)
      or not (p_arguments ?& array['product_id','status'])
      or (p_arguments ? 'expected_status' and not (p_arguments ?& array['product_id','expected_status','status']))
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid product status proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Product not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_status' and v_product.status <> p_arguments->>'expected_status' then
      raise exception 'Product status snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_status'
      and (p_arguments->>'expected_status')=(p_arguments->>'status') then
      raise exception 'Proposed product status must differ from the current status' using errcode = '22023';
    end if;

  elsif p_tool_key = 'product_create' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 7
      or not (p_arguments ?& array['title','description','sku','price_minor','initial_stock','location_id','status'])
      or coalesce(p_arguments->>'status','') not in ('draft','active')
      or coalesce(p_arguments->>'title','') !~ '^.{2,200}($)'
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 2000)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'initial_stock','') !~ '^[0-9]{1,6}$'
      or (p_arguments->>'initial_stock')::integer > 100000
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid new product proposal' using errcode = '22023';
    end if;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id) then
      raise exception 'Product inventory location not found in this workspace' using errcode = '23503';
    end if;

  elsif p_tool_key = 'product_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 12
      or not (p_arguments ?& array['product_id','variant_id','expected_title','expected_description','expected_status','expected_sku','expected_price_minor','title','description','status','sku','price_minor'])
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'expected_title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'expected_status','') not in ('draft','active','archived')
      or coalesce(p_arguments->>'status','') not in ('draft','active','archived')
      or (p_arguments->'expected_description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_description','')) > 5000)
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 5000)
      or (p_arguments->'expected_sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_sku','')) > 80)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'expected_price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$' then
      raise exception 'Invalid full product update proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then raise exception 'Product not found in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id;
    if not found then raise exception 'Product variant not found in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from p_arguments->>'expected_title'
      or v_product.description is distinct from p_arguments->>'expected_description'
      or v_product.status is distinct from p_arguments->>'expected_status'
      or v_variant.sku is distinct from p_arguments->>'expected_sku'
      or v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;

  elsif p_tool_key = 'inventory_reorder_rule_upsert' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 8
      or not (p_arguments ?& array['variant_id','location_id','reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active','expected_rule'])
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(p_arguments->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or (p_arguments->>'target_quantity')::bigint <= (p_arguments->>'reorder_point')::bigint
      or coalesce(p_arguments->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (p_arguments->>'lead_time_days')::integer > 365
      or (p_arguments->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'preferred_supplier_name','')) > 160)
      or coalesce(p_arguments->>'is_active','') not in ('true','false')
      or not (p_arguments ? 'expected_rule') then
      raise exception 'Invalid inventory reorder rule proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    v_expected_rule := p_arguments->'expected_rule';
    if v_expected_rule <> 'null'::jsonb and (
      jsonb_typeof(v_expected_rule) <> 'object'
      or (select count(*) from jsonb_object_keys(v_expected_rule)) <> 5
      or not (v_expected_rule ?& array['reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active'])
      or coalesce(v_expected_rule->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (v_expected_rule->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(v_expected_rule->>'preferred_supplier_name','')) > 160)
      or coalesce(v_expected_rule->>'is_active','') not in ('true','false')
    ) then
      raise exception 'Invalid expected replenishment rule snapshot' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id=v_variant_id and pv.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_levels il where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id and il.location_id=v_location_id) then
      raise exception 'Replenishment rule product/location has no inventory row in this workspace' using errcode = '23503';
    end if;
    select * into v_rule
    from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id;
    if v_expected_rule = 'null'::jsonb and found then
      raise exception 'A replenishment rule was created after this proposal; refresh it' using errcode = '23514';
    elsif v_expected_rule <> 'null'::jsonb and (
      not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean
    ) then
      raise exception 'The replenishment rule changed after this proposal; refresh it' using errcode = '23514';
    end if;
  end if;

  select a.id into v_id
  from public.commerce_ai_action_approvals a
  where a.workspace_id = p_workspace_id and a.idempotency_key = p_idempotency_key;
  if found then
    if not exists (
      select 1 from public.commerce_ai_action_approvals a
      where a.id = v_id and a.requested_by = v_actor
        and a.tool_key = p_tool_key and a.arguments = p_arguments
    ) then
      raise exception 'Idempotency key was already used for a different proposal' using errcode = '23505';
    end if;
    return v_id;
  end if;

  insert into public.commerce_ai_action_approvals(
    workspace_id, requested_by, tool_key, arguments, rationale, idempotency_key
  ) values (
    p_workspace_id, v_actor, p_tool_key, p_arguments, btrim(p_rationale), p_idempotency_key
  ) returning id into v_id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  ) values (
    p_workspace_id, v_actor, 'ai_action.proposed', 'ai_action_approval', v_id,
    jsonb_build_object('tool_key', p_tool_key, 'requester_role', v_role)
  );

  return v_id;
end;
$$;
revoke all on function commerce_private.request_commerce_ai_action_approval_internal(uuid,text,jsonb,text,text)
  from public, anon, authenticated, service_role;

create or replace function commerce_private.decide_commerce_ai_action_approval_internal(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_approval public.commerce_ai_action_approvals%rowtype;
  v_result jsonb;
  v_new_on_hand integer;
  v_variant_id uuid;
  v_location_id uuid;
  v_product_id uuid;
  v_price_minor bigint;
  v_delta integer;
  v_status text;
  v_product public.commerce_products%rowtype;
  v_variant public.commerce_product_variants%rowtype;
  v_rule public.commerce_inventory_reorder_rules%rowtype;
  v_expected_rule jsonb;
  v_rule_id uuid;
  v_created_product_id uuid;
  v_created_variant_id uuid;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin']::text[]
  ) then
    raise exception 'Only another workspace owner or admin can approve AI actions' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'Decision must be approve or reject' using errcode = '22023';
  end if;

  select * into v_approval
  from public.commerce_ai_action_approvals a
  where a.id = p_approval_id and a.workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'AI approval not found' using errcode = 'P0002'; end if;
  if v_approval.status <> 'pending' then
    raise exception 'This AI approval has already been decided' using errcode = '23514';
  end if;
  if v_approval.expires_at <= now() then
    update public.commerce_ai_action_approvals
    set status = 'expired', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.expired','ai_action_approval',p_approval_id,'{}'::jsonb);
    return jsonb_build_object('status','expired');
  end if;
  if v_approval.requested_by = v_actor then
    raise exception 'The requester cannot approve their own AI action' using errcode = '42501';
  end if;

  if p_decision = 'reject' then
    update public.commerce_ai_action_approvals
    set status = 'rejected', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.rejected','ai_action_approval',p_approval_id,
      jsonb_build_object('tool_key',v_approval.tool_key));
    return jsonb_build_object('status','rejected');
  end if;

  if v_approval.tool_key = 'variant_price_update' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_price_minor := (v_approval.arguments->>'price_minor')::bigint;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id
    for update;
    if not found then raise exception 'Variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'The variant price changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_product from public.commerce_products p
    where p.id=v_variant.product_id and p.workspace_id=p_workspace_id for update;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_product.status,v_variant.sku,v_price_minor
    );
    v_result := jsonb_build_object(
      'product_id',v_product.id,'variant_id',v_variant_id,
      'previous_price_minor',v_variant.price_minor,'price_minor',v_price_minor
    );

  elsif v_approval.tool_key = 'inventory_adjustment' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_delta := (v_approval.arguments->>'delta')::integer;
    if v_approval.arguments ? 'expected_quantity_on_hand' then
      select il.quantity_on_hand into v_new_on_hand
      from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id for update;
      if not found or v_new_on_hand <> (v_approval.arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'Stock changed after this proposal; recount and prepare a new action' using errcode = '23514';
      end if;
    end if;
    v_new_on_hand := commerce_private.adjust_commerce_inventory_internal(
      p_workspace_id, v_variant_id, v_location_id, v_delta,
      'AI-approved: ' || (v_approval.arguments->>'reason')
    );
    v_result := jsonb_build_object(
      'variant_id',v_variant_id,'location_id',v_location_id,
      'delta',v_delta,'quantity_on_hand',v_new_on_hand
    );

  elsif v_approval.tool_key = 'product_status_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_status := v_approval.arguments->>'status';
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_status'
      and v_product.status <> v_approval.arguments->>'expected_status' then
      raise exception 'Product status changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.product_id=v_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Product has no variant to update' using errcode = '23503'; end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_status,v_variant.sku,v_variant.price_minor
    );
    v_result := jsonb_build_object('product_id',v_product_id,'previous_status',v_product.status,'status',v_status);

  elsif v_approval.tool_key = 'product_create' then
    v_created_product_id := public.create_commerce_product(
      p_workspace_id,
      v_approval.arguments->>'title',
      v_approval.arguments->>'description',
      v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint,
      (v_approval.arguments->>'initial_stock')::integer,
      (v_approval.arguments->>'location_id')::uuid
    );
    select * into v_product
    from public.commerce_products p
    where p.id=v_created_product_id and p.workspace_id=p_workspace_id
    for update;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.product_id=v_created_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Created product variant could not be verified' using errcode = '23503'; end if;

    -- The existing create RPC produces an active record. Apply the merchant's
    -- approved target status in this same transaction so draft stays private.
    if v_approval.arguments->>'status' <> v_product.status then
      perform public.update_commerce_product(
        p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
        v_approval.arguments->>'status',v_variant.sku,v_variant.price_minor
      );
    end if;
    v_result := jsonb_build_object(
      'product_id',v_created_product_id,'variant_id',v_variant.id,
      'title',v_approval.arguments->>'title','status',v_approval.arguments->>'status',
      'price_minor',v_variant.price_minor,
      'initial_stock',(v_approval.arguments->>'initial_stock')::integer,
      'location_id',v_approval.arguments->>'location_id'
    );

  elsif v_approval.tool_key = 'product_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from v_approval.arguments->>'expected_title'
      or v_product.description is distinct from v_approval.arguments->>'expected_description'
      or v_product.status is distinct from v_approval.arguments->>'expected_status'
      or v_variant.sku is distinct from v_approval.arguments->>'expected_sku'
      or v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant changed after this proposal; review a fresh snapshot' using errcode = '23514';
    end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product_id,v_variant_id,
      v_approval.arguments->>'title',v_approval.arguments->>'description',
      v_approval.arguments->>'status',v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint
    );
    v_result := jsonb_build_object(
      'product_id',v_product_id,'variant_id',v_variant_id,
      'previous_title',v_product.title,'title',v_approval.arguments->>'title',
      'previous_status',v_product.status,'status',v_approval.arguments->>'status',
      'previous_sku',v_variant.sku,'sku',v_approval.arguments->>'sku',
      'previous_price_minor',v_variant.price_minor,'price_minor',(v_approval.arguments->>'price_minor')::bigint
    );

  elsif v_approval.tool_key = 'inventory_reorder_rule_upsert' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_expected_rule := v_approval.arguments->'expected_rule';
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      p_workspace_id::text || ':' || v_variant_id::text || ':' || v_location_id::text || ':reorder-rule', 0
    ));
    select * into v_rule from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id
    for update;
    if v_expected_rule = 'null'::jsonb then
      if found then raise exception 'A reorder rule was added after this proposal; review the current rule' using errcode = '23514'; end if;
    elsif not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean then
      raise exception 'The reorder rule changed after this proposal; review the current rule' using errcode = '23514';
    end if;
    v_rule_id := public.upsert_commerce_inventory_reorder_rule(
      p_workspace_id,v_location_id,v_variant_id,
      (v_approval.arguments->>'reorder_point')::integer,
      (v_approval.arguments->>'target_quantity')::integer,
      (v_approval.arguments->>'lead_time_days')::integer,
      v_approval.arguments->>'preferred_supplier_name',
      (v_approval.arguments->>'is_active')::boolean
    );
    v_result := jsonb_build_object(
      'rule_id',v_rule_id,'variant_id',v_variant_id,'location_id',v_location_id,
      'reorder_point',(v_approval.arguments->>'reorder_point')::integer,
      'target_quantity',(v_approval.arguments->>'target_quantity')::integer,
      'lead_time_days',(v_approval.arguments->>'lead_time_days')::integer,
      'preferred_supplier_name',v_approval.arguments->'preferred_supplier_name',
      'is_active',(v_approval.arguments->>'is_active')::boolean
    );

  else
    raise exception 'Unsupported approved tool' using errcode = '22023';
  end if;

  update public.commerce_ai_action_approvals
  set status = 'approved', decided_by = v_actor, decided_at = now(), executed_at = now(), result = v_result
  where id = p_approval_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'ai_action.approved_and_executed','ai_action_approval',p_approval_id,
    jsonb_build_object('tool_key',v_approval.tool_key,'requester_id',v_approval.requested_by,'result',v_result));

  return jsonb_build_object('status','approved','result',v_result);
end;
$$;
revoke all on function commerce_private.decide_commerce_ai_action_approval_internal(uuid,uuid,text)
  from public, anon, authenticated, service_role;

create or replace function public.request_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_tool_key text,
  p_arguments jsonb,
  p_rationale text,
  p_idempotency_key text
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select commerce_private.request_commerce_ai_action_approval_internal(
    p_workspace_id,p_tool_key,p_arguments,p_rationale,p_idempotency_key
  );
$$;
revoke all on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) from public, anon;
grant execute on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) to authenticated;

create or replace function public.decide_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select commerce_private.decide_commerce_ai_action_approval_internal(
    p_workspace_id,p_approval_id,p_decision
  );
$$;
revoke all on function public.decide_commerce_ai_action_approval(uuid,uuid,text) from public, anon;
grant execute on function public.decide_commerce_ai_action_approval(uuid,uuid,text) to authenticated;

      ))
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid variant price proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Variant not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Variant price snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_price_minor'
      and (p_arguments->>'expected_price_minor')::bigint = (p_arguments->>'price_minor')::bigint then
      raise exception 'Proposed price must differ from the current price' using errcode = '22023';
    end if;

  elsif p_tool_key = 'inventory_adjustment' then
    if (select count(*) from jsonb_object_keys(p_arguments)) not in (4,5)
      or not (p_arguments ?& array['variant_id','location_id','delta','reason'])
      or (p_arguments ? 'expected_quantity_on_hand' and not (p_arguments ?& array['variant_id','location_id','expected_quantity_on_hand','delta','reason']))
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid inventory adjustment proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if (p_arguments->>'delta')::integer = 0
      or abs((p_arguments->>'delta')::integer) > 100000
      or ((p_arguments ? 'expected_quantity_on_hand')
        and (p_arguments->>'expected_quantity_on_hand')::bigint + (p_arguments->>'delta')::bigint < 0) then
      raise exception 'Inventory adjustment is outside the permitted range' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id = v_variant_id and pv.workspace_id = p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations il where il.id = v_location_id and il.workspace_id = p_workspace_id) then
      raise exception 'Inventory variant or location not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_quantity_on_hand' then
      select * into v_inventory from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id;
      if not found or v_inventory.quantity_on_hand <> (p_arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'The inventory snapshot is no longer current; refresh the proposal' using errcode = '23514';
      end if;
    end if;

  elsif p_tool_key = 'product_status_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) not in (2,3)
      or not (p_arguments ?& array['product_id','status'])
      or (p_arguments ? 'expected_status' and not (p_arguments ?& array['product_id','expected_status','status']))
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}($)' then
      raise exception 'Invalid product status proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then
      raise exception 'Product not found in this workspace' using errcode = '23503';
    end if;
    if p_arguments ? 'expected_status' and v_product.status <> p_arguments->>'expected_status' then
      raise exception 'Product status snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;
    if p_arguments ? 'expected_status'
      and (p_arguments->>'expected_status')=(p_arguments->>'status') then
      raise exception 'Proposed product status must differ from the current status' using errcode = '22023';
    end if;

  elsif p_tool_key = 'product_create' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 7
      or not (p_arguments ?& array['title','description','sku','price_minor','initial_stock','location_id','status'])
      or coalesce(p_arguments->>'status','') not in ('draft','active')
      or coalesce(p_arguments->>'title','') !~ '^.{2,200}($)'
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 2000)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'initial_stock','') !~ '^[0-9]{1,6}$'
      or (p_arguments->>'initial_stock')::integer > 100000
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Invalid new product proposal' using errcode = '22023';
    end if;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id) then
      raise exception 'Product inventory location not found in this workspace' using errcode = '23503';
    end if;

  elsif p_tool_key = 'product_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 12
      or not (p_arguments ?& array['product_id','variant_id','expected_title','expected_description','expected_status','expected_sku','expected_price_minor','title','description','status','sku','price_minor'])
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'expected_title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'title','') !~ '^.{1,200}$'
      or coalesce(p_arguments->>'expected_status','') not in ('draft','active','archived')
      or coalesce(p_arguments->>'status','') not in ('draft','active','archived')
      or (p_arguments->'expected_description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_description','')) > 5000)
      or (p_arguments->'description' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'description','')) > 5000)
      or (p_arguments->'expected_sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'expected_sku','')) > 80)
      or (p_arguments->'sku' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'sku','')) > 80)
      or coalesce(p_arguments->>'expected_price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$' then
      raise exception 'Invalid full product update proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id;
    if not found then raise exception 'Product not found in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id;
    if not found then raise exception 'Product variant not found in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from p_arguments->>'expected_title'
      or v_product.description is distinct from p_arguments->>'expected_description'
      or v_product.status is distinct from p_arguments->>'expected_status'
      or v_variant.sku is distinct from p_arguments->>'expected_sku'
      or v_variant.price_minor <> (p_arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant snapshot is stale; refresh the proposal' using errcode = '23514';
    end if;

  elsif p_tool_key = 'inventory_reorder_rule_upsert' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 8
      or not (p_arguments ?& array['variant_id','location_id','reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active','expected_rule'])
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(p_arguments->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or (p_arguments->>'target_quantity')::bigint <= (p_arguments->>'reorder_point')::bigint
      or coalesce(p_arguments->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (p_arguments->>'lead_time_days')::integer > 365
      or (p_arguments->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(p_arguments->>'preferred_supplier_name','')) > 160)
      or coalesce(p_arguments->>'is_active','') not in ('true','false')
      or not (p_arguments ? 'expected_rule') then
      raise exception 'Invalid inventory reorder rule proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    v_expected_rule := p_arguments->'expected_rule';
    if v_expected_rule <> 'null'::jsonb and (
      jsonb_typeof(v_expected_rule) <> 'object'
      or (select count(*) from jsonb_object_keys(v_expected_rule)) <> 5
      or not (v_expected_rule ?& array['reorder_point','target_quantity','lead_time_days','preferred_supplier_name','is_active'])
      or coalesce(v_expected_rule->>'reorder_point','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'target_quantity','') !~ '^[0-9]{1,10}$'
      or coalesce(v_expected_rule->>'lead_time_days','') !~ '^[0-9]{1,3}$'
      or (v_expected_rule->'preferred_supplier_name' <> 'null'::jsonb and char_length(coalesce(v_expected_rule->>'preferred_supplier_name','')) > 160)
      or coalesce(v_expected_rule->>'is_active','') not in ('true','false')
    ) then
      raise exception 'Invalid expected replenishment rule snapshot' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id=v_variant_id and pv.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations l where l.id=v_location_id and l.workspace_id=p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_levels il where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id and il.location_id=v_location_id) then
      raise exception 'Replenishment rule product/location has no inventory row in this workspace' using errcode = '23503';
    end if;
    select * into v_rule
    from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id;
    if v_expected_rule = 'null'::jsonb and found then
      raise exception 'A replenishment rule was created after this proposal; refresh it' using errcode = '23514';
    elsif v_expected_rule <> 'null'::jsonb and (
      not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean
    ) then
      raise exception 'The replenishment rule changed after this proposal; refresh it' using errcode = '23514';
    end if;
  end if;

  select a.id into v_id
  from public.commerce_ai_action_approvals a
  where a.workspace_id = p_workspace_id and a.idempotency_key = p_idempotency_key;
  if found then
    if not exists (
      select 1 from public.commerce_ai_action_approvals a
      where a.id = v_id and a.requested_by = v_actor
        and a.tool_key = p_tool_key and a.arguments = p_arguments
    ) then
      raise exception 'Idempotency key was already used for a different proposal' using errcode = '23505';
    end if;
    return v_id;
  end if;

  insert into public.commerce_ai_action_approvals(
    workspace_id, requested_by, tool_key, arguments, rationale, idempotency_key
  ) values (
    p_workspace_id, v_actor, p_tool_key, p_arguments, btrim(p_rationale), p_idempotency_key
  ) returning id into v_id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  ) values (
    p_workspace_id, v_actor, 'ai_action.proposed', 'ai_action_approval', v_id,
    jsonb_build_object('tool_key', p_tool_key, 'requester_role', v_role)
  );

  return v_id;
end;
$$;
revoke all on function commerce_private.request_commerce_ai_action_approval_internal(uuid,text,jsonb,text,text)
  from public, anon, authenticated, service_role;

create or replace function commerce_private.decide_commerce_ai_action_approval_internal(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_approval public.commerce_ai_action_approvals%rowtype;
  v_result jsonb;
  v_new_on_hand integer;
  v_variant_id uuid;
  v_location_id uuid;
  v_product_id uuid;
  v_price_minor bigint;
  v_delta integer;
  v_status text;
  v_product public.commerce_products%rowtype;
  v_variant public.commerce_product_variants%rowtype;
  v_rule public.commerce_inventory_reorder_rules%rowtype;
  v_expected_rule jsonb;
  v_rule_id uuid;
  v_created_product_id uuid;
  v_created_variant_id uuid;
begin
  if v_actor is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin']::text[]
  ) then
    raise exception 'Only another workspace owner or admin can approve AI actions' using errcode = '42501';
  end if;
  if p_decision is null or p_decision not in ('approve','reject') then
    raise exception 'Decision must be approve or reject' using errcode = '22023';
  end if;

  select * into v_approval
  from public.commerce_ai_action_approvals a
  where a.id = p_approval_id and a.workspace_id = p_workspace_id
  for update;
  if not found then raise exception 'AI approval not found' using errcode = 'P0002'; end if;
  if v_approval.status <> 'pending' then
    raise exception 'This AI approval has already been decided' using errcode = '23514';
  end if;
  if v_approval.expires_at <= now() then
    update public.commerce_ai_action_approvals
    set status = 'expired', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.expired','ai_action_approval',p_approval_id,'{}'::jsonb);
    return jsonb_build_object('status','expired');
  end if;
  if v_approval.requested_by = v_actor then
    raise exception 'The requester cannot approve their own AI action' using errcode = '42501';
  end if;

  if p_decision = 'reject' then
    update public.commerce_ai_action_approvals
    set status = 'rejected', decided_by = v_actor, decided_at = now()
    where id = p_approval_id and workspace_id = p_workspace_id;
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'ai_action.rejected','ai_action_approval',p_approval_id,
      jsonb_build_object('tool_key',v_approval.tool_key));
    return jsonb_build_object('status','rejected');
  end if;

  if v_approval.tool_key = 'variant_price_update' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_price_minor := (v_approval.arguments->>'price_minor')::bigint;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.workspace_id=p_workspace_id
    for update;
    if not found then raise exception 'Variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_price_minor'
      and v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'The variant price changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_product from public.commerce_products p
    where p.id=v_variant.product_id and p.workspace_id=p_workspace_id for update;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_product.status,v_variant.sku,v_price_minor
    );
    v_result := jsonb_build_object(
      'product_id',v_product.id,'variant_id',v_variant_id,
      'previous_price_minor',v_variant.price_minor,'price_minor',v_price_minor
    );

  elsif v_approval.tool_key = 'inventory_adjustment' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_delta := (v_approval.arguments->>'delta')::integer;
    if v_approval.arguments ? 'expected_quantity_on_hand' then
      select il.quantity_on_hand into v_new_on_hand
      from public.commerce_inventory_levels il
      where il.workspace_id=p_workspace_id and il.variant_id=v_variant_id
        and il.location_id=v_location_id for update;
      if not found or v_new_on_hand <> (v_approval.arguments->>'expected_quantity_on_hand')::integer then
        raise exception 'Stock changed after this proposal; recount and prepare a new action' using errcode = '23514';
      end if;
    end if;
    v_new_on_hand := commerce_private.adjust_commerce_inventory_internal(
      p_workspace_id, v_variant_id, v_location_id, v_delta,
      'AI-approved: ' || (v_approval.arguments->>'reason')
    );
    v_result := jsonb_build_object(
      'variant_id',v_variant_id,'location_id',v_location_id,
      'delta',v_delta,'quantity_on_hand',v_new_on_hand
    );

  elsif v_approval.tool_key = 'product_status_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_status := v_approval.arguments->>'status';
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    if v_approval.arguments ? 'expected_status'
      and v_product.status <> v_approval.arguments->>'expected_status' then
      raise exception 'Product status changed after this proposal; refresh it before approval' using errcode = '23514';
    end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.product_id=v_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Product has no variant to update' using errcode = '23503'; end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
      v_status,v_variant.sku,v_variant.price_minor
    );
    v_result := jsonb_build_object('product_id',v_product_id,'previous_status',v_product.status,'status',v_status);

  elsif v_approval.tool_key = 'product_create' then
    v_created_product_id := public.create_commerce_product(
      p_workspace_id,
      v_approval.arguments->>'title',
      v_approval.arguments->>'description',
      v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint,
      (v_approval.arguments->>'initial_stock')::integer,
      (v_approval.arguments->>'location_id')::uuid
    );
    select * into v_product
    from public.commerce_products p
    where p.id=v_created_product_id and p.workspace_id=p_workspace_id
    for update;
    select * into v_variant
    from public.commerce_product_variants pv
    where pv.product_id=v_created_product_id and pv.workspace_id=p_workspace_id
    order by pv.created_at,pv.id limit 1 for update;
    if not found then raise exception 'Created product variant could not be verified' using errcode = '23503'; end if;

    -- The existing create RPC produces an active record. Apply the merchant's
    -- approved target status in this same transaction so draft stays private.
    if v_approval.arguments->>'status' <> v_product.status then
      perform public.update_commerce_product(
        p_workspace_id,v_product.id,v_variant.id,v_product.title,v_product.description,
        v_approval.arguments->>'status',v_variant.sku,v_variant.price_minor
      );
    end if;
    v_result := jsonb_build_object(
      'product_id',v_created_product_id,'variant_id',v_variant.id,
      'title',v_approval.arguments->>'title','status',v_approval.arguments->>'status',
      'price_minor',v_variant.price_minor,
      'initial_stock',(v_approval.arguments->>'initial_stock')::integer,
      'location_id',v_approval.arguments->>'location_id'
    );

  elsif v_approval.tool_key = 'product_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    select * into v_product from public.commerce_products p
    where p.id=v_product_id and p.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    select * into v_variant from public.commerce_product_variants pv
    where pv.id=v_variant_id and pv.product_id=v_product_id and pv.workspace_id=p_workspace_id for update;
    if not found then raise exception 'Product variant no longer exists in this workspace' using errcode = '23503'; end if;
    if v_product.title is distinct from v_approval.arguments->>'expected_title'
      or v_product.description is distinct from v_approval.arguments->>'expected_description'
      or v_product.status is distinct from v_approval.arguments->>'expected_status'
      or v_variant.sku is distinct from v_approval.arguments->>'expected_sku'
      or v_variant.price_minor <> (v_approval.arguments->>'expected_price_minor')::bigint then
      raise exception 'Product or variant changed after this proposal; review a fresh snapshot' using errcode = '23514';
    end if;
    perform public.update_commerce_product(
      p_workspace_id,v_product_id,v_variant_id,
      v_approval.arguments->>'title',v_approval.arguments->>'description',
      v_approval.arguments->>'status',v_approval.arguments->>'sku',
      (v_approval.arguments->>'price_minor')::bigint
    );
    v_result := jsonb_build_object(
      'product_id',v_product_id,'variant_id',v_variant_id,
      'previous_title',v_product.title,'title',v_approval.arguments->>'title',
      'previous_status',v_product.status,'status',v_approval.arguments->>'status',
      'previous_sku',v_variant.sku,'sku',v_approval.arguments->>'sku',
      'previous_price_minor',v_variant.price_minor,'price_minor',(v_approval.arguments->>'price_minor')::bigint
    );

  elsif v_approval.tool_key = 'inventory_reorder_rule_upsert' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_expected_rule := v_approval.arguments->'expected_rule';
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
      p_workspace_id::text || ':' || v_variant_id::text || ':' || v_location_id::text || ':reorder-rule', 0
    ));
    select * into v_rule from public.commerce_inventory_reorder_rules r
    where r.workspace_id=p_workspace_id and r.variant_id=v_variant_id and r.location_id=v_location_id
    for update;
    if v_expected_rule = 'null'::jsonb then
      if found then raise exception 'A reorder rule was added after this proposal; review the current rule' using errcode = '23514'; end if;
    elsif not found
      or v_rule.reorder_point <> (v_expected_rule->>'reorder_point')::integer
      or v_rule.target_quantity <> (v_expected_rule->>'target_quantity')::integer
      or v_rule.lead_time_days <> (v_expected_rule->>'lead_time_days')::integer
      or v_rule.preferred_supplier_name is distinct from v_expected_rule->>'preferred_supplier_name'
      or v_rule.is_active <> (v_expected_rule->>'is_active')::boolean then
      raise exception 'The reorder rule changed after this proposal; review the current rule' using errcode = '23514';
    end if;
    v_rule_id := public.upsert_commerce_inventory_reorder_rule(
      p_workspace_id,v_location_id,v_variant_id,
      (v_approval.arguments->>'reorder_point')::integer,
      (v_approval.arguments->>'target_quantity')::integer,
      (v_approval.arguments->>'lead_time_days')::integer,
      v_approval.arguments->>'preferred_supplier_name',
      (v_approval.arguments->>'is_active')::boolean
    );
    v_result := jsonb_build_object(
      'rule_id',v_rule_id,'variant_id',v_variant_id,'location_id',v_location_id,
      'reorder_point',(v_approval.arguments->>'reorder_point')::integer,
      'target_quantity',(v_approval.arguments->>'target_quantity')::integer,
      'lead_time_days',(v_approval.arguments->>'lead_time_days')::integer,
      'preferred_supplier_name',v_approval.arguments->'preferred_supplier_name',
      'is_active',(v_approval.arguments->>'is_active')::boolean
    );

  else
    raise exception 'Unsupported approved tool' using errcode = '22023';
  end if;

  update public.commerce_ai_action_approvals
  set status = 'approved', decided_by = v_actor, decided_at = now(), executed_at = now(), result = v_result
  where id = p_approval_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'ai_action.approved_and_executed','ai_action_approval',p_approval_id,
    jsonb_build_object('tool_key',v_approval.tool_key,'requester_id',v_approval.requested_by,'result',v_result));

  return jsonb_build_object('status','approved','result',v_result);
end;
$$;
revoke all on function commerce_private.decide_commerce_ai_action_approval_internal(uuid,uuid,text)
  from public, anon, authenticated, service_role;

create or replace function public.request_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_tool_key text,
  p_arguments jsonb,
  p_rationale text,
  p_idempotency_key text
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select commerce_private.request_commerce_ai_action_approval_internal(
    p_workspace_id,p_tool_key,p_arguments,p_rationale,p_idempotency_key
  );
$$;
revoke all on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) from public, anon;
grant execute on function public.request_commerce_ai_action_approval(uuid,text,jsonb,text,text) to authenticated;

create or replace function public.decide_commerce_ai_action_approval(
  p_workspace_id uuid,
  p_approval_id uuid,
  p_decision text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select commerce_private.decide_commerce_ai_action_approval_internal(
    p_workspace_id,p_approval_id,p_decision
  );
$$;
revoke all on function public.decide_commerce_ai_action_approval(uuid,uuid,text) from public, anon;
grant execute on function public.decide_commerce_ai_action_approval(uuid,uuid,text) to authenticated;
