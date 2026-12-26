begin;

set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);

do $$
declare
  v_id uuid;
  v_run record;
  v_heartbeat record;
  v_ok boolean;
begin
  perform public.report_commerce_worker_heartbeat(
    'payments-test-worker', true, 125, null, '{"processed":3}'::jsonb
  );
  perform public.report_commerce_worker_heartbeat(
    'payments-test-worker', false, 250, 'temporary_failure', '{"processed":1}'::jsonb
  );

  select * into v_heartbeat from public.commerce_worker_heartbeats
  where worker_name='payments-test-worker';
  if v_heartbeat.last_seen_at is null or v_heartbeat.last_success_at is null
    or v_heartbeat.last_failure_at is null or v_heartbeat.consecutive_failures <> 1
    or v_heartbeat.last_error_code <> 'temporary_failure' then
    raise exception 'Worker heartbeat did not retain success/failure state correctly';
  end if;

  v_id := public.start_commerce_backup_run('operations-test-run-001');
  if v_id is null then raise exception 'Backup run did not start'; end if;

  v_ok := public.finish_commerce_backup_run(
    'operations-test-run-001',
    'completed',
    's3://commerce-backups/test/backup.tar.gz.age',
    repeat('a',64),
    1024,
    null,
    2,
    8192,
    array['commerce-product-media','commerce-storefront-media']
  );
  if v_ok is not true then raise exception 'Backup completion was not recorded'; end if;

  v_ok := public.mark_commerce_backup_restore_verified(
    'operations-test-run-001',
    'disposable-restore-target'
  );
  if v_ok is not true then raise exception 'Restore verification was not recorded'; end if;

  select * into v_run from public.commerce_backup_runs
  where run_id='operations-test-run-001';
  if v_run.status <> 'restore_verified'
    or v_run.sha256 <> repeat('a',64)
    or v_run.storage_object_count <> 2
    or v_run.storage_bytes <> 8192
    or cardinality(v_run.storage_buckets) <> 2
    or v_run.restore_target_label <> 'disposable-restore-target'
    or v_run.restore_verified_at is null then
    raise exception 'Backup/restore evidence is incomplete';
  end if;

  v_id := public.start_commerce_backup_run('operations-test-run-002');
  v_ok := public.finish_commerce_backup_run(
    'operations-test-run-002','failed',null,null,null,'backup_io_failed',0,0,array[]::text[]
  );
  if v_ok is not true then raise exception 'Failed backup outcome was not recorded'; end if;

  begin
    perform public.finish_commerce_backup_run(
      'operations-test-run-002','completed','s3://wrong',repeat('b',64),1,null,0,0,array[]::text[]
    );
    raise exception 'Incomplete media coverage was accepted as a full backup';
  exception when invalid_parameter_value then null;
  end;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','d4700000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"d4700000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
begin
  begin
    perform public.report_commerce_worker_heartbeat('unauthorized-worker',true,1,null,'{}'::jsonb);
    raise exception 'Authenticated role updated worker heartbeat directly';
  exception when insufficient_privilege then null;
  end;

  begin
    perform public.start_commerce_backup_run('unauthorized-backup-run');
    raise exception 'Authenticated role started backup records directly';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
rollback;
