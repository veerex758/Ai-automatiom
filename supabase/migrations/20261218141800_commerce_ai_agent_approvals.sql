-- Human-in-the-loop Commerce agent actions. The model may request a proposal,
-- but only a different owner/admin can approve and execute it.

create table public.commerce_ai_action_approvals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  requested_by uuid not null references auth.users(id) on delete restrict,
  decided_by uuid references auth.users(id) on delete restrict,
  tool_key text not null check (tool_key in ('variant_price_update','inventory_adjustment','product_status_update')),
  arguments jsonb not null check (jsonb_typeof(arguments) = 'object'),
  rationale text not null check (char_length(btrim(rationale)) between 10 and 500),
  idempotency_key text not null check (char_length(idempotency_key) between 16 and 128),
  status text not null default 'pending' check (status in ('pending','approved','rejected','expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  decided_at timestamptz,
  executed_at timestamptz,
  result jsonb,
  unique (workspace_id, idempotency_key),
  unique (id, workspace_id),
  check ((status = 'pending' and decided_by is null and decided_at is null and executed_at is null)
    or (status = 'approved' and decided_by is not null and decided_at is not null and executed_at is not null)
    or (status in ('rejected','expired') and decided_at is not null and executed_at is null)),
  check (decided_by is null or decided_by <> requested_by)
);

create index commerce_ai_approvals_pending_idx
  on public.commerce_ai_action_approvals(workspace_id, created_at desc)
  where status = 'pending';
create index commerce_ai_approvals_requester_idx
  on public.commerce_ai_action_approvals(workspace_id, requested_by, created_at desc);

alter table public.commerce_ai_action_approvals enable row level security;
revoke all on public.commerce_ai_action_approvals from public, anon, authenticated, service_role;
grant select on public.commerce_ai_action_approvals to authenticated;

create policy "workspace members read their own AI proposals and approvers read workspace proposals"
  on public.commerce_ai_action_approvals
  for select to authenticated
  using (
    (
      requested_by = (select auth.uid())
      and (select commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager']::text[]))
    )
    or (select commerce_private.has_workspace_role(workspace_id, array['owner','admin']::text[]))
  );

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
  v_status text;
begin
  if v_actor is null or p_tool_key is null or not commerce_private.has_workspace_role(
    p_workspace_id, array['owner','admin','manager']::text[]
  ) then
    raise exception 'Not permitted to request Commerce agent actions' using errcode = '42501';
  end if;
  if p_tool_key not in ('variant_price_update','inventory_adjustment','product_status_update')
    or p_arguments is null or jsonb_typeof(p_arguments) <> 'object'
    or p_rationale is null or char_length(btrim(p_rationale)) not between 10 and 500
    or p_idempotency_key is null or char_length(p_idempotency_key) not between 16 and 128 then
    raise exception 'Invalid AI action proposal' using errcode = '22023';
  end if;

  select wm.role into v_role
  from public.commerce_workspace_members wm
  where wm.workspace_id = p_workspace_id and wm.user_id = v_actor;

  if p_tool_key = 'variant_price_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 3
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'price_minor','') !~ '^[0-9]{1,12}$'
      or coalesce(p_arguments->>'reason','') !~ '^.{10,240}$' then
      raise exception 'Invalid variant price proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    if not exists (
      select 1 from public.commerce_product_variants pv
      where pv.id = v_variant_id and pv.workspace_id = p_workspace_id
    ) then
      raise exception 'Variant not found in this workspace' using errcode = '23503';
    end if;
  elsif p_tool_key = 'inventory_adjustment' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 4
      or coalesce(p_arguments->>'variant_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'location_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'delta','') !~ '^-?[0-9]{1,6}$'
      or coalesce(p_arguments->>'reason','') !~ '^.{10,240}$' then
      raise exception 'Invalid inventory adjustment proposal' using errcode = '22023';
    end if;
    v_variant_id := (p_arguments->>'variant_id')::uuid;
    v_location_id := (p_arguments->>'location_id')::uuid;
    if (p_arguments->>'delta')::integer = 0
      or abs((p_arguments->>'delta')::integer) > 100000 then
      raise exception 'Inventory adjustment is outside the permitted range' using errcode = '22023';
    end if;
    if not exists (select 1 from public.commerce_product_variants pv where pv.id = v_variant_id and pv.workspace_id = p_workspace_id)
      or not exists (select 1 from public.commerce_inventory_locations il where il.id = v_location_id and il.workspace_id = p_workspace_id) then
      raise exception 'Inventory variant or location not found in this workspace' using errcode = '23503';
    end if;
  elsif p_tool_key = 'product_status_update' then
    if (select count(*) from jsonb_object_keys(p_arguments)) <> 2
      or coalesce(p_arguments->>'product_id','') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or coalesce(p_arguments->>'status','') not in ('draft','active','archived') then
      raise exception 'Invalid product status proposal' using errcode = '22023';
    end if;
    v_product_id := (p_arguments->>'product_id')::uuid;
    if not exists (select 1 from public.commerce_products p where p.id = v_product_id and p.workspace_id = p_workspace_id) then
      raise exception 'Product not found in this workspace' using errcode = '23503';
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
    update public.commerce_product_variants pv
    set price_minor = v_price_minor
    where pv.id = v_variant_id and pv.workspace_id = p_workspace_id;
    if not found then raise exception 'Variant no longer exists in this workspace' using errcode = '23503'; end if;
    v_result := jsonb_build_object('variant_id',v_variant_id,'price_minor',v_price_minor);
  elsif v_approval.tool_key = 'inventory_adjustment' then
    v_variant_id := (v_approval.arguments->>'variant_id')::uuid;
    v_location_id := (v_approval.arguments->>'location_id')::uuid;
    v_delta := (v_approval.arguments->>'delta')::integer;
    v_new_on_hand := commerce_private.adjust_commerce_inventory_internal(
      p_workspace_id, v_variant_id, v_location_id, v_delta,
      'AI-approved: ' || (v_approval.arguments->>'reason')
    );
    v_result := jsonb_build_object('variant_id',v_variant_id,'location_id',v_location_id,'quantity_on_hand',v_new_on_hand);
  elsif v_approval.tool_key = 'product_status_update' then
    v_product_id := (v_approval.arguments->>'product_id')::uuid;
    v_status := v_approval.arguments->>'status';
    update public.commerce_products p
    set status = v_status, updated_at = now()
    where p.id = v_product_id and p.workspace_id = p_workspace_id;
    if not found then raise exception 'Product no longer exists in this workspace' using errcode = '23503'; end if;
    v_result := jsonb_build_object('product_id',v_product_id,'status',v_status);
    insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
    values (p_workspace_id,v_actor,'product.status_updated_by_ai_approval','product',v_product_id,v_result);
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
