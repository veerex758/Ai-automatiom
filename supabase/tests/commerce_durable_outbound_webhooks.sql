begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('d4600000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-outbound-test@example.invalid','',now(),
  '{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by)
values ('d4600000-0000-4000-8000-000000000101','Outbound Test Workspace','outbound-test-workspace','d4600000-0000-4000-8000-000000000001');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values ('d4600000-0000-4000-8000-000000000101','d4600000-0000-4000-8000-000000000001','owner');

set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);

insert into public.commerce_webhook_endpoints(
  id,workspace_id,label,url,event_types,secret_ciphertext,secret_iv,secret_auth_tag,created_by
)
values ('d4600000-0000-4000-8000-000000000201','d4600000-0000-4000-8000-000000000101',
  'Order sink','https://hooks.example.com/commerce',array['orders.created','orders.status_changed'],
  'ciphertext','aW5pdGlhbGl6ZXJv','YXV0aHRhZzEyMzQ1Njc4','d4600000-0000-4000-8000-000000000001');

insert into public.commerce_orders(id,workspace_id,order_number,idempotency_key,status,payment_status,currency,subtotal_minor,total_minor)
values ('d4600000-0000-4000-8000-000000000301','d4600000-0000-4000-8000-000000000101',
  'OUT-TEST-001','outbound-order-idem-001','pending','pending','NGN',2500,2500);

do $$
declare
  v_count integer;
  v_status text;
  v_claim record;
  v_outcome text;
begin
  select count(*) into v_count
  from public.commerce_outbound_webhook_deliveries
  where endpoint_id='d4600000-0000-4000-8000-000000000201'
    and event_type='orders.created';
  if v_count <> 1 then raise exception 'Order insert did not transactionally enqueue the webhook'; end if;

  if exists (
    select 1 from public.commerce_outbound_webhook_deliveries
    where endpoint_id='d4600000-0000-4000-8000-000000000201'
      and (payload ? 'email' or payload ? 'phone' or payload ? 'delivery_address')
  ) then
    raise exception 'Outbound webhook payload contains customer contact or delivery data';
  end if;

  select * into v_claim from public.claim_commerce_outbound_webhook_deliveries(5);
  if v_claim.delivery_id is null or v_claim.lease_token is null or v_claim.attempt_count <> 1 then
    raise exception 'The worker failed to claim the durable webhook delivery';
  end if;
  if v_claim.secret_ciphertext <> 'ciphertext' or v_claim.destination_url <> 'https://hooks.example.com/commerce' then
    raise exception 'The claim does not contain the endpoint delivery configuration';
  end if;

  v_outcome := public.finish_commerce_outbound_webhook_delivery(
    v_claim.delivery_id,v_claim.lease_token,false,503,'provider_unavailable'
  );
  if v_outcome <> 'retry' then raise exception 'Temporary HTTP failure did not schedule a retry'; end if;

  update public.commerce_outbound_webhook_deliveries
  set next_attempt_at=now()
  where id=v_claim.delivery_id;
  select * into v_claim from public.claim_commerce_outbound_webhook_deliveries(5);
  if v_claim.attempt_count <> 2 then raise exception 'Retry did not increment the attempt counter'; end if;

  update public.commerce_outbound_webhook_deliveries
  set attempt_count=12
  where id=v_claim.delivery_id;
  v_outcome := public.finish_commerce_outbound_webhook_delivery(
    v_claim.delivery_id,v_claim.lease_token,false,503,'retry_exhausted'
  );
  if v_outcome <> 'dead_letter' then raise exception 'Exhausted deliveries did not enter the dead-letter queue'; end if;

  select status into v_status from public.commerce_outbound_webhook_deliveries where id=v_claim.delivery_id;
  if v_status <> 'dead_letter' then raise exception 'Dead-letter status was not persisted'; end if;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','d4600000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"d4600000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_retried boolean;
  v_status text;
begin
  v_retried := public.retry_commerce_outbound_webhook_delivery(
    'd4600000-0000-4000-8000-000000000101',
    (select id from public.commerce_outbound_webhook_deliveries where status='dead_letter' limit 1)
  );
  if v_retried is not true then raise exception 'Owner could not manually replay a dead-letter delivery'; end if;

  select status into v_status from public.commerce_outbound_webhook_deliveries
  where status='queued' limit 1;
  if v_status <> 'queued' then raise exception 'Manual replay did not requeue the delivery'; end if;

  begin
    insert into public.commerce_webhook_endpoints(
      workspace_id,label,url,event_types,secret_ciphertext,secret_iv,secret_auth_tag
    ) values (
      'd4600000-0000-4000-8000-000000000101','Unauthorized endpoint',
      'https://attacker.example/hooks',array['orders.created'],'x','x','x'
    );
    raise exception 'Authenticated merchant directly inserted a webhook endpoint';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
rollback;
