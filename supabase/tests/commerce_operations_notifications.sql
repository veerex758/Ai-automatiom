-- Operational notification acknowledgement is tenant-scoped, permission-checked,
-- idempotent and written to the audit ledger. Disposable CI only.
begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
  ('f3300000-0000-4000-8000-000000000001','authenticated','authenticated','notify-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('f3300000-0000-4000-8000-000000000002','authenticated','authenticated','notify-manager@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('f3300000-0000-4000-8000-000000000003','authenticated','authenticated','notify-staff@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('f3300000-0000-4000-8000-000000000004','authenticated','authenticated','notify-other-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values
  ('f3300000-0000-4000-8000-000000000101','Notification Test A','notification-test-a','f3300000-0000-4000-8000-000000000001','NGN'),
  ('f3300000-0000-4000-8000-000000000102','Notification Test B','notification-test-b','f3300000-0000-4000-8000-000000000004','NGN')
on conflict (id) do nothing;

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
  ('f3300000-0000-4000-8000-000000000101','f3300000-0000-4000-8000-000000000001','owner'),
  ('f3300000-0000-4000-8000-000000000101','f3300000-0000-4000-8000-000000000002','manager'),
  ('f3300000-0000-4000-8000-000000000101','f3300000-0000-4000-8000-000000000003','staff'),
  ('f3300000-0000-4000-8000-000000000102','f3300000-0000-4000-8000-000000000004','owner')
on conflict (workspace_id,user_id) do update set role=excluded.role;

set local role service_role;
insert into public.commerce_operations_notifications(id,workspace_id,notification_key,severity,title,details)
values
  ('f3300000-0000-4000-8000-000000000201','f3300000-0000-4000-8000-000000000101','finance-integrity-test','critical','Financial integrity warning','Synthetic acknowledgement regression'),
  ('f3300000-0000-4000-8000-000000000202','f3300000-0000-4000-8000-000000000101','stock-warning-test','warning','Stock threshold warning','Synthetic manager acknowledgement'),
  ('f3300000-0000-4000-8000-000000000203','f3300000-0000-4000-8000-000000000102','other-tenant-warning','warning','Other tenant warning','Must remain private')
on conflict (workspace_id,notification_key) do nothing;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','f3300000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"f3300000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_ok boolean;
begin
  v_ok := public.acknowledge_commerce_operations_notification(
    'f3300000-0000-4000-8000-000000000101',
    'f3300000-0000-4000-8000-000000000201'
  );
  if v_ok is not true then raise exception 'Workspace owner could not acknowledge their alert'; end if;

  v_ok := public.acknowledge_commerce_operations_notification(
    'f3300000-0000-4000-8000-000000000101',
    'f3300000-0000-4000-8000-000000000201'
  );
  if v_ok is not true then raise exception 'Repeated acknowledgement should be idempotently accepted'; end if;
end;
$$;

select set_config('request.jwt.claim.sub','f3300000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"f3300000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_ok boolean;
begin
  v_ok := public.acknowledge_commerce_operations_notification(
    'f3300000-0000-4000-8000-000000000101',
    'f3300000-0000-4000-8000-000000000202'
  );
  if v_ok is not true then raise exception 'Workspace manager with automation.read could not acknowledge an alert'; end if;
end;
$$;

select set_config('request.jwt.claim.sub','f3300000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"f3300000-0000-4000-8000-000000000003","role":"authenticated","aud":"authenticated"}',true);

do $$
begin
  begin
    perform public.acknowledge_commerce_operations_notification(
      'f3300000-0000-4000-8000-000000000101',
      'f3300000-0000-4000-8000-000000000201'
    );
    raise exception 'Ordinary staff acknowledged an operational alert';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub','f3300000-0000-4000-8000-000000000004',true);
select set_config('request.jwt.claims','{"sub":"f3300000-0000-4000-8000-000000000004","role":"authenticated","aud":"authenticated"}',true);

do $$
begin
  begin
    perform public.acknowledge_commerce_operations_notification(
      'f3300000-0000-4000-8000-000000000101',
      'f3300000-0000-4000-8000-000000000201'
    );
    raise exception 'An owner from another workspace acknowledged a foreign notification';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
set local role service_role;

do $$
declare v_ack_count integer; v_audit_count integer;
begin
  select count(*) into v_ack_count from public.commerce_operations_notifications
  where id in ('f3300000-0000-4000-8000-000000000201','f3300000-0000-4000-8000-000000000202')
    and acknowledged_at is not null
    and acknowledged_by in ('f3300000-0000-4000-8000-000000000001','f3300000-0000-4000-8000-000000000002');
  if v_ack_count <> 2 then raise exception 'Notification acknowledgement state was not persisted'; end if;

  select count(*) into v_audit_count from public.commerce_audit_logs
  where workspace_id='f3300000-0000-4000-8000-000000000101'
    and action='operations.notification_acknowledged'
    and entity_type='operations_notification';
  if v_audit_count <> 2 then raise exception 'Each notification must create exactly one audit event, got %',v_audit_count; end if;
end;
$$;

reset role;
rollback;
