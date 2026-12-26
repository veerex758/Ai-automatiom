begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
 ('e1200000-0000-4000-8000-000000000001','authenticated','authenticated','biz-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('e1200000-0000-4000-8000-000000000002','authenticated','authenticated','biz-buyer@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('e1200000-0000-4000-8000-000000000003','authenticated','authenticated','biz-approver@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('e1200000-0000-4000-8000-000000000004','authenticated','authenticated','biz-warehouse@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('e1200000-0000-4000-8000-000000000005','authenticated','authenticated','biz-finance@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('e1200000-0000-4000-8000-000000000006','authenticated','authenticated','biz-sales@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('e1200000-0000-4000-8000-000000000101','Business Ops Test','business-ops-test','e1200000-0000-4000-8000-000000000001','NGN');
insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
 ('e1200000-0000-4000-8000-000000000101','e1200000-0000-4000-8000-000000000001','owner'),
 ('e1200000-0000-4000-8000-000000000101','e1200000-0000-4000-8000-000000000002','purchasing_agent'),
 ('e1200000-0000-4000-8000-000000000101','e1200000-0000-4000-8000-000000000003','purchasing_manager'),
 ('e1200000-0000-4000-8000-000000000101','e1200000-0000-4000-8000-000000000004','warehouse_operator'),
 ('e1200000-0000-4000-8000-000000000101','e1200000-0000-4000-8000-000000000005','finance_manager'),
 ('e1200000-0000-4000-8000-000000000101','e1200000-0000-4000-8000-000000000006','sales_agent');

insert into public.commerce_inventory_locations(id,workspace_id,name)
values
 ('e1200000-0000-4000-8000-000000000201','e1200000-0000-4000-8000-000000000101','Receiving Warehouse'),
 ('e1200000-0000-4000-8000-000000000202','e1200000-0000-4000-8000-000000000101','Retail Branch');
insert into public.commerce_products(id,workspace_id,title,status)
values ('e1200000-0000-4000-8000-000000000301','e1200000-0000-4000-8000-000000000101','Supplier Goods','active');
insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,cost_minor,currency)
values
 ('e1200000-0000-4000-8000-000000000302','e1200000-0000-4000-8000-000000000101',
  'e1200000-0000-4000-8000-000000000301','SUP-TEST-01','Default',2500,1000,'NGN'),
 ('e1200000-0000-4000-8000-000000000303','e1200000-0000-4000-8000-000000000101',
  'e1200000-0000-4000-8000-000000000301','SUP-TEST-02','Second variant',3500,1500,'NGN');
insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values
 ('e1200000-0000-4000-8000-000000000101','e1200000-0000-4000-8000-000000000302','e1200000-0000-4000-8000-000000000201',0,0),
 ('e1200000-0000-4000-8000-000000000101','e1200000-0000-4000-8000-000000000303','e1200000-0000-4000-8000-000000000201',0,0);

set local role authenticated;
select set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_supplier uuid;
  v_po uuid;
  v_invoice uuid;
  v_customer uuid;
  v_segment uuid;
  v_activity uuid;
  v_payment_account uuid;
  v_expense_account uuid;
  v_reconciliation uuid;
  v_bank_account uuid;
  v_journal uuid;
  v_reversal uuid;
  v_expense uuid;
  v_reports jsonb;
  v_statements jsonb;
  v_custom_role uuid;
  v_inventory integer;
  v_denied boolean;
  v_unbalanced bigint;
  v_job_id uuid;
  v_claim record;
  v_status text;
  v_retry_job uuid;
  v_lease_job uuid;
  v_receipt uuid;
  v_transfer uuid;
  v_lines jsonb;
  v_order uuid;
  v_history jsonb;
  v_batch_count uuid;
  v_balance_sheet_assets bigint;
  v_balance_sheet_claims bigint;
begin
  -- Supplier onboarding and purchasing initiation.
  v_supplier:=public.create_commerce_supplier(
    'e1200000-0000-4000-8000-000000000101',
    'Verified Test Supplier','Verified Test Supplier Ltd','supplier@example.invalid',
    '+234800000001','https://supplier.example.invalid','TIN-TEST-01',14,'Approved test supplier'
  );
  v_po:=public.create_commerce_purchase_order(
    'e1200000-0000-4000-8000-000000000101',
    v_supplier,'e1200000-0000-4000-8000-000000000201',
    current_date+7,'Multi-item first stock order',
    jsonb_build_array(
      jsonb_build_object('variant_id','e1200000-0000-4000-8000-000000000302','quantity',5,'unit_cost_minor',1000),
      jsonb_build_object('variant_id','e1200000-0000-4000-8000-000000000303','quantity',3,'unit_cost_minor',1500)
    )
  );
  perform public.submit_commerce_purchase_order('e1200000-0000-4000-8000-000000000101',v_po);
  v_denied:=false;
  begin
    perform public.decide_commerce_purchase_order('e1200000-0000-4000-8000-000000000101',v_po,'approved',null);
  exception when insufficient_privilege then v_denied:=true;
  end;
  if not v_denied then raise exception 'Purchasing agent approved their own purchase order'; end if;

  -- A separate purchasing manager approves; warehouse operator receives goods.
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000003',true);
  perform set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000003","role":"authenticated","aud":"authenticated"}',true);
  perform public.decide_commerce_purchase_order('e1200000-0000-4000-8000-000000000101',v_po,'approved','Price and vendor checked');

  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000004',true);
  perform set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000004","role":"authenticated","aud":"authenticated"}',true);
  v_lines:=jsonb_build_array(
    jsonb_build_object('item_id',(select id from public.commerce_purchase_order_items where purchase_order_id=v_po and variant_id='e1200000-0000-4000-8000-000000000302'),'quantity',2),
    jsonb_build_object('item_id',(select id from public.commerce_purchase_order_items where purchase_order_id=v_po and variant_id='e1200000-0000-4000-8000-000000000303'),'quantity',1)
  );
  v_receipt:=public.receive_commerce_purchase_order(
    'e1200000-0000-4000-8000-000000000101',v_po,v_lines,'First partial delivery'
  );
  if (select status from public.commerce_purchase_orders where id=v_po)<>'partially_received' then
    raise exception 'Partial goods receipt did not keep the purchase order open';
  end if;
  v_lines:=jsonb_build_array(
    jsonb_build_object('item_id',(select id from public.commerce_purchase_order_items where purchase_order_id=v_po and variant_id='e1200000-0000-4000-8000-000000000302'),'quantity',3),
    jsonb_build_object('item_id',(select id from public.commerce_purchase_order_items where purchase_order_id=v_po and variant_id='e1200000-0000-4000-8000-000000000303'),'quantity',2)
  );
  v_receipt:=public.receive_commerce_purchase_order(
    'e1200000-0000-4000-8000-000000000101',v_po,v_lines,'Second partial delivery'
  );

  select quantity_on_hand into v_inventory from public.commerce_inventory_levels
  where workspace_id='e1200000-0000-4000-8000-000000000101'
    and variant_id='e1200000-0000-4000-8000-000000000302'
    and location_id='e1200000-0000-4000-8000-000000000201';
  if v_inventory<>5 then raise exception 'Goods receipt did not post five units to the first SKU'; end if;
  if (select quantity_on_hand from public.commerce_inventory_levels
    where variant_id='e1200000-0000-4000-8000-000000000303'
      and location_id='e1200000-0000-4000-8000-000000000201')<>3 then
    raise exception 'Multi-item goods receipt did not post the second SKU';
  end if;
  v_denied:=false;
  begin
    perform public.receive_commerce_purchase_order(
      'e1200000-0000-4000-8000-000000000101',v_po,
      jsonb_build_array(jsonb_build_object(
        'item_id',(select id from public.commerce_purchase_order_items where purchase_order_id=v_po and variant_id='e1200000-0000-4000-8000-000000000302'),
        'quantity',1
      )),'Attempt to over-receive'
    );
  exception when check_violation then v_denied:=true;
  end;
  if not v_denied then raise exception 'Purchase receipt accepted quantities above the remaining ordered amount'; end if;

  -- Warehouse operators may receive and transfer stock but cannot post valuation adjustments.
  v_denied:=false;
  begin
    perform public.adjust_commerce_inventory(
      'e1200000-0000-4000-8000-000000000101',
      'e1200000-0000-4000-8000-000000000302',
      'e1200000-0000-4000-8000-000000000201',
      -1,
      'Unauthorized warehouse adjustment'
    );
  exception
    when insufficient_privilege or raise_exception then v_denied:=true;
  end;
  if not v_denied then raise exception 'Warehouse operator was allowed to adjust inventory valuation'; end if;

  -- Valuation adjustments remain restricted to the workspace owner/admin.
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);
  perform public.adjust_commerce_inventory(
    'e1200000-0000-4000-8000-000000000101',
    'e1200000-0000-4000-8000-000000000302',
    'e1200000-0000-4000-8000-000000000201',
    -1,
    'Damage reconciliation'
  );
  if not exists (
    select 1 from public.commerce_journal_entries
    where workspace_id='e1200000-0000-4000-8000-000000000101'
      and source_type='inventory_adjustment'
  ) then raise exception 'Inventory correction did not post its valuation journal'; end if;
  if (select status from public.commerce_purchase_orders where id=v_po)<>'received' then
    raise exception 'Fully received purchase order did not reach received status';
  end if;
  if exists (
    select 1
    from public.commerce_purchase_receipts receipt
    where receipt.workspace_id='e1200000-0000-4000-8000-000000000101'
      and receipt.purchase_order_id=v_po
      and not exists (
        select 1 from public.commerce_journal_entries je
        where je.workspace_id=receipt.workspace_id
          and je.source_type='purchase_receipt'
          and je.source_id=receipt.id
      )
  ) then raise exception 'Every goods receipt must create an inventory/GRNI journal'; end if;

  -- Finance records a supplier invoice and a partial supplier settlement.
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000005',true);
  perform set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000005","role":"authenticated","aud":"authenticated"}',true);
  v_invoice:=public.record_commerce_supplier_invoice(
    'e1200000-0000-4000-8000-000000000101',v_po,'INV-SUP-001',current_date,current_date+14,5000
  );
  select id into v_payment_account from public.commerce_chart_of_accounts
  where workspace_id='e1200000-0000-4000-8000-000000000101' and code='1000';
  perform public.record_commerce_supplier_payment(
    'e1200000-0000-4000-8000-000000000101',v_invoice,2000,'bank_transfer','SUP-PAY-001',v_payment_account
  );
  if (select status from public.commerce_supplier_invoices where id=v_invoice)<>'partially_paid' then
    raise exception 'Partial supplier payment status was not retained';
  end if;
  perform public.record_commerce_supplier_payment(
    'e1200000-0000-4000-8000-000000000101',v_invoice,3000,'bank_transfer','SUP-PAY-002',v_payment_account
  );
  if (select status from public.commerce_supplier_invoices where id=v_invoice)<>'paid' then
    raise exception 'Fully paid supplier invoice did not reach paid status';
  end if;

  -- Supplier edits and lifecycle changes remain tenant-scoped and auditable.
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000002',true);
  perform set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);
  perform public.update_commerce_supplier(
    'e1200000-0000-4000-8000-000000000101',v_supplier,
    'Verified Test Supplier Updated','Verified Test Supplier Holdings Ltd',
    'updated-supplier@example.invalid','+234800000099','https://supplier.example.invalid',
    'TIN-TEST-02','{"line1":"12 Commerce Avenue"}'::jsonb,30,'bank_transfer','inactive','Updated supplier record'
  );
  if (select status from public.commerce_suppliers where id=v_supplier)<>'inactive'
    or (select payment_terms_days from public.commerce_suppliers where id=v_supplier)<>30 then
    raise exception 'Supplier edit or deactivation was not persisted';
  end if;
  if exists (select 1 from public.commerce_audit_logs where workspace_id='e1200000-0000-4000-8000-000000000101'
    and entity_type='supplier' and entity_id=v_supplier and action='supplier.updated') then
    raise exception 'Purchasing agent unexpectedly read a restricted audit event';
  end if;

  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);
  if not exists (select 1 from public.commerce_audit_logs where workspace_id='e1200000-0000-4000-8000-000000000101'
    and entity_type='supplier' and entity_id=v_supplier and action='supplier.updated') then
    raise exception 'Supplier edit did not create an owner-visible audit event';
  end if;

  -- CRM stores auditable customer interactions and tag-based segments.
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000006',true);
  perform set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000006","role":"authenticated","aud":"authenticated"}',true);
  insert into public.commerce_customers(workspace_id,full_name,email,phone,tags,lifecycle_stage)
  values ('e1200000-0000-4000-8000-000000000101','Customer Example','buyer@example.invalid','+234800000002',array['vip','wholesale'],'vip')
  returning id into v_customer;
  v_activity:=public.add_commerce_customer_activity(
    'e1200000-0000-4000-8000-000000000101',v_customer,'call','Quarterly relationship review','Discussed recurring wholesale orders'
  );
  v_segment:=public.create_commerce_customer_segment(
    'e1200000-0000-4000-8000-000000000101','VIP wholesale','Customers tagged VIP','tags','vip'
  );
  if not exists (select 1 from public.commerce_customer_activities where id=v_activity and customer_id=v_customer) then
    raise exception 'CRM activity was not persisted';
  end if;
  if not exists (select 1 from public.commerce_customer_segment_members where segment_id=v_segment and customer_id=v_customer) then
    raise exception 'Tag-based segment did not enrol matching customer';
  end if;

  -- A CRM user can inspect only the selected customer's scoped order history.
  reset role;
  insert into public.commerce_orders(
    workspace_id,customer_id,order_number,idempotency_key,status,payment_status,currency,subtotal_minor,total_minor
  ) values (
    'e1200000-0000-4000-8000-000000000101',v_customer,'CRM-ORDER-001','crm-order-key-001',
    'fulfilled','paid','NGN',5000,5000
  ) returning id into v_order;
  insert into public.commerce_payment_attempts(
    workspace_id,order_id,provider,amount_minor,currency,status
  ) values (
    'e1200000-0000-4000-8000-000000000101',v_order,'cash',5000,'NGN','succeeded'
  );
  insert into public.commerce_order_items(
    workspace_id,order_id,variant_id,location_id,title_snapshot,sku_snapshot,quantity,unit_price_minor
  ) values (
    'e1200000-0000-4000-8000-000000000101',v_order,
    'e1200000-0000-4000-8000-000000000302','e1200000-0000-4000-8000-000000000201',
    'Supplier Goods','SUP-TEST-01',2,2500
  );
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000006',true);
  perform set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000006","role":"authenticated","aud":"authenticated"}',true);
  select coalesce(jsonb_agg(to_jsonb(h)),'[]'::jsonb) into v_history
  from public.get_commerce_customer_order_history(
    'e1200000-0000-4000-8000-000000000101',v_customer
  ) h;
  if jsonb_array_length(v_history)<>1 or v_history->0->>'order_number'<>'CRM-ORDER-001'
    or (v_history->0->>'item_count')::integer<>1 then
    raise exception 'CRM customer order history did not return the linked order and item count';
  end if;

  -- Sales agents can read CRM history but cannot read finance journals.
  -- Switch to the finance manager before asserting revenue and COGS postings.
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000005',true);
  perform set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000005","role":"authenticated","aud":"authenticated"}',true);

  if not exists (select 1 from public.commerce_journal_entries
    where workspace_id='e1200000-0000-4000-8000-000000000101'
      and source_type='order_payment' and source_id=v_order and status='posted') then
    raise exception 'Succeeded cash tender did not automatically post the sales revenue journal';
  end if;
  if not exists (select 1 from public.commerce_journal_entries
    where workspace_id='e1200000-0000-4000-8000-000000000101'
      and source_type='order_cogs' and source_id=v_order and status='posted') then
    raise exception 'Fulfilled order did not automatically post the COGS journal from unit cost';
  end if;
  if (select coalesce(sum(jl.debit_minor),0)
      from public.commerce_journal_entries je
      join public.commerce_journal_lines jl on jl.journal_entry_id=je.id and jl.workspace_id=je.workspace_id
      where je.workspace_id='e1200000-0000-4000-8000-000000000101'
        and je.source_type='order_cogs' and je.source_id=v_order)<>2000 then
    raise exception 'COGS journal did not use the two-unit saved cost snapshot';
  end if;

  -- Two-SKU transfer and cycle count are supported as atomic warehouse operations.
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000004',true);
  perform set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000004","role":"authenticated","aud":"authenticated"}',true);
  v_transfer:=public.create_commerce_inventory_transfer(
    'e1200000-0000-4000-8000-000000000101',
    'e1200000-0000-4000-8000-000000000201',
    'e1200000-0000-4000-8000-000000000202',
    jsonb_build_array(
      jsonb_build_object('variant_id','e1200000-0000-4000-8000-000000000302','quantity',1),
      jsonb_build_object('variant_id','e1200000-0000-4000-8000-000000000303','quantity',1)
    ),
    'Multi-SKU warehouse transfer'
  );
  perform public.dispatch_commerce_inventory_transfer('e1200000-0000-4000-8000-000000000101',v_transfer);
  perform public.receive_commerce_inventory_transfer('e1200000-0000-4000-8000-000000000101',v_transfer);
  if (select count(*) from public.commerce_inventory_transfer_items where transfer_id=v_transfer)<>2
    or (select quantity_on_hand from public.commerce_inventory_levels where variant_id='e1200000-0000-4000-8000-000000000302' and location_id='e1200000-0000-4000-8000-000000000202')<>1
    or (select quantity_on_hand from public.commerce_inventory_levels where variant_id='e1200000-0000-4000-8000-000000000303' and location_id='e1200000-0000-4000-8000-000000000202')<>1 then
    raise exception 'Multi-item warehouse transfer did not conserve and deliver both SKUs';
  end if;
  v_batch_count:=public.record_commerce_inventory_count_batch(
    'e1200000-0000-4000-8000-000000000101',
    'e1200000-0000-4000-8000-000000000201',
    jsonb_build_array(
      jsonb_build_object('variant_id','e1200000-0000-4000-8000-000000000302','counted_on_hand',2),
      jsonb_build_object('variant_id','e1200000-0000-4000-8000-000000000303','counted_on_hand',2)
    ),
    'Two-SKU cycle count'
  );
  if (select count(*) from public.commerce_inventory_count_lines where count_id=v_batch_count)<>2
    or (select quantity_on_hand from public.commerce_inventory_levels where variant_id='e1200000-0000-4000-8000-000000000302' and location_id='e1200000-0000-4000-8000-000000000201')<>2
    or (select quantity_on_hand from public.commerce_inventory_levels where variant_id='e1200000-0000-4000-8000-000000000303' and location_id='e1200000-0000-4000-8000-000000000201')<>2 then
    raise exception 'Multi-item inventory cycle count did not atomically reconcile all variants';
  end if;

  -- Manual journal entry and two-person expense approval remain balanced.
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000005',true);
  perform set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000005","role":"authenticated","aud":"authenticated"}',true);
  select id into v_expense_account from public.commerce_chart_of_accounts
  where workspace_id='e1200000-0000-4000-8000-000000000101' and code='6000';
  v_expense:=public.create_commerce_expense(
    'e1200000-0000-4000-8000-000000000101',current_date,'Office supplies','Packing materials',
    v_expense_account,v_payment_account,1200,'REC-EXP-001'
  );
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);
  v_journal:=public.approve_and_post_commerce_expense('e1200000-0000-4000-8000-000000000101',v_expense);
  if (select status from public.commerce_expenses where id=v_expense)<>'paid' then
    raise exception 'Expense approval did not post and settle the expense';
  end if;
  select count(*) into v_unbalanced
  from (
    select je.id from public.commerce_journal_entries je
    join public.commerce_journal_lines jl on jl.journal_entry_id=je.id and jl.workspace_id=je.workspace_id
    where je.workspace_id='e1200000-0000-4000-8000-000000000101' and je.status='posted'
    group by je.id
    having sum(jl.debit_minor)<>sum(jl.credit_minor)
  ) bad;
  if v_unbalanced<>0 then raise exception 'A posted journal entry is unbalanced'; end if;

  -- Service role bypasses RLS but must still be blocked by immutable-ledger triggers.
  reset role;
  set local role service_role;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  v_denied:=false;
  begin
    update public.commerce_journal_entries set description='tampered'
    where id=v_journal;
    raise exception 'Posted journal entry was editable';
  exception when object_not_in_prerequisite_state then v_denied:=true;
  end;
  if not v_denied then raise exception 'Posted ledger immutability was not enforced'; end if;

  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);
  v_reversal:=public.reverse_commerce_journal_entry(
    'e1200000-0000-4000-8000-000000000101',v_journal,'Correct the expense classification'
  );
  if (select status from public.commerce_journal_entries where id=v_journal)<>'reversed'
    or (select status from public.commerce_journal_entries where id=v_reversal)<>'posted' then
    raise exception 'Journal reversal did not atomically mark the original and post the reversing entry';
  end if;

  reset role;
  set local role service_role;
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
  v_denied:=false;
  begin
    update public.commerce_journal_entries set description='tampered after reversal'
    where id=v_journal;
    raise exception 'Reversed journal entry was editable';
  exception when object_not_in_prerequisite_state then v_denied:=true;
  end;
  if not v_denied then raise exception 'Reversed ledger immutability was not enforced'; end if;

  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

  -- Finance reporting sees a balanced trial balance; reconciliation requires matches.
  if (select coalesce(sum(debit_total_minor),0) from public.commerce_trial_balance
      where workspace_id='e1200000-0000-4000-8000-000000000101')
     <> (select coalesce(sum(credit_total_minor),0) from public.commerce_trial_balance
      where workspace_id='e1200000-0000-4000-8000-000000000101') then
    raise exception 'Trial balance is not balanced';
  end if;
  v_statements:=public.get_commerce_financial_statements(
    'e1200000-0000-4000-8000-000000000101',current_date,current_date
  );
  if coalesce((v_statements->>'period_balanced')::boolean,false) is not true
    or jsonb_typeof(v_statements->'profit_loss')<>'array'
    or jsonb_typeof(v_statements->'balance_sheet')<>'array'
    or v_statements->>'start_date'<>current_date::text then
    raise exception 'Date-scoped financial statements are incomplete or out of balance';
  end if;
  select coalesce(sum((entry->>'balance_minor')::bigint),0)
  into v_balance_sheet_assets
  from jsonb_array_elements(v_statements->'balance_sheet') entry
  where entry->>'account_type'='asset';
  select coalesce(sum((entry->>'balance_minor')::bigint),0)
  into v_balance_sheet_claims
  from jsonb_array_elements(v_statements->'balance_sheet') entry
  where entry->>'account_type' in ('liability','equity');
  if v_balance_sheet_assets<>v_balance_sheet_claims then
    raise exception 'As-of balance sheet does not balance: assets %, liabilities plus equity %',
      v_balance_sheet_assets,v_balance_sheet_claims;
  end if;
  v_bank_account:=public.create_commerce_bank_account(
    'e1200000-0000-4000-8000-000000000101','Test Bank','Test Bank','4455',v_payment_account,'NGN'
  );
  v_reconciliation:=public.create_commerce_bank_reconciliation(
    'e1200000-0000-4000-8000-000000000101',v_bank_account,current_date,current_date,0,5000
  );
  v_journal:=public.create_commerce_journal_entry(
    'e1200000-0000-4000-8000-000000000101',current_date,'Test bank deposit','BANK-DEP-001',
    jsonb_build_array(
      jsonb_build_object('account_id',v_payment_account,'debit_minor',5000,'credit_minor',0),
      jsonb_build_object('account_id',(select id from public.commerce_chart_of_accounts where workspace_id='e1200000-0000-4000-8000-000000000101' and code='4000'),'debit_minor',0,'credit_minor',5000)
    )
  );
  perform public.add_commerce_bank_statement_line(
    'e1200000-0000-4000-8000-000000000101',v_reconciliation,current_date,'Test bank deposit',5000,'BANK-DEP-001'
  );
  perform public.match_commerce_bank_statement_line(
    'e1200000-0000-4000-8000-000000000101',
    (select id from public.commerce_bank_statement_lines where reconciliation_id=v_reconciliation),
    (select id from public.commerce_journal_lines where journal_entry_id=v_journal and account_id=v_payment_account)
  );
  perform public.complete_commerce_bank_reconciliation('e1200000-0000-4000-8000-000000000101',v_reconciliation);

  -- Custom roles use explicit permissions, not implied broad access.
  v_custom_role:=public.create_commerce_workspace_role(
    'e1200000-0000-4000-8000-000000000101','Report Reader','report-reader','Read-only reporting',array['reports.read']
  );
  perform public.set_commerce_workspace_member_role(
    'e1200000-0000-4000-8000-000000000101','e1200000-0000-4000-8000-000000000006','custom',v_custom_role
  );
  reset role;
  set local role authenticated;
  perform set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000006',true);
  perform set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000006","role":"authenticated","aud":"authenticated"}',true);
  if not commerce_private.has_workspace_permission('e1200000-0000-4000-8000-000000000101','reports.read') then
    raise exception 'Custom role permission was not applied';
  end if;
  if commerce_private.has_workspace_permission('e1200000-0000-4000-8000-000000000101','finance.manage') then
    raise exception 'Custom reporting role gained finance privileges';
  end if;
  v_reports:=public.get_commerce_business_reports(
    'e1200000-0000-4000-8000-000000000101',current_date,current_date
  );
  if coalesce((v_reports->>'financials_restricted')::boolean,false) is not true
    or v_reports ? 'customer_email' then
    raise exception 'Analyst report exposed finance-only or customer-identifying information';
  end if;
