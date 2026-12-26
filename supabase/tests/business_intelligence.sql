begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
  ('e6400000-0000-4000-8000-000000000001','authenticated','authenticated','bi-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('e6400000-0000-4000-8000-000000000002','authenticated','authenticated','bi-outsider@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('e6400000-0000-4000-8000-000000000101','Business Intelligence Test','business-intelligence-test','e6400000-0000-4000-8000-000000000001','NGN');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values ('e6400000-0000-4000-8000-000000000101','e6400000-0000-4000-8000-000000000001','owner');

insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('e6400000-0000-4000-8000-000000000401','e6400000-0000-4000-8000-000000000101','Main Warehouse');

insert into public.commerce_products(id,workspace_id,title,status)
values ('e6400000-0000-4000-8000-000000000501','e6400000-0000-4000-8000-000000000101','Business Intelligence Test Product','active');

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,cost_minor,currency)
values ('e6400000-0000-4000-8000-000000000601','e6400000-0000-4000-8000-000000000101','e6400000-0000-4000-8000-000000000501','BI-FORECAST-01','Default',500,200,'NGN');

insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values ('e6400000-0000-4000-8000-000000000101','e6400000-0000-4000-8000-000000000601','e6400000-0000-4000-8000-000000000401',3,0);

insert into public.commerce_customers(id,workspace_id,full_name,email)
values
  ('e6400000-0000-4000-8000-000000000701','e6400000-0000-4000-8000-000000000101','Repeat Buyer','repeat@example.invalid'),
  ('e6400000-0000-4000-8000-000000000702','e6400000-0000-4000-8000-000000000101','One-time Buyer','single@example.invalid');

insert into public.commerce_orders(
  id,workspace_id,customer_id,order_number,idempotency_key,status,payment_status,currency,
  subtotal_minor,total_minor,created_at,updated_at
)
values
  ('e6400000-0000-4000-8000-000000000801','e6400000-0000-4000-8000-000000000101','e6400000-0000-4000-8000-000000000701','BI-PAID-001','bi-paid-order-001','confirmed','paid','NGN',10000,10000,now()-interval '2 days',now()),
  ('e6400000-0000-4000-8000-000000000802','e6400000-0000-4000-8000-000000000101','e6400000-0000-4000-8000-000000000701','BI-PAID-002','bi-paid-order-002','confirmed','paid','NGN',9000,9000,now()-interval '10 days',now()),
  ('e6400000-0000-4000-8000-000000000803','e6400000-0000-4000-8000-000000000101','e6400000-0000-4000-8000-000000000702','BI-PAID-003','bi-paid-order-003','confirmed','paid','NGN',8000,8000,now()-interval '35 days',now()),
  ('e6400000-0000-4000-8000-000000000804','e6400000-0000-4000-8000-000000000101','e6400000-0000-4000-8000-000000000702','BI-PENDING-001','bi-pending-order-001','pending','pending','NGN',5000,5000,now()-interval '48 hours',now());

insert into public.commerce_order_items(
  workspace_id,order_id,variant_id,location_id,title_snapshot,sku_snapshot,quantity,unit_price_minor
)
values
  ('e6400000-0000-4000-8000-000000000101','e6400000-0000-4000-8000-000000000801','e6400000-0000-4000-8000-000000000601','e6400000-0000-4000-8000-000000000401','BI Forecast Product','BI-FORECAST-01',20,500),
  ('e6400000-0000-4000-8000-000000000101','e6400000-0000-4000-8000-000000000802','e6400000-0000-4000-8000-000000000601','e6400000-0000-4000-8000-000000000401','BI Forecast Product','BI-FORECAST-01',20,450),
  ('e6400000-0000-4000-8000-000000000101','e6400000-0000-4000-8000-000000000803','e6400000-0000-4000-8000-000000000601','e6400000-0000-4000-8000-000000000401','BI Forecast Product','BI-FORECAST-01',16,500);

-- A newly-created workspace receives the intelligence scan schedule as well
-- as the existing recovery and finance schedules.
do $$
begin
  if not exists (
    select 1 from public.commerce_automation_schedules
    where workspace_id='e6400000-0000-4000-8000-000000000101'
      and schedule_key='business_intelligence_scan'
      and interval_minutes=360
  ) then
    raise exception 'Business intelligence schedule was not seeded for a new workspace';
  end if;
end $$;

-- Refresh is reserved to the durable service-role worker.
select set_config('request.jwt.claims','{"role":"service_role"}',true);
set local role service_role;
select public.refresh_commerce_business_intelligence('e6400000-0000-4000-8000-000000000101');

