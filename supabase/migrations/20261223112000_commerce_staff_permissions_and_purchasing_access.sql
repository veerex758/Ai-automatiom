-- Extend the secure invitation lifecycle to operational roles while keeping
-- owner/admin grants non-invitable and controlled by existing workspace owners.

alter table public.commerce_workspace_invitations
  drop constraint if exists commerce_workspace_invitations_role_check;
alter table public.commerce_workspace_invitations
  add constraint commerce_workspace_invitations_role_check
  check (role in (
    'manager','cashier','staff','warehouse_operator','inventory_clerk',
    'purchasing_agent','purchasing_manager','finance_manager','accountant',
    'sales_agent','customer_support','analyst'
  ));

create or replace function commerce_private.create_commerce_workspace_invitation_internal(
  p_workspace_id uuid,
  p_email text,
  p_role text,
  p_token_hash text
)
returns table(id uuid, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_email text := lower(btrim(coalesce(p_email,'')));
  v_expires_at timestamptz := now()+interval '7 days';
  v_invitation_id uuid;
begin
  if v_user_id is null
    or not commerce_private.has_workspace_role(p_workspace_id,array['owner','admin']) then
    raise exception 'Not permitted to manage workspace invitations' using errcode='42501';
  end if;

  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\\.[^[:space:]@]+$'
    or char_length(v_email)>254
    or p_role not in (
      'manager','cashier','staff','warehouse_operator','inventory_clerk',
      'purchasing_agent','purchasing_manager','finance_manager','accountant',
      'sales_agent','customer_support','analyst'
    )
    or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invitation details' using errcode='22023';
  end if;

  if exists (
    select 1 from auth.users u
    join public.commerce_workspace_members wm on wm.user_id=u.id
    where lower(u.email)=v_email
  ) then
    raise exception 'This account already belongs to a Commerce workspace' using errcode='23505';
  end if;

  update public.commerce_workspace_invitations i
  set status='expired'
  where i.workspace_id=p_workspace_id and i.email=v_email
    and i.status='pending' and i.expires_at<=now();

  insert into public.commerce_workspace_invitations(
    workspace_id,email,role,token_hash,created_by,expires_at
  )
  values (p_workspace_id,v_email,p_role,p_token_hash,v_user_id,v_expires_at)
  returning commerce_workspace_invitations.id into v_invitation_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_user_id,'workspace.invitation_created','workspace_invitation',v_invitation_id,
    jsonb_build_object('role',p_role,'expires_at',v_expires_at));
  return query select v_invitation_id,v_expires_at;
end;
$$;

revoke all on function commerce_private.create_commerce_workspace_invitation_internal(uuid,text,text,text)
from public,anon,service_role;
grant usage on schema commerce_private to authenticated;
grant execute on function commerce_private.create_commerce_workspace_invitation_internal(uuid,text,text,text)
to authenticated;

create or replace function public.create_commerce_workspace_invitation(
  p_workspace_id uuid,p_email text,p_role text,p_token_hash text
)
returns table(id uuid,expires_at timestamptz)
language sql
set search_path = ''
as $$
  select * from commerce_private.create_commerce_workspace_invitation_internal(
    p_workspace_id,p_email,p_role,p_token_hash
  );
$$;
revoke all on function public.create_commerce_workspace_invitation(uuid,text,text,text) from public,anon;
grant execute on function public.create_commerce_workspace_invitation(uuid,text,text,text) to authenticated;

-- Owners/admins can list workspace members in order to manage access. Other
-- roles continue to see only their own membership row under existing RLS.
create policy "staff managers can read workspace member directory"
on public.commerce_workspace_members for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'staff.read')));

-- Purchasing managers can select only the settlement accounts needed for supplier
-- payment entry. This avoids granting them general ledger read access.
create or replace function public.get_commerce_supplier_payment_accounts(p_workspace_id uuid)
returns table(account_id uuid,code text,name text,currency char(3))
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'purchasing.pay');
  return query
  select a.id,a.code,a.name,w.default_currency
  from public.commerce_chart_of_accounts a
  join public.commerce_workspaces w on w.id=a.workspace_id
  where a.workspace_id=p_workspace_id and a.account_type='asset' and a.is_active
  order by a.code;
end;
$$;
revoke all on function public.get_commerce_supplier_payment_accounts(uuid) from public,anon;
grant execute on function public.get_commerce_supplier_payment_accounts(uuid) to authenticated;
