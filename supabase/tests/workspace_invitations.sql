-- End-to-end database authorization tests for workspace invitations.
-- All fixtures are synthetic and the entire outer transaction rolls back.

begin;

insert into auth.users(
  id,aud,role,email,encrypted_password,email_confirmed_at,
  raw_app_meta_data,raw_user_meta_data,created_at,updated_at
) values
 ('d8800000-0000-4000-8000-000000000001','authenticated','authenticated','invite-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d8800000-0000-4000-8000-000000000002','authenticated','authenticated','invite-admin@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d8800000-0000-4000-8000-000000000003','authenticated','authenticated','invite-manager@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d8800000-0000-4000-8000-000000000004','authenticated','authenticated','invite-staff@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d8800000-0000-4000-8000-000000000005','authenticated','authenticated','new-manager@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d8800000-0000-4000-8000-000000000006','authenticated','authenticated','new-staff@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d8800000-0000-4000-8000-000000000007','authenticated','authenticated','wrong-email@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d8800000-0000-4000-8000-000000000008','authenticated','authenticated','unverified@example.invalid','',null,'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('d8800000-0000-4000-8000-000000000009','authenticated','authenticated','second-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now());

insert into public.commerce_workspaces(id,name,slug,default_currency,created_by)
values
 ('d8800000-0000-4000-8000-000000000101','Invitation Workspace A','invite-workspace-a','NGN','d8800000-0000-4000-8000-000000000001'),
 ('d8800000-0000-4000-8000-000000000102','Invitation Workspace B','invite-workspace-b','NGN','d8800000-0000-4000-8000-000000000009');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
 ('d8800000-0000-4000-8000-000000000101','d8800000-0000-4000-8000-000000000001','owner'),
 ('d8800000-0000-4000-8000-000000000101','d8800000-0000-4000-8000-000000000002','admin'),
 ('d8800000-0000-4000-8000-000000000101','d8800000-0000-4000-8000-000000000003','manager'),
 ('d8800000-0000-4000-8000-000000000101','d8800000-0000-4000-8000-000000000004','staff'),
 ('d8800000-0000-4000-8000-000000000102','d8800000-0000-4000-8000-000000000009','owner');

set local role authenticated;
select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_manager_invite uuid;
  v_staff_invite uuid;
  v_revoked_invite uuid;
  v_expired_invite uuid;
  v_unverified_invite uuid;
  v_denied boolean;
begin
  select id into v_manager_invite
  from public.create_commerce_workspace_invitation(
    'd8800000-0000-4000-8000-000000000101',
    'new-manager@example.invalid','manager',repeat('a',64)
  );
  select id into v_staff_invite
  from public.create_commerce_workspace_invitation(
    'd8800000-0000-4000-8000-000000000101',
    'new-staff@example.invalid','staff',repeat('b',64)
  );
  -- Operational roles exposed by the Team screen must remain invitable after
  -- the multi-business migration replaces the invitation RPC.
  perform public.create_commerce_workspace_invitation(
    'd8800000-0000-4000-8000-000000000101',
    'new-cashier@example.invalid','cashier',repeat('6',64)
  );
  perform public.create_commerce_workspace_invitation(
    'd8800000-0000-4000-8000-000000000101',
    'new-finance-manager@example.invalid','finance_manager',repeat('7',64)
  );
  select id into v_revoked_invite
  from public.create_commerce_workspace_invitation(
    'd8800000-0000-4000-8000-000000000101',
    'wrong-email@example.invalid','staff',repeat('c',64)
  );
  select id into v_expired_invite
  from public.create_commerce_workspace_invitation(
    'd8800000-0000-4000-8000-000000000101',
    'expired-user@example.invalid','staff',repeat('d',64)
  );
  select id into v_unverified_invite
  from public.create_commerce_workspace_invitation(
    'd8800000-0000-4000-8000-000000000101',
    'unverified@example.invalid','staff',repeat('e',64)
  );

  -- A member of Workspace B may also be invited into this distinct workspace.
  perform public.create_commerce_workspace_invitation(
    'd8800000-0000-4000-8000-000000000101',
    'second-owner@example.invalid','staff',repeat('9',64)
  );

  v_denied := false;
  begin
    perform public.create_commerce_workspace_invitation(
      'd8800000-0000-4000-8000-000000000101',
      'cannot-be-owner@example.invalid','owner',repeat('f',64)
    );
  exception when invalid_parameter_value then v_denied := true;
  end;
  if not v_denied then raise exception 'Invitation API granted a privileged owner role'; end if;

  v_denied := false;
  begin
    perform public.create_commerce_workspace_invitation(
      'd8800000-0000-4000-8000-000000000101',
      'invite-manager@example.invalid','staff',repeat('1',64)
    );
  exception when unique_violation then v_denied := true;
  end;
  if not v_denied then raise exception 'Invitation API allowed an existing member'; end if;

  if public.revoke_commerce_workspace_invitation(
    'd8800000-0000-4000-8000-000000000101',v_revoked_invite
  ) is not true then raise exception 'Owner could not revoke a pending invite'; end if;
  if not exists (
    select 1 from public.commerce_workspace_invitations
    where id=v_revoked_invite and status='revoked' and revoked_at is not null
  ) then raise exception 'Revocation was not persisted'; end if;
end;
$$;

