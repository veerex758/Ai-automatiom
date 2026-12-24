create or replace function public.add_commerce_customer_to_segment(
  p_workspace_id uuid,
  p_segment_id uuid,
  p_customer_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'crm.manage');
  if not exists (
    select 1 from public.commerce_customer_segments s
    where s.id=p_segment_id and s.workspace_id=p_workspace_id and s.match_mode='manual'
  ) then
    raise exception 'Select a manual segment in this workspace' using errcode='22023';
  end if;
  if not exists (
    select 1 from public.commerce_customers c
    where c.id=p_customer_id and c.workspace_id=p_workspace_id
  ) then
    raise exception 'Customer does not belong to this workspace' using errcode='23503';
  end if;
  insert into public.commerce_customer_segment_members(workspace_id,segment_id,customer_id,added_by)
  values (p_workspace_id,p_segment_id,p_customer_id,v_actor)
  on conflict (segment_id,customer_id) do nothing;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,metadata)
  values (p_workspace_id,v_actor,'crm.customer_added_to_segment','customer_segment',
    jsonb_build_object('segment_id',p_segment_id,'customer_id',p_customer_id));
  return true;
end;
$$;
revoke all on function public.add_commerce_customer_to_segment(uuid,uuid,uuid) from public,anon;
grant execute on function public.add_commerce_customer_to_segment(uuid,uuid,uuid) to authenticated;

create or replace function public.remove_commerce_customer_from_segment(
  p_workspace_id uuid,
  p_segment_id uuid,
  p_customer_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'crm.manage');
  delete from public.commerce_customer_segment_members m
  where m.workspace_id=p_workspace_id and m.segment_id=p_segment_id and m.customer_id=p_customer_id;
  if not found then return false; end if;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,metadata)
  values (p_workspace_id,v_actor,'crm.customer_removed_from_segment','customer_segment',
    jsonb_build_object('segment_id',p_segment_id,'customer_id',p_customer_id));
  return true;
end;
$$;
revoke all on function public.remove_commerce_customer_from_segment(uuid,uuid,uuid) from public,anon;
grant execute on function public.remove_commerce_customer_from_segment(uuid,uuid,uuid) to authenticated;
