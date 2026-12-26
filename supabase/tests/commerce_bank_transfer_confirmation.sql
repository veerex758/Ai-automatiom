begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
 ('fa000000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-bank-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('fa000000-0000-4000-8000-000000000002','authenticated','authenticated','commerce-bank-staff@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('fa000000-0000-4000-8000-000000000101','Bank Transfer Test','bank-transfer-test','fa000000-0000-4000-8000-000000000001','NGN');
insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
 ('fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000001','owner'),
 ('fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000002','staff');

insert into public.commerce_orders(id,workspace_id,order_number,idempotency_key,status,payment_status,currency,subtotal_minor,total_minor)
values
 ('fa000000-0000-4000-8000-000000000301','fa000000-0000-4000-8000-000000000101','BANK-001','bank-transfer-idem-001','pending','pending','NGN',250000,250000),
 ('fa000000-0000-4000-8000-000000000302','fa000000-0000-4000-8000-000000000101','BANK-002','bank-transfer-idem-002','pending','pending','NGN',250000,250000),
 ('fa000000-0000-4000-8000-000000000303','fa000000-0000-4000-8000-000000000101','BANK-003','bank-transfer-idem-003','pending','pending','NGN',250000,250000),
 ('fa000000-0000-4000-8000-000000000304','fa000000-0000-4000-8000-000000000101','BANK-004','bank-transfer-idem-004','pending','pending','NGN',250000,250000);

insert into public.commerce_payment_attempts(id,workspace_id,order_id,provider,amount_minor,currency,status)
values
 ('fa000000-0000-4000-8000-000000000401','fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000301','bank_transfer',250000,'NGN','pending'),
 ('fa000000-0000-4000-8000-000000000402','fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000302','bank_transfer',250000,'NGN','pending'),
 ('fa000000-0000-4000-8000-000000000403','fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000303','bank_transfer',150000,'NGN','pending'),
 ('fa000000-0000-4000-8000-000000000404','fa000000-0000-4000-8000-000000000101','fa000000-0000-4000-8000-000000000304','bank_transfer',250000,'NGN','pending');

set local role authenticated;
select set_config('request.jwt.claim.sub','fa000000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"fa000000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_audit_count integer;
begin
  if public.confirm_commerce_bank_transfer_payment(
    'fa000000-0000-4000-8000-000000000101',
    'fa000000-0000-4000-8000-000000000301',
    'fa000000-0000-4000-8000-000000000401',
    'BANK-REF-2026-001'
  ) is not true then raise exception 'Valid bank transfer was not confirmed'; end if;

  if not exists (
    select 1 from public.commerce_orders
    where id='fa000000-0000-4000-8000-000000000301' and payment_status='paid'
  ) or not exists (
    select 1 from public.commerce_payment_attempts
    where id='fa000000-0000-4000-8000-000000000401'
      and status='succeeded' and provider_reference='BANK-REF-2026-001' and verified_at is not null
  ) then raise exception 'Bank transfer confirmation did not update the payment ledger atomically'; end if;

  -- Repeating the exact confirmation is idempotent and does not create a second audit row.
  if public.confirm_commerce_bank_transfer_payment(
    'fa000000-0000-4000-8000-000000000101',
    'fa000000-0000-4000-8000-000000000301',
    'fa000000-0000-4000-8000-000000000401',
    'BANK-REF-2026-001'
  ) is not true then raise exception 'Repeated bank transfer confirmation was not idempotent'; end if;
  select count(*) into v_audit_count from public.commerce_audit_logs
  where entity_id='fa000000-0000-4000-8000-000000000401'
    and action='payment.bank_transfer_confirmed';
  if v_audit_count <> 1 then raise exception 'Idempotent confirmation emitted duplicate audit events'; end if;

  -- A single statement reference cannot be reused for a different order.
  begin
    perform public.confirm_commerce_bank_transfer_payment(
      'fa000000-0000-4000-8000-000000000101',
      'fa000000-0000-4000-8000-000000000302',
      'fa000000-0000-4000-8000-000000000402',
      'BANK-REF-2026-001'
    );
    raise exception 'Duplicate bank reference was accepted';
  exception when unique_violation then null;
  end;
  if not exists (select 1 from public.commerce_orders where id='fa000000-0000-4000-8000-000000000302' and payment_status='pending')
    or not exists (select 1 from public.commerce_payment_attempts where id='fa000000-0000-4000-8000-000000000402' and status='pending') then
    raise exception 'Duplicate bank reference changed payment state';
  end if;

  -- Mismatched transfer amounts are rejected and stay pending.
  begin
    perform public.confirm_commerce_bank_transfer_payment(
      'fa000000-0000-4000-8000-000000000101',
      'fa000000-0000-4000-8000-000000000303',
      'fa000000-0000-4000-8000-000000000403',
      'BANK-REF-2026-003'
    );
    raise exception 'Mismatched bank transfer amount was accepted';
  exception when check_violation then null;
  end;
  if not exists (select 1 from public.commerce_orders where id='fa000000-0000-4000-8000-000000000303' and payment_status='pending') then
    raise exception 'Mismatched amount changed order payment status';
  end if;

  -- Ordinary staff cannot mark a bank transfer as received.
  perform set_config('request.jwt.claim.sub','fa000000-0000-4000-8000-000000000002',true);
  perform set_config('request.jwt.claims','{"sub":"fa000000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);
  begin
    perform public.confirm_commerce_bank_transfer_payment(
      'fa000000-0000-4000-8000-000000000101',
      'fa000000-0000-4000-8000-000000000304',
      'fa000000-0000-4000-8000-000000000404',
      'BANK-REF-2026-004'
    );
    raise exception 'Ordinary staff confirmed a bank transfer';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
rollback;
