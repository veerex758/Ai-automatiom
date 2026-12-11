begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('f7700000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-reconcile-test@example.invalid','',now(),'{\"provider\":\"email\",\"providers\":[\"email\"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('f7700000-0000-4000-8000-000000000101','Reconciliation Test','reconcile-test','f7700000-0000-4000-8000-000000000001','NGN');
insert into public.commerce_orders(id,workspace_id,order_number,idempotency_key,status,payment_status,currency,subtotal_minor,total_minor)
values ('f7700000-0000-4000-8000-000000000201','f7700000-0000-4000-8000-000000000101','REC-001','reconcile-payment-test-01','pending','pending','NGN',4500,4500);
insert into public.commerce_payment_attempts(
  id,workspace_id,order_id,provider,provider_reference,amount_minor,currency,status,next_reconciliation_at
)
values (
  'f7700000-0000-4000-8000-000000000301',
  'f7700000-0000-4000-8000-000000000101',
  'f7700000-0000-4000-8000-000000000201',
  'flutterwave','commerce-reconcile-ref-01',4500,'NGN','pending',now() - interval '1 minute'
);

set local role service_role;

do $$
declare
  v_job record;
  v_second_count integer;
  v_attempt_count integer;
  v_state text;
  v_next timestamptz;
begin
  select * into v_job from public.claim_commerce_payment_reconciliation_jobs(5);
  if v_job.payment_attempt_id <> 'f7700000-0000-4000-8000-000000000301'
    or v_job.reconciliation_attempts <> 1 then
    raise exception 'Due payment attempt was not claimed and incremented';
  end if;

  select count(*) into v_second_count
  from public.claim_commerce_payment_reconciliation_jobs(5);
  if v_second_count <> 0 then raise exception 'Claimed payment was returned again before its next retry time'; end if;

  select reconciliation_attempts, reconciliation_status, next_reconciliation_at
    into v_attempt_count, v_state, v_next
  from public.commerce_payment_attempts
  where id='f7700000-0000-4000-8000-000000000301';
  if v_attempt_count <> 1 or v_state <> 'pending' or v_next <= now() then
    raise exception 'Exponential retry schedule was not recorded';
  end if;

  update public.commerce_payment_attempts
  set reconciliation_attempts=11, next_reconciliation_at=now() - interval '1 minute'
  where id='f7700000-0000-4000-8000-000000000301';

  select * into v_job from public.claim_commerce_payment_reconciliation_jobs(5);
  if v_job.reconciliation_attempts <> 12 then raise exception 'Final bounded retry was not claimed'; end if;

  select reconciliation_status, next_reconciliation_at into v_state, v_next
  from public.commerce_payment_attempts
  where id='f7700000-0000-4000-8000-000000000301';
  if v_state <> 'manual_review' or v_next is not null then
    raise exception 'Retry exhaustion did not move the attempt to manual review';
  end if;
end;
$$;

reset role;
rollback;
