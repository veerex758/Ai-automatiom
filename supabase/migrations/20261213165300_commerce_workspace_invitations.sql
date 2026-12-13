-- Secure merchant staff invitation lifecycle.
-- Invites are issued only by owners/admins, are limited to existing non-privileged roles,
-- expire after seven days, and can be accepted only by the matching verified email.

create table public.commerce_workspace_invitations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  email text not null check (
    email = lower(btrim(email))
    and char_length(email) between 6 and 254
    and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ),
  role text not null check (role in ('manager', 'staff')),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked', 'expired')),
  created_by uuid not null references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_by uuid references auth.users(id) on delete set null,
  accepted_at timestamptz,
  revoked_at timestamptz,
  unique (id, workspace_id),
  check ((status = 'accepted') = (accepted_at is not null)),
  check ((status = 'accepted') = (accepted_by is not null)),
  check ((status = 'revoked') = (revoked_at is not null))
);

create unique index commerce_workspace_invitations_pending_email_uidx
  on public.commerce_workspace_invitations(workspace_id, email)
  where status = 'pending';

create index commerce_workspace_invitations_workspace_created_idx
  on public.commerce_workspace_invitations(workspace_id, created_at desc);

alter table public.commerce_workspace_invitations enable row level security;
revoke all on public.commerce_workspace_invitations from public, anon, authenticated;
grant select (
  id, workspace_id, email, role, status, created_by,
  created_at, expires_at, accepted_at, revoked_at
) on public.commerce_workspace_invitations to authenticated;

create policy "workspace owners and admins can read invitations"
  on public.commerce_workspace_invitations
  for select to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin'])));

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
    or p_role not in ('manager','staff')
    or p_token_hash is null
    or p_token_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid invitation details' using errcode = '22023';
  end if;

  -- This MVP uses one active workspace membership per user. Do not issue
  -- invites to accounts that already belong to another Commerce workspace.
  if exists (
    select 1
    from auth.users u
    join public.commerce_workspace_members wm on wm.user_id = u.id
    where lower(u.email) = v_email
  ) then
    raise exception 'This account already belongs to a Commerce workspace' using errcode = '23505';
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
    jsonb_build_object('email', v_email, 'role', p_role, 'expires_at', v_expires_at)
  );

  return query select v_invitation_id, v_expires_at;
end;
$$;

revoke all on function commerce_private.create_commerce_workspace_invitation_internal(uuid,text,text,text)
  from public, anon, service_role;
grant usage on schema commerce_private to authenticated;
grant execute on function commerce_private.create_commerce_workspace_invitation_internal(uuid,text,text,text)
  to authenticated;

create or replace function public.create_commerce_workspace_invitation(
  p_workspace_id uuid,
  p_email text,
  p_role text,
  p_token_hash text
)
returns table(id uuid, expires_at timestamptz)
language sql
set search_path = ''
as $$
  select * from commerce_private.create_commerce_workspace_invitation_internal(
    p_workspace_id, p_email, p_role, p_token_hash
  );
$$;

revoke all on function public.create_commerce_workspace_invitation(uuid,text,text,text) from public, anon;
grant execute on function public.create_commerce_workspace_invitation(uuid,text,text,text) to authenticated;

create or replace function commerce_private.revoke_commerce_workspace_invitation_internal(
  p_workspace_id uuid,
  p_invitation_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := (select auth.uid());
  v_email text;
  v_role text;
begin
  if v_user_id is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin']) then
    raise exception 'Not permitted to manage workspace invitations' using errcode = '42501';
  end if;

  update public.commerce_workspace_invitations i
  set status = case when i.expires_at <= now() then 'expired' else 'revoked' end,
      revoked_at = case when i.expires_at <= now() then null else now() end
  where i.id = p_invitation_id
    and i.workspace_id = p_workspace_id
    and i.status = 'pending'
  returning i.email, i.role into v_email, v_role;

  if not found then
    raise exception 'Pending invitation not found' using errcode = 'P0002';
  end if;

  insert into public.commerce_audit_logs(
    workspace_id, actor_user_id, action, entity_type, entity_id, metadata
  )
  values (
    p_workspace_id, v_user_id, 'workspace.invitation_revoked',
    'workspace_invitation', p_invitation_id,
    jsonb_build_object('email', v_email, 'role', v_role)
  );

  return true;
end;
$$;

revoke all on function commerce_private.revoke_commerce_workspace_invitation_internal(uuid,uuid)
  from public, anon, service_role;
grant execute on function commerce_private.revoke_commerce_workspace_invitation_internal(uuid,uuid)
  to authenticated;

create or replace function public.revoke_commerce_workspace_invitation(
  p_workspace_id uuid,
  p_invitation_id uuid
)
returns boolean
language sql
set search_path = ''
as $$
  select commerce_private.revoke_commerce_workspace_invitation_internal(
    p_workspace_id, p_invitation_id
  );
$$;

revoke all on function public.revoke_commerce_workspace_invitation(uuid,uuid) from public, anon;
grant execute on function public.revoke_commerce_workspace_invitation(uuid,uuid) to authenticated;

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
    select 1 from public.commerce_workspace_members wm
    where wm.user_id = v_user_id
  ) then
    raise exception 'This account already belongs to a Commerce workspace' using errcode = '23505';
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
    jsonb_build_object('email', v_email, 'role', v_invitation.role)
  );

  return v_invitation.workspace_id;
end;
$$;

revoke all on function commerce_private.accept_commerce_workspace_invitation_internal(text)
  from public, anon, service_role;
grant execute on function commerce_private.accept_commerce_workspace_invitation_internal(text)
  to authenticated;

create or replace function public.accept_commerce_workspace_invitation(
  p_token_hash text
)
returns uuid
language sql
set search_path = ''
as $$
  select commerce_private.accept_commerce_workspace_invitation_internal(p_token_hash);
$$;

revoke all on function public.accept_commerce_workspace_invitation(text) from public, anon;
grant execute on function public.accept_commerce_workspace_invitation(text) to authenticated;
