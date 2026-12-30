-- Repair the E.164 and email regex escape sequences from the first
-- permission-guard migration. Keep CRM permission enforcement unchanged.
-- Customer-creation RPCs are definer functions, so enforce CRM permission
-- inside the function and restrict direct execution to authenticated callers.
create or replace function commerce_private.get_or_create_commerce_customer_internal(
  p_workspace_id uuid,p_full_name text,p_email text,p_phone text
)
returns uuid
language plpgsql
security definer
set search_path=''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_customer_id uuid;
  v_name text := btrim(coalesce(p_full_name,''));
  v_email text := nullif(lower(btrim(coalesce(p_email,''))),'');
  v_phone text := btrim(coalesce(p_phone,''));
begin
  if v_user_id is null
    or not commerce_private.has_workspace_permission(p_workspace_id,'crm.manage') then
    raise exception 'Not permitted to manage customers in this workspace' using errcode='42501';
  end if;
  if char_length(v_name) not between 2 and 120
    or v_phone !~ '^\+[1-9][0-9]{7,14}$'
    or (v_email is not null and (
      char_length(v_email)>254
      or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    )) then
    raise exception 'Invalid WhatsApp customer details' using errcode='22023';
  end if;

  insert into public.commerce_customers(workspace_id,full_name,email,phone)
  values(p_workspace_id,v_name,v_email,v_phone)
  on conflict(workspace_id,phone) where phone is not null
  do update set full_name=excluded.full_name,
    email=coalesce(excluded.email,public.commerce_customers.email),
    updated_at=now()
  returning id into v_customer_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(p_workspace_id,v_user_id,'customer.whatsapp_upserted','customer',v_customer_id,
    jsonb_build_object('match_key','phone'));
  return v_customer_id;
end;
$$;
revoke all on function commerce_private.get_or_create_commerce_customer_internal(uuid,text,text,text)
  from public,anon,service_role;
grant usage on schema commerce_private to authenticated;
grant execute on function commerce_private.get_or_create_commerce_customer_internal(uuid,text,text,text)
  to authenticated;

create or replace function public.get_or_create_commerce_customer(
  p_workspace_id uuid,p_full_name text,p_email text,p_phone text
)
returns uuid
language sql security invoker set search_path=''
as $$
  select commerce_private.get_or_create_commerce_customer_internal(
    p_workspace_id,p_full_name,p_email,p_phone
  );
$$;
revoke all on function public.get_or_create_commerce_customer(uuid,text,text,text)
  from public,anon,service_role;
grant execute on function public.get_or_create_commerce_customer(uuid,text,text,text)
  to authenticated;
