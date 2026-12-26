-- One account may own or join multiple isolated business workspaces.
-- Keep create_commerce_workspace() idempotent for initial onboarding retries.
-- Additional businesses use an explicit, authenticated RPC.

create or replace function commerce_private.create_additional_commerce_workspace_for_current_user(
  p_name text,
  p_slug text,
  p_currency text default 'NGN'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_workspace_id uuid;
  v_currency text := upper(coalesce(nullif(btrim(p_currency), ''), 'NGN'));
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(v_user_id::text, 0)
  );

  if p_name is null or char_length(btrim(p_name)) not between 2 and 120 then
    raise exception 'Business name must be between 2 and 120 characters' using errcode = '22023';
  end if;
  if p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(p_slug) > 80 then
    raise exception 'Choose a valid lowercase workspace slug' using errcode = '22023';
  end if;
  if v_currency !~ '^[A-Z]{3}$' then
    raise exception 'Currency must be a 3-letter ISO code' using errcode = '22023';
  end if;

  insert into public.commerce_workspaces(name, slug, default_currency, created_by)
  values (btrim(p_name), p_slug, v_currency, v_user_id)
  returning id into v_workspace_id;

  insert into public.commerce_workspace_members(workspace_id, user_id, role)
  values (v_workspace_id, v_user_id, 'owner');

  insert into public.commerce_stores(workspace_id, name, slug, status)
  values (v_workspace_id, btrim(p_name), 'main', 'draft');

  insert into public.commerce_inventory_locations(workspace_id, name)
  values (v_workspace_id, 'Main location');

  insert into public.commerce_sales_channels(workspace_id, kind, display_name, status)
  values
    (v_workspace_id, 'online_store', 'Online store', 'draft'),
    (v_workspace_id, 'social', 'Social orders', 'active'),
    (v_workspace_id, 'whatsapp', 'WhatsApp orders', 'active'),
    (v_workspace_id, 'pos', 'Point of sale', 'active');

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, metadata)
  values (
    v_workspace_id,
    v_user_id,
    'workspace.created',
    'workspace',
    jsonb_build_object('slug', p_slug, 'creation_mode', 'additional_business')
  );

  return v_workspace_id;
end;
$$;

revoke all on function commerce_private.create_additional_commerce_workspace_for_current_user(text,text,text)
  from public, anon, service_role;
grant usage on schema commerce_private to authenticated;
grant execute on function commerce_private.create_additional_commerce_workspace_for_current_user(text,text,text)
  to authenticated;

create or replace function public.create_additional_commerce_workspace(
  p_name text,
  p_slug text,
  p_currency text default 'NGN'
)
returns uuid
language sql
set search_path = ''
as $$
  select commerce_private.create_additional_commerce_workspace_for_current_user(
    p_name, p_slug, p_currency
  );
$$;

revoke all on function public.create_additional_commerce_workspace(text,text,text) from public, anon;
grant execute on function public.create_additional_commerce_workspace(text,text,text) to authenticated;

-- Invitation eligibility is scoped to the target workspace. An owner or staff
-- member of another business may also be invited into this workspace.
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
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_expires_at timestamptz := now() + interval '7 days';
  v_invitation_id uuid;
begin
  if v_user_id is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin']) then
    raise exception 'Not permitted to manage workspace invitations' using errcode = '42501';
  end if;

  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
    or char_length(v_email) > 254
    or p_role not in (
      'manager','cashier','staff','warehouse_operator','inventory_clerk',
      'purchasing_agent','purchasing_manager','finance_manager','accountant',
      'sales_agent','customer_support','analyst'
    )
    or p_token_hash is null
    or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invitation details' using errcode = '22023';
  end if;

  if exists (
    select 1
    from auth.users u
    join public.commerce_workspace_members wm on wm.user_id = u.id
    where lower(u.email) = v_email
      and wm.workspace_id = p_workspace_id
  ) then
    raise exception 'This account already belongs to this workspace' using errcode = '23505';
  end if;

  update public.commerce_workspace_invitations i
  set status = 'expired'
  where i.workspace_id = p_workspace_id
    and i.email = v_email
    and i.status = 'pending'
    and i.expires_at <= now();

  insert into public.commerce_workspace_invitations(
    workspace_id, email, role, token_hash, created_by, expires_at
  )
  values (
    p_workspace_id, v_email, p_role, p_token_hash, v_user_id, v_expires_at
  )
  returning commerce_workspace_invitations.id into v_invitation_id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  )
  values (
    p_workspace_id, v_user_id, 'workspace.invitation_created',
    'workspace_invitation', v_invitation_id,
    jsonb_build_object('role', p_role, 'expires_at', v_expires_at)
  );

  return query select v_invitation_id, v_expires_at;
end;
$$;

revoke all on function commerce_private.create_commerce_workspace_invitation_internal(uuid,text,text,text)
  from public, anon, service_role;
grant usage on schema commerce_private to authenticated;
grant execute on function commerce_private.create_commerce_workspace_invitation_internal(uuid,text,text,text)
  to authenticated;

create or replace function commerce_private.accept_commerce_workspace_invitation_internal(
  p_token_hash text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_email text;
  v_invitation public.commerce_workspace_invitations%rowtype;
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select lower(u.email)
  into v_email
  from auth.users u
  where u.id = v_user_id
    and u.email_confirmed_at is not null;

  if v_email is null then
    raise exception 'A verified email account is required' using errcode = '42501';
  end if;

  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invitation token' using errcode = '22023';
  end if;

  select i.*
  into v_invitation
  from public.commerce_workspace_invitations i
  where i.token_hash = p_token_hash
    and i.status = 'pending'
    and i.expires_at > now()
  for update;

  if not found then
    raise exception 'Invitation is invalid, expired, already used or revoked' using errcode = 'P0002';
  end if;

  if v_invitation.email <> v_email then
    raise exception 'Sign in with the email address that received this invitation' using errcode = '42501';
  end if;

  if exists (
    select 1
    from public.commerce_workspace_members wm
    where wm.user_id = v_user_id
      and wm.workspace_id = v_invitation.workspace_id
  ) then
    raise exception 'This account already belongs to this workspace' using errcode = '23505';
  end if;

  insert into public.commerce_workspace_members(workspace_id, user_id, role)
  values (v_invitation.workspace_id, v_user_id, v_invitation.role);

  update public.commerce_workspace_invitations i
  set status = 'accepted',
      accepted_by = v_user_id,
      accepted_at = now()
  where i.id = v_invitation.id;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  )
  values (
    v_invitation.workspace_id, v_user_id, 'workspace.invitation_accepted',
    'workspace_invitation', v_invitation.id,
    jsonb_build_object('role', v_invitation.role)
  );

  return v_invitation.workspace_id;
end;
$$;

revoke all on function commerce_private.accept_commerce_workspace_invitation_internal(text)
  from public, anon, service_role;
grant usage on schema commerce_private to authenticated;
grant execute on function commerce_private.accept_commerce_workspace_invitation_internal(text)
  to authenticated;
