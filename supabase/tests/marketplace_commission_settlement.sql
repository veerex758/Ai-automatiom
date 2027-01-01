-- Marketplace commission and merchant statement regression.
-- Uses only synthetic fixtures in the disposable local CI database.
begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values ('e9900000-0000-4000-8000-000000000001','authenticated','authenticated','marketplace-finance-test@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('e9900000-0000-4000-8000-000000000101','Marketplace Finance Test','marketplace-finance-test','e9900000-0000-4000-8000-000000000001','NGN');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values ('e9900000-0000-4000-8000-000000000101','e9900000-0000-4000-8000-000000000001','owner');

insert into public.commerce_stores(id,workspace_id,name,slug,status)
values ('e9900000-0000-4000-8000-000000000501','e9900000-0000-4000-8000-000000000101','Marketplace Store','marketplace-store','active');

insert into public.commerce_orders(
  id,workspace_id,order_number,idempotency_key,status,payment_status,currency,subtotal_minor,total_minor
) values
  ('e9900000-0000-4000-8000-000000000201','e9900000-0000-4000-8000-000000000101',
   'MKT-TEST-001','marketplace-finance-order-001','pending','pending','NGN',12500,12500),
  ('e9900000-0000-4000-8000-000000000202','e9900000-0000-4000-8000-000000000101',
   'MKT-TEST-002','marketplace-finance-order-002','pending','pending','NGN',9900,9900);

insert into public.commerce_payment_attempts(
  id,workspace_id,order_id,provider,provider_reference,amount_minor,currency,status
) values
  ('e9900000-0000-4000-8000-000000000301','e9900000-0000-4000-8000-000000000101',
   'e9900000-0000-4000-8000-000000000201','paystack','marketplace-finance-reference-001',12500,'NGN','pending'),
  ('e9900000-0000-4000-8000-000000000302','e9900000-0000-4000-8000-000000000101',
   'e9900000-0000-4000-8000-000000000202','paystack','marketplace-finance-reference-002',9900,'NGN','pending');

set local role service_role;
do $$
declare
  v_result boolean;
begin
  perform public.record_commerce_marketplace_attribution(
    'e9900000-0000-4000-8000-000000000201',
    'e9900000-0000-4000-8000-000000000501',
    'marketplace-homepage-source',
    'marketplace-session-001',
    'marketplace-token-nonce-001',
    now()
  );

  v_result:=public.process_commerce_payment_webhook_v2(
    'paystack','marketplace-finance-event-001','marketplace-finance-reference-001',
    'succeeded',12500,'NGN',repeat('a',64)
  );
  if v_result is not true then raise exception 'Verified marketplace payment was not accepted'; end if;

  v_result:=public.process_commerce_payment_webhook_v2(
    'paystack','marketplace-finance-event-002','marketplace-finance-reference-002',
    'succeeded',9900,'NGN',repeat('b',64)
  );
  if v_result is not true then raise exception 'Verified direct storefront payment was not accepted'; end if;

  v_result:=public.process_commerce_payment_webhook_v2(
    'paystack','marketplace-finance-event-001','marketplace-finance-reference-001',
    'succeeded',12500,'NGN',repeat('a',64)
  );
  if v_result is not false then raise exception 'Duplicate marketplace webhook was not ignored'; end if;
end;
$$;
reset role;

do $$
declare
  v_commission public.commerce_marketplace_commissions%rowtype;
  v_debits bigint;
  v_credits bigint;
begin
  select * into v_commission from public.commerce_marketplace_commissions
  where order_id='e9900000-0000-4000-8000-000000000201';
  if not found then raise exception 'Attributed paid marketplace order did not assess commission'; end if;
  if v_commission.eligible_merchandise_minor<>12500
    or v_commission.rate_basis_points<>200
    or v_commission.commission_minor<>250
    or v_commission.status<>'earned' then
    raise exception 'Marketplace commission basis or 2 percent calculation is incorrect';
  end if;
  if (select count(*) from public.commerce_marketplace_commissions
      where order_id='e9900000-0000-4000-8000-000000000201')<>1 then
    raise exception 'Marketplace commission was duplicated';
  end if;
  if exists(select 1 from public.commerce_marketplace_commissions
    where order_id='e9900000-0000-4000-8000-000000000202') then
    raise exception 'Independent storefront order incorrectly incurred marketplace commission';
  end if;

  select coalesce(sum(l.debit_minor),0)::bigint,coalesce(sum(l.credit_minor),0)::bigint
  into v_debits,v_credits
  from public.commerce_platform_journal_lines l
  join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
  where e.source_type='marketplace_commission' and e.source_id=v_commission.id;
  if v_debits<>250 or v_credits<>250 then
    raise exception 'Marketplace commission journal did not balance: debits %, credits %',v_debits,v_credits;
  end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub','e9900000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"e9900000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_statement_id uuid;
  v_replayed_id uuid;
  v_statement public.commerce_merchant_settlements%rowtype;
begin
  v_statement_id:=public.create_commerce_merchant_settlement_statement(
    'e9900000-0000-4000-8000-000000000101',current_date,current_date
  );
  select * into v_statement from public.commerce_merchant_settlements where id=v_statement_id;
  if not found or v_statement.revision<>1
    or v_statement.eligible_marketplace_gmv_minor<>12500
    or v_statement.commission_minor<>250
    or v_statement.merchant_proceeds_minor<>12250 then
    raise exception 'Merchant settlement statement totals are incorrect';
  end if;

  v_replayed_id:=public.create_commerce_merchant_settlement_statement(
    'e9900000-0000-4000-8000-000000000101',current_date,current_date
  );
  if v_replayed_id<>v_statement_id
    or (select count(*) from public.commerce_merchant_settlements
      where workspace_id='e9900000-0000-4000-8000-000000000101'
        and period_start=current_date and period_end=current_date)<>1 then
    raise exception 'Idempotent settlement statement replay created or overwrote a revision';
  end if;
end;
$$;

reset role;
rollback;