do $$
declare v_forecast record; v_stock_recs integer; v_payment_recs integer;
begin
  select forecast_units_30d,available_units,incoming_units,shortage_units,confidence
    into v_forecast
  from public.commerce_business_demand_forecasts
  where workspace_id='e6400000-0000-4000-8000-000000000101'
    and variant_id='e6400000-0000-4000-8000-000000000601'
    and forecast_date=current_date;

  if not found then raise exception 'No persisted 30-day demand forecast was created'; end if;
  if v_forecast.forecast_units_30d<=0 or v_forecast.available_units<>3
    or v_forecast.incoming_units<>0 or v_forecast.shortage_units<=0 then
    raise exception 'Forecast did not account for paid sales, available stock and incoming stock';
  end if;
  if v_forecast.confidence not in ('low','medium','high') then
    raise exception 'Forecast confidence was not labelled';
  end if;

  select count(*) into v_stock_recs
  from public.commerce_business_recommendations
  where workspace_id='e6400000-0000-4000-8000-000000000101'
    and recommendation_key='stock-shortage:e6400000-0000-4000-8000-000000000601'
    and category='inventory' and status='open';
  if v_stock_recs<>1 then raise exception 'Projected stock shortage did not create one durable recommendation'; end if;

  select count(*) into v_payment_recs
  from public.commerce_business_recommendations
  where workspace_id='e6400000-0000-4000-8000-000000000101'
    and recommendation_key='payment-reminders' and category='payments' and status='open';
  if v_payment_recs<>1 then raise exception 'Old unpaid orders did not create one internal payment reminder recommendation'; end if;
end $$;

-- The authenticated owner sees aggregate business intelligence only.
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','e6400000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"e6400000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
declare v_data jsonb; v_repeat numeric; v_revenue bigint; v_forecasts integer; v_recs integer;
begin
  v_data:=public.get_commerce_business_intelligence('e6400000-0000-4000-8000-000000000101');
  v_revenue:=(v_data#>>'{sales,paid_revenue_minor}')::bigint;
  v_repeat:=(v_data#>>'{customers,repeat_rate_percent}')::numeric;
  v_forecasts:=jsonb_array_length(v_data->'forecasts');
  v_recs:=jsonb_array_length(v_data->'recommendations');

  if v_revenue<>19000 then raise exception 'Paid revenue aggregation was wrong: %',v_revenue; end if;
  if v_repeat<>50 then raise exception 'Repeat-purchase rate should be 50 percent, got %',v_repeat; end if;
  if v_forecasts<>1 or v_recs<2 then raise exception 'Business intelligence did not return forecasts and persisted recommendations'; end if;
  if v_data::text like '%repeat@example.invalid%' or v_data::text like '%single@example.invalid%' then
    raise exception 'Business intelligence exposed customer PII';
  end if;
end $$;

-- Resolve is an audited decision, not an automatic inventory or purchasing action.
do $$
declare v_recommendation uuid; v_before integer; v_after integer; v_result boolean;
begin
  select id into v_recommendation from public.commerce_business_recommendations
  where workspace_id='e6400000-0000-4000-8000-000000000101'
    and recommendation_key='stock-shortage:e6400000-0000-4000-8000-000000000601';
  select quantity_on_hand into v_before from public.commerce_inventory_levels
  where workspace_id='e6400000-0000-4000-8000-000000000101'
    and variant_id='e6400000-0000-4000-8000-000000000601'
    and location_id='e6400000-0000-4000-8000-000000000401';

  v_result:=public.resolve_commerce_business_recommendation(
    'e6400000-0000-4000-8000-000000000101',v_recommendation,'accepted'
  );
  if v_result is not true then raise exception 'A valid recommendation could not be accepted'; end if;
  select quantity_on_hand into v_after from public.commerce_inventory_levels
  where workspace_id='e6400000-0000-4000-8000-000000000101'
    and variant_id='e6400000-0000-4000-8000-000000000601'
    and location_id='e6400000-0000-4000-8000-000000000401';
  if v_after<>v_before then raise exception 'Accepting a recommendation changed inventory without an approved workflow'; end if;
end $$;

reset role;
do $$
begin
  if has_table_privilege('anon','public.commerce_business_demand_forecasts','SELECT')
    or has_table_privilege('anon','public.commerce_business_recommendations','SELECT') then
    raise exception 'Anonymous visitors must not read workspace intelligence tables';
  end if;
  if has_function_privilege('anon','public.refresh_commerce_business_intelligence(uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.refresh_commerce_business_intelligence(uuid)','EXECUTE') then
    raise exception 'Only the service worker may refresh business intelligence';
  end if;
  if not has_function_privilege('authenticated','public.get_commerce_business_intelligence(uuid)','EXECUTE') then
    raise exception 'Authenticated report readers cannot call the aggregate intelligence RPC';
  end if;
end $$;

-- A user with no membership cannot query another workspace's intelligence.
set local role authenticated;
select set_config('request.jwt.claim.sub','e6400000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"e6400000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);
do $$
declare v_denied boolean:=false;
begin
  begin
    perform public.get_commerce_business_intelligence('e6400000-0000-4000-8000-000000000101');
  exception when insufficient_privilege then
    v_denied:=true;
  end;
  if not v_denied then raise exception 'An unrelated user read another workspace intelligence'; end if;
end $$;

reset role;
rollback;