end;
$$;

-- Exercise the service-only queue API, retry backoff and dead-letter alerts.
reset role;
set local role service_role;
select set_config('request.jwt.claims','{"role":"service_role"}',true);
update public.commerce_automation_schedules
set next_run_at=now()-interval '1 minute'
where workspace_id='e1200000-0000-4000-8000-000000000101' and schedule_key='purchase_order_review';
select public.enqueue_due_commerce_automation_jobs(20);

do $$
declare
  v_job record;
  v_retry_job uuid;
  v_lease_job uuid;
  v_status text;
begin
  select * into v_job from public.claim_commerce_operations_jobs('business-ops-test-worker',10) limit 1;
  if v_job.id is null then raise exception 'Due operations schedule did not enqueue a job'; end if;
  if public.complete_commerce_operations_job(v_job.id,'business-ops-test-worker') is not true then
    raise exception 'Worker could not complete its own leased job';
  end if;

  insert into public.commerce_operations_jobs(
    workspace_id,job_type,idempotency_key,payload,scheduled_at,max_attempts
  ) values (
    'e1200000-0000-4000-8000-000000000101','finance_integrity_check',
    'business-ops-retry-test','{}'::jsonb,now()-interval '1 minute',2
  ) returning id into v_retry_job;

  select * into v_job from public.claim_commerce_operations_jobs('business-ops-test-worker',20)
  where id=v_retry_job;
  if v_job.id is null or v_job.attempts<>1 then raise exception 'Operations retry test job was not claimed once'; end if;
  v_status:=public.fail_commerce_operations_job(v_job.id,'business-ops-test-worker','transient_network');
  if v_status<>'retry' then raise exception 'First operations failure did not schedule a retry'; end if;
  update public.commerce_operations_jobs set scheduled_at=now()-interval '1 second' where id=v_retry_job;
  select * into v_job from public.claim_commerce_operations_jobs('business-ops-test-worker',20)
  where id=v_retry_job;
  if v_job.id is null or v_job.attempts<>2 then raise exception 'Operations retry was not claimable for its final attempt'; end if;
  v_status:=public.fail_commerce_operations_job(v_job.id,'business-ops-test-worker','transient_network');
  if v_status<>'dead_letter' then raise exception 'Final operations failure did not enter dead-letter'; end if;
  if not exists (select 1 from public.commerce_operations_notifications
    where workspace_id='e1200000-0000-4000-8000-000000000101'
      and notification_key='dead-letter:'||v_retry_job::text and severity='critical') then
    raise exception 'Dead-letter transition did not emit a critical notification';
  end if;

  insert into public.commerce_operations_jobs(
    workspace_id,job_type,idempotency_key,payload,scheduled_at,max_attempts
  ) values (
    'e1200000-0000-4000-8000-000000000101','finance_integrity_check',
    'business-ops-expired-lease-test','{}'::jsonb,now()-interval '1 minute',1
  ) returning id into v_lease_job;
  select * into v_job from public.claim_commerce_operations_jobs('business-ops-test-worker',20)
  where id=v_lease_job;
  if v_job.id is null or v_job.attempts<>1 then raise exception 'Final-lease test job was not claimed'; end if;
  update public.commerce_operations_jobs
  set lease_expires_at=now()-interval '1 second'
  where id=v_lease_job;
  perform public.claim_commerce_operations_jobs('replacement-worker',20);
  if (select status from public.commerce_operations_jobs where id=v_lease_job)<>'dead_letter'
    or (select last_error_code from public.commerce_operations_jobs where id=v_lease_job)<>'lease_expired_final_attempt' then
    raise exception 'An expired final worker lease was not moved to dead-letter';
  end if;
  if not exists (select 1 from public.commerce_operations_notifications
    where workspace_id='e1200000-0000-4000-8000-000000000101'
      and notification_key='dead-letter:'||v_lease_job::text and severity='critical') then
    raise exception 'Expired final lease did not emit a critical notification';
  end if;
end;
$$;

-- Owners can requeue a dead-letter job, resetting attempts and clearing its failure state.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','e1200000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"e1200000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);
do $$
declare v_retry_job uuid;
begin
  select id into v_retry_job from public.commerce_operations_jobs
  where workspace_id='e1200000-0000-4000-8000-000000000101'
    and idempotency_key='business-ops-retry-test';
  if v_retry_job is null or public.retry_commerce_operations_job(
    'e1200000-0000-4000-8000-000000000101',v_retry_job
  ) is not true then
    raise exception 'Owner could not manually retry a dead-letter job';
  end if;
  if (select status from public.commerce_operations_jobs where id=v_retry_job)<>'queued'
    or (select attempts from public.commerce_operations_jobs where id=v_retry_job)<>0 then
    raise exception 'Manual dead-letter retry did not reset the job state';
  end if;
end;
$$;

reset role;
rollback;