-- Inspect the secret hash and expiry only from the privileged test harness.
reset role;
do $invite_hash_check$
begin
  if not exists (
    select 1 from public.commerce_workspace_invitations
    where email='new-manager@example.invalid'
      and token_hash=repeat('a',64)
      and expires_at > now()
      and expires_at <= now() + interval '7 days'
      and status='pending'
  ) then
    raise exception 'Invite token hash or seven-day expiry was not persisted';
  end if;
  if not exists (
    select 1 from public.commerce_workspace_invitations
    where email='new-cashier@example.invalid' and role='cashier'
      and token_hash=repeat('6',64) and status='pending'
  ) then raise exception 'Cashier invitation role was rejected or not persisted'; end if;
  if not exists (
    select 1 from public.commerce_workspace_invitations
    where email='new-finance-manager@example.invalid' and role='finance_manager'
      and token_hash=repeat('7',64) and status='pending'
  ) then raise exception 'Finance manager invitation role was rejected or not persisted'; end if;
end;
$invite_hash_check$;

-- Simulate an already-expired invite from the trusted test harness.
update public.commerce_workspace_invitations
set expires_at=now()-interval '1 second'
where token_hash=repeat('d',64);

set local role authenticated;
select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_count integer;
begin
  select count(id) into v_count
  from public.commerce_workspace_invitations
  where workspace_id='d8800000-0000-4000-8000-000000000101';
  if v_count <> 8 then raise exception 'Workspace admin can see % invitations; expected 8', v_count; end if;
end;
$$;

select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000003","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_count integer; v_denied boolean := false;
begin
  select count(id) into v_count from public.commerce_workspace_invitations;
  if v_count <> 0 then raise exception 'Manager can read owner/admin invitation records'; end if;
  begin
    perform public.create_commerce_workspace_invitation(
      'd8800000-0000-4000-8000-000000000101',
      'manager-created@example.invalid','staff',repeat('2',64)
    );
  exception when insufficient_privilege then v_denied := true;
  end;
  if not v_denied then raise exception 'Manager was allowed to issue an invite'; end if;
  v_denied := false;
  begin
    perform public.revoke_commerce_workspace_invitation(
      'd8800000-0000-4000-8000-000000000101',
      'd8800000-0000-4000-8000-000000000000'
    );
  exception when insufficient_privilege then v_denied := true;
  end;
  if not v_denied then raise exception 'Manager was allowed to revoke an invite'; end if;
end;
$$;

-- Matching verified email accepts exactly once and receives only the invited role.
select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000005',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000005","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_workspace uuid; v_denied boolean := false;
begin
  v_workspace := public.accept_commerce_workspace_invitation(repeat('a',64));
  if v_workspace <> 'd8800000-0000-4000-8000-000000000101'::uuid then
    raise exception 'Accepted invitation returned the wrong workspace';
  end if;
  if not exists (
    select 1 from public.commerce_workspace_members
    where workspace_id=v_workspace and user_id='d8800000-0000-4000-8000-000000000005' and role='manager'
  ) then raise exception 'Manager membership was not created'; end if;
  begin
    perform public.accept_commerce_workspace_invitation(repeat('a',64));
  exception when no_data_found then v_denied := true;
  end;
  if not v_denied then raise exception 'Accepted invite was reusable'; end if;
end;
$$;

-- An account that already owns Workspace B may join Workspace A without
-- losing its owner membership in Workspace B.
select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000009',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000009","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_workspace uuid;
  v_count integer;
begin
  v_workspace := public.accept_commerce_workspace_invitation(repeat('9',64));
  if v_workspace <> 'd8800000-0000-4000-8000-000000000101'::uuid then
    raise exception 'Existing member accepted an invitation into the wrong workspace';
  end if;
  if not exists (
    select 1 from public.commerce_workspace_members
    where workspace_id = 'd8800000-0000-4000-8000-000000000102'
      and user_id = 'd8800000-0000-4000-8000-000000000009'
      and role = 'owner'
  ) then raise exception 'Existing Workspace B owner membership was lost'; end if;
  if not exists (
    select 1 from public.commerce_workspace_members
    where workspace_id = 'd8800000-0000-4000-8000-000000000101'
      and user_id = 'd8800000-0000-4000-8000-000000000009'
      and role = 'staff'
  ) then raise exception 'Existing member did not receive the invited Workspace A role'; end if;
  select count(*) into v_count from public.commerce_workspaces;
  if v_count <> 2 then
    raise exception 'Multi-workspace member can read % workspaces; expected 2', v_count;
  end if;
end;
$$;

select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000007',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000007","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_denied boolean := false;
begin
  begin
    perform public.accept_commerce_workspace_invitation(repeat('b',64));
  exception when insufficient_privilege then v_denied := true;
  end;
  if not v_denied then raise exception 'A different email accepted an invitation'; end if;
end;
$$;

select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000008',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000008","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_denied boolean := false;
begin
  begin
    perform public.accept_commerce_workspace_invitation(repeat('e',64));
  exception when insufficient_privilege then v_denied := true;
  end;
  if not v_denied then raise exception 'Unverified email accepted an invitation'; end if;
end;
$$;

select set_config('request.jwt.claim.sub','d8800000-0000-4000-8000-000000000006',true);
select set_config('request.jwt.claims','{"sub":"d8800000-0000-4000-8000-000000000006","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_denied boolean := false;
begin
  begin
    perform public.accept_commerce_workspace_invitation(repeat('d',64));
  exception when no_data_found then v_denied := true;
  end;
  if not v_denied then raise exception 'An expired invitation was accepted'; end if;
  v_denied := false;
  begin
    perform public.accept_commerce_workspace_invitation(repeat('c',64));
  exception when no_data_found then v_denied := true;
  end;
  if not v_denied then raise exception 'A revoked invitation was accepted'; end if;
end;
$$;

reset role;
rollback;
