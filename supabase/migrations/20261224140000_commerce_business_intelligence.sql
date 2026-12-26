-- Business intelligence: persisted demand forecasts, actionable recommendations,
-- aggregate-only reports and a durable refresh job. No AI writes execute from this layer.

alter table public.commerce_automation_schedules
  drop constraint if exists commerce_automation_schedules_schedule_key_check;
alter table public.commerce_automation_schedules
  add constraint commerce_automation_schedules_schedule_key_check
  check (schedule_key in (
    'reservation_recovery','purchase_order_review','replenishment_scan',
    'finance_integrity_check','business_intelligence_scan'
  ));

alter table public.commerce_operations_jobs
  drop constraint if exists commerce_operations_jobs_job_type_check;
alter table public.commerce_operations_jobs
  add constraint commerce_operations_jobs_job_type_check
  check (job_type in (
    'reservation_recovery','purchase_order_review','replenishment_scan',
    'finance_integrity_check','business_intelligence_scan'
  ));

create table public.commerce_business_demand_forecasts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  variant_id uuid not null,
  forecast_date date not null,
  history_days integer not null check (history_days between 0 and 56),
  recent_units_28d integer not null default 0 check (recent_units_28d >= 0),
  prior_units_28d integer not null default 0 check (prior_units_28d >= 0),
  recent_sales_days integer not null default 0 check (recent_sales_days between 0 and 28),
  forecast_units_30d integer not null default 0 check (forecast_units_30d >= 0),
  available_units integer not null default 0 check (available_units >= 0),
  incoming_units integer not null default 0 check (incoming_units >= 0),
  shortage_units integer not null default 0 check (shortage_units >= 0),
  days_of_cover numeric(10,2),
  confidence text not null check (confidence in ('low','medium','high')),
  model_version text not null default 'weighted_velocity_v1',
  computed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (variant_id,workspace_id)
    references public.commerce_product_variants(id,workspace_id) on delete cascade,
  unique (workspace_id,variant_id,forecast_date)
);

create index commerce_business_forecasts_workspace_date_idx
  on public.commerce_business_demand_forecasts(workspace_id,forecast_date,shortage_units desc);

create table public.commerce_business_recommendations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  recommendation_key text not null check (char_length(recommendation_key) between 8 and 180),
  category text not null check (category in ('inventory','sales','customers','payments','profitability','operations')),
  severity text not null check (severity in ('info','warning','critical')),
  title text not null check (char_length(title) between 3 and 160),
  details text not null check (char_length(details) between 3 and 1200),
  suggested_action text not null check (char_length(suggested_action) between 3 and 700),
  evidence jsonb not null default '{}'::jsonb check (jsonb_typeof(evidence)='object'),
  status text not null default 'open' check (status in ('open','accepted','dismissed','completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  unique (workspace_id,recommendation_key)
);

create index commerce_business_recommendations_open_idx
  on public.commerce_business_recommendations(workspace_id,status,severity,created_at desc);

alter table public.commerce_business_demand_forecasts enable row level security;
alter table public.commerce_business_recommendations enable row level security;
revoke all on public.commerce_business_demand_forecasts from public,anon,authenticated;
revoke all on public.commerce_business_recommendations from public,anon,authenticated;
grant select on public.commerce_business_demand_forecasts to authenticated;
grant select on public.commerce_business_recommendations to authenticated;
grant all on public.commerce_business_demand_forecasts to service_role;
grant all on public.commerce_business_recommendations to service_role;

create policy commerce_business_forecasts_read
  on public.commerce_business_demand_forecasts for select to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'reports.read'));
create policy commerce_business_recommendations_read
  on public.commerce_business_recommendations for select to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'reports.read'));

create or replace function commerce_private.seed_commerce_automation_schedules()
returns trigger
language plpgsql
security definer
set search_path=''
as $seed$
begin
  insert into public.commerce_automation_schedules(workspace_id,schedule_key,interval_minutes,next_run_at)
  values
    (new.id,'reservation_recovery',15,now()+interval '15 minutes'),
    (new.id,'purchase_order_review',60,now()+interval '1 hour'),
    (new.id,'replenishment_scan',60,now()+interval '1 hour'),
    (new.id,'finance_integrity_check',1440,now()+interval '1 day'),
    (new.id,'business_intelligence_scan',360,now()+interval '6 hours')
  on conflict (workspace_id,schedule_key) do nothing;
  return new;
end;
$seed$;

insert into public.commerce_automation_schedules(workspace_id,schedule_key,interval_minutes,next_run_at)
select w.id,'business_intelligence_scan',360,now()+interval '6 hours'
from public.commerce_workspaces w
on conflict (workspace_id,schedule_key) do nothing;

create or replace function public.refresh_commerce_business_intelligence(p_workspace_id uuid)
returns jsonb
language plpgsql
security definer
set search_path=''
as $refresh$
declare
  v_forecasts integer:=0;
  v_recommendations integer:=0;
  v_current_revenue bigint:=0;
  v_previous_revenue bigint:=0;
  v_pending_orders integer:=0;
  v_customer_count integer:=0;
  v_repeat_count integer:=0;
  v_repeat_rate numeric:=0;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Only the operations worker may refresh business intelligence' using errcode='42501';
  end if;
  if p_workspace_id is null or not exists (
    select 1 from public.commerce_workspaces w where w.id=p_workspace_id
  ) then
    raise exception 'Workspace not found' using errcode='23503';
  end if;

  with sales as (
    select
      oi.variant_id,
      coalesce(sum(oi.quantity) filter (
        where o.created_at >= (current_date-28)::timestamptz
          and o.created_at < current_date::timestamptz
      ),0)::integer as recent_units,
      coalesce(sum(oi.quantity) filter (
        where o.created_at >= (current_date-56)::timestamptz
          and o.created_at < (current_date-28)::timestamptz
      ),0)::integer as prior_units,
      count(distinct o.created_at::date) filter (
        where o.created_at >= (current_date-28)::timestamptz
          and o.created_at < current_date::timestamptz
      )::integer as recent_days
    from public.commerce_order_items oi
    join public.commerce_orders o
      on o.id=oi.order_id and o.workspace_id=oi.workspace_id
    where oi.workspace_id=p_workspace_id
      and o.payment_status='paid'
      and o.created_at >= (current_date-56)::timestamptz
      and o.created_at < current_date::timestamptz
    group by oi.variant_id
  ),
  stock as (
    select il.variant_id,
      greatest(0,coalesce(sum(il.quantity_on_hand-il.quantity_reserved),0))::integer as available_units
    from public.commerce_inventory_levels il
    where il.workspace_id=p_workspace_id
    group by il.variant_id
  ),
  incoming as (
    select poi.variant_id,
      greatest(0,coalesce(sum(poi.quantity_ordered-poi.quantity_received),0))::integer as incoming_units
    from public.commerce_purchase_order_items poi
    join public.commerce_purchase_orders po
      on po.id=poi.purchase_order_id and po.workspace_id=poi.workspace_id
    where poi.workspace_id=p_workspace_id
      and po.status in ('approved','partially_received','overdue')
      and (po.expected_at is null or po.expected_at<=current_date+30)
    group by poi.variant_id
  ),
  forecast_source as (
    select
      pv.id as variant_id,
      coalesce(s.recent_units,0) as recent_units,
      coalesce(s.prior_units,0) as prior_units,
      coalesce(s.recent_days,0) as recent_days,
      coalesce(st.available_units,0) as available_units,
      coalesce(i.incoming_units,0) as incoming_units,
      case when coalesce(s.prior_units,0)>0
        then greatest(0.75,least(1.25,s.recent_units::numeric/nullif(s.prior_units,0)))
        else 1::numeric end as trend_factor
    from public.commerce_product_variants pv
    join public.commerce_products p
      on p.id=pv.product_id and p.workspace_id=pv.workspace_id
    left join sales s on s.variant_id=pv.id
    left join stock st on st.variant_id=pv.id
    left join incoming i on i.variant_id=pv.id
    where pv.workspace_id=p_workspace_id and p.status='active'
  ),
  calculated as (
    select *,
      greatest(0,ceil(
        ((recent_units::numeric*0.7+prior_units::numeric*0.3)/28.0)
        * trend_factor * 30.0
      ))::integer as forecast_units
    from forecast_source
  ),
  persisted as (
    insert into public.commerce_business_demand_forecasts(
      workspace_id,variant_id,forecast_date,history_days,recent_units_28d,prior_units_28d,
      recent_sales_days,forecast_units_30d,available_units,incoming_units,shortage_units,
      days_of_cover,confidence,model_version,computed_at,updated_at
    )
    select p_workspace_id,c.variant_id,current_date,56,c.recent_units,c.prior_units,c.recent_days,
      c.forecast_units,c.available_units,c.incoming_units,
      greatest(0,c.forecast_units-c.available_units-c.incoming_units),
      case when c.forecast_units>0
        then round(c.available_units::numeric/(c.forecast_units::numeric/30.0),2)
        else null end,
      case when c.recent_days>=18 then 'high'
        when c.recent_days>=7 then 'medium' else 'low' end,
      'weighted_velocity_v1',now(),now()
    from calculated c
    on conflict (workspace_id,variant_id,forecast_date) do update set
      history_days=excluded.history_days,
      recent_units_28d=excluded.recent_units_28d,
      prior_units_28d=excluded.prior_units_28d,
      recent_sales_days=excluded.recent_sales_days,
      forecast_units_30d=excluded.forecast_units_30d,
      available_units=excluded.available_units,
      incoming_units=excluded.incoming_units,
      shortage_units=excluded.shortage_units,
      days_of_cover=excluded.days_of_cover,
      confidence=excluded.confidence,
      model_version=excluded.model_version,
      computed_at=now(),updated_at=now()
    returning id
  )
  select count(*) into v_forecasts from persisted;

  -- Stock recommendations are suggestions only. They never create or receive
  -- purchase orders and never mutate inventory quantities.
  insert into public.commerce_business_recommendations(
    workspace_id,recommendation_key,category,severity,title,details,suggested_action,evidence
  )
  select p_workspace_id,
    'stock-shortage:'||f.variant_id::text,
    'inventory',
    case when f.shortage_units>=greatest(5,f.forecast_units_30d/2) then 'critical' else 'warning' end,
    'Projected stock shortage in the next 30 days',
    p.title||' ('||coalesce(nullif(pv.sku,''),'no SKU')||') is forecast to need '
      ||f.forecast_units_30d||' units over 30 days, with '
      ||f.available_units||' available and '||f.incoming_units||' incoming. Estimated shortage: '
      ||f.shortage_units||' units. Forecast confidence: '||f.confidence||'.',
    'Review the forecast, supplier lead time and reorder rule, then create a purchase order if appropriate. No stock is changed automatically.',
    jsonb_build_object(
      'variant_id',f.variant_id,'forecast_units_30d',f.forecast_units_30d,
      'available_units',f.available_units,'incoming_units',f.incoming_units,
      'shortage_units',f.shortage_units,'confidence',f.confidence,'forecast_date',f.forecast_date
    )
  from public.commerce_business_demand_forecasts f
  join public.commerce_product_variants pv on pv.id=f.variant_id and pv.workspace_id=f.workspace_id
  join public.commerce_products p on p.id=pv.product_id and p.workspace_id=pv.workspace_id
  where f.workspace_id=p_workspace_id and f.forecast_date=current_date and f.shortage_units>0
  on conflict (workspace_id,recommendation_key) do update set
    severity=excluded.severity,title=excluded.title,details=excluded.details,
    suggested_action=excluded.suggested_action,evidence=excluded.evidence,updated_at=now()
  where public.commerce_business_recommendations.status='open';
  get diagnostics v_recommendations=row_count;

  select coalesce(sum(o.total_minor),0) into v_current_revenue
  from public.commerce_orders o where o.workspace_id=p_workspace_id
    and o.payment_status='paid' and o.created_at>=(current_date-30)::timestamptz
    and o.created_at<current_date::timestamptz;
  select coalesce(sum(o.total_minor),0) into v_previous_revenue
  from public.commerce_orders o where o.workspace_id=p_workspace_id
    and o.payment_status='paid' and o.created_at>=(current_date-60)::timestamptz
    and o.created_at<(current_date-30)::timestamptz;

  if v_previous_revenue>0 and v_current_revenue<v_previous_revenue*0.8 then
    insert into public.commerce_business_recommendations(
      workspace_id,recommendation_key,category,severity,title,details,suggested_action,evidence
    ) values (
      p_workspace_id,'sales-decline-30d','sales','warning',
      'Paid revenue is down more than 20% versus the previous 30 days',
      'Paid revenue for the most recent 30 complete days is '
        ||round((100.0*(v_previous_revenue-v_current_revenue)/v_previous_revenue),1)
        ||'% below the preceding 30-day period.',
      'Compare channel performance, bestselling products and stock availability before changing prices or promotions.',
      jsonb_build_object('current_revenue_minor',v_current_revenue,'previous_revenue_minor',v_previous_revenue)
    )
    on conflict (workspace_id,recommendation_key) do update set
      details=excluded.details,evidence=excluded.evidence,updated_at=now()
    where public.commerce_business_recommendations.status='open';
    v_recommendations:=v_recommendations+1;
  end if;

  select count(*) into v_pending_orders
  from public.commerce_orders o where o.workspace_id=p_workspace_id
    and o.payment_status='pending' and o.status not in ('cancelled','fulfilled')
    and o.created_at<=now()-interval '24 hours';
  if v_pending_orders>0 then
    insert into public.commerce_business_recommendations(
      workspace_id,recommendation_key,category,severity,title,details,suggested_action,evidence
    ) values (
      p_workspace_id,'payment-reminders','payments','warning',
      'Orders are awaiting payment',
      v_pending_orders||' unpaid orders are at least 24 hours old. The reminder scan does not contact customers automatically.',
      'Review payment verification first. Send a payment reminder only through a configured channel and to customers with recorded order-update consent.',
      jsonb_build_object('pending_orders_older_than_24h',v_pending_orders,'scanned_at',now())
    )
    on conflict (workspace_id,recommendation_key) do update set
      details=excluded.details,evidence=excluded.evidence,updated_at=now()
    where public.commerce_business_recommendations.status='open';
    v_recommendations:=v_recommendations+1;
  end if;

  with customer_orders as (
    select o.customer_id,count(*) as paid_orders
    from public.commerce_orders o
    where o.workspace_id=p_workspace_id and o.payment_status='paid'
      and o.customer_id is not null and o.created_at>=(current_date-90)::timestamptz
    group by o.customer_id
  )
  select count(*)::integer,count(*) filter(where paid_orders>1)::integer
  into v_customer_count,v_repeat_count from customer_orders;
  v_repeat_rate:=case when v_customer_count>0 then v_repeat_count::numeric/v_customer_count else 0 end;

  if v_customer_count>=10 and v_repeat_rate<0.20 then
    insert into public.commerce_business_recommendations(
      workspace_id,recommendation_key,category,severity,title,details,suggested_action,evidence
    ) values (
      p_workspace_id,'customer-retention-90d','customers','info',
      'Repeat purchase activity is relatively low',
      round((v_repeat_rate*100),1)||'% of paying customers made more than one purchase during the last 90 days.',
      'Review customer feedback and product availability. Use an approved marketing template only for customers with explicit marketing consent.',
      jsonb_build_object('paying_customers_90d',v_customer_count,'repeat_customers_90d',v_repeat_count,'repeat_rate',v_repeat_rate)
    )
    on conflict (workspace_id,recommendation_key) do update set
      details=excluded.details,evidence=excluded.evidence,updated_at=now()
    where public.commerce_business_recommendations.status='open';
    v_recommendations:=v_recommendations+1;
  end if;

  return jsonb_build_object(
    'workspace_id',p_workspace_id,'forecasts_upserted',v_forecasts,
    'recommendations_upserted',v_recommendations,'scanned_at',now()
  );
end;
$refresh$;
revoke all on function public.refresh_commerce_business_intelligence(uuid) from public,anon,authenticated;
grant execute on function public.refresh_commerce_business_intelligence(uuid) to service_role;

create or replace function public.get_commerce_business_intelligence(p_workspace_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path=''
as $intelligence$
declare
  v_currency text;
  v_current_revenue bigint:=0;
  v_previous_revenue bigint:=0;
  v_paid_orders integer:=0;
  v_cancelled_orders integer:=0;
  v_customers integer:=0;
  v_repeat_customers integer:=0;
  v_sales jsonb;
  v_customer_metrics jsonb;
  v_top_products jsonb;
  v_channels jsonb;
  v_daily jsonb;
  v_forecasts jsonb;
  v_recommendations jsonb;
  v_financials jsonb:=null;
  v_pending_reminders integer:=0;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'reports.read');

  select w.default_currency into v_currency
  from public.commerce_workspaces w where w.id=p_workspace_id;
  if not found then raise exception 'Workspace not found' using errcode='23503'; end if;

  select coalesce(sum(o.total_minor),0),count(*)::integer,
    count(*) filter(where o.status='cancelled')::integer
  into v_current_revenue,v_paid_orders,v_cancelled_orders
  from public.commerce_orders o
  where o.workspace_id=p_workspace_id and o.payment_status='paid'
    and o.created_at>=(current_date-30)::timestamptz and o.created_at<current_date::timestamptz;

  select coalesce(sum(o.total_minor),0) into v_previous_revenue
  from public.commerce_orders o
  where o.workspace_id=p_workspace_id and o.payment_status='paid'
    and o.created_at>=(current_date-60)::timestamptz and o.created_at<(current_date-30)::timestamptz;

  select coalesce(jsonb_agg(jsonb_build_object(
    'day',d.day,'paid_orders',d.order_count,'paid_revenue_minor',d.revenue_minor
  ) order by d.day),'[]'::jsonb) into v_daily
  from (
    select gs::date as day,
      count(o.id)::integer as order_count,
      coalesce(sum(o.total_minor),0)::bigint as revenue_minor
    from generate_series(current_date-29,current_date-1,interval '1 day') gs
    left join public.commerce_orders o on o.workspace_id=p_workspace_id
      and o.payment_status='paid' and o.created_at>=gs
      and o.created_at<gs+interval '1 day'
    group by gs
  ) d;

  select coalesce(jsonb_agg(jsonb_build_object(
    'channel',coalesce(sc.display_name,'Unattributed'),
    'paid_orders',x.order_count,'revenue_minor',x.revenue_minor
  ) order by x.revenue_minor desc),'[]'::jsonb) into v_channels
  from (
    select o.channel_id,count(*)::integer as order_count,coalesce(sum(o.total_minor),0)::bigint as revenue_minor
    from public.commerce_orders o
    where o.workspace_id=p_workspace_id and o.payment_status='paid'
      and o.created_at>=(current_date-30)::timestamptz and o.created_at<current_date::timestamptz
    group by o.channel_id
  ) x
  left join public.commerce_sales_channels sc on sc.id=x.channel_id and sc.workspace_id=p_workspace_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'product',x.title,'units',x.units,'revenue_minor',x.revenue_minor
  ) order by x.revenue_minor desc),'[]'::jsonb) into v_top_products
  from (
    select oi.title_snapshot as title,sum(oi.quantity)::integer as units,
      sum(oi.quantity::bigint*oi.unit_price_minor)::bigint as revenue_minor
    from public.commerce_order_items oi
    join public.commerce_orders o on o.id=oi.order_id and o.workspace_id=oi.workspace_id
    where oi.workspace_id=p_workspace_id and o.payment_status='paid'
      and o.created_at>=(current_date-30)::timestamptz and o.created_at<current_date::timestamptz
    group by oi.title_snapshot order by revenue_minor desc limit 8
  ) x;

  with customer_orders as (
    select o.customer_id,count(*) as paid_orders
    from public.commerce_orders o
    where o.workspace_id=p_workspace_id and o.payment_status='paid'
      and o.customer_id is not null and o.created_at>=(current_date-90)::timestamptz
    group by o.customer_id
  )
  select count(*)::integer,count(*) filter(where paid_orders>1)::integer
  into v_customers,v_repeat_customers from customer_orders;

  select count(*)::integer into v_pending_reminders
  from public.commerce_orders o
  where o.workspace_id=p_workspace_id and o.payment_status='pending'
    and o.status not in ('cancelled','fulfilled') and o.created_at<=now()-interval '24 hours';

  select coalesce(jsonb_agg(jsonb_build_object(
    'product',x.title,'sku',x.sku,
    'forecast_units_30d',x.forecast_units_30d,'available_units',x.available_units,
    'incoming_units',x.incoming_units,'shortage_units',x.shortage_units,
    'days_of_cover',x.days_of_cover,'confidence',x.confidence,'computed_at',x.computed_at
  ) order by x.shortage_units desc,x.forecast_units_30d desc),'[]'::jsonb)
  into v_forecasts
  from (
    select p.title,pv.sku,f.forecast_units_30d,f.available_units,f.incoming_units,
      f.shortage_units,f.days_of_cover,f.confidence,f.computed_at
    from public.commerce_business_demand_forecasts f
    join public.commerce_product_variants pv on pv.id=f.variant_id and pv.workspace_id=f.workspace_id
    join public.commerce_products p on p.id=pv.product_id and p.workspace_id=pv.workspace_id
    where f.workspace_id=p_workspace_id and f.forecast_date=current_date
    order by f.shortage_units desc,f.forecast_units_30d desc
    limit 20
  ) x;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'category',r.category,'severity',r.severity,'title',r.title,
    'details',r.details,'suggested_action',r.suggested_action,'evidence',r.evidence,'created_at',r.created_at
  ) order by case r.severity when 'critical' then 1 when 'warning' then 2 else 3 end,r.created_at desc),'[]'::jsonb)
  into v_recommendations
  from (
    select * from public.commerce_business_recommendations
    where workspace_id=p_workspace_id and status='open'
    order by case severity when 'critical' then 1 when 'warning' then 2 else 3 end,created_at desc
    limit 20
  ) r;

  if commerce_private.has_workspace_permission(p_workspace_id,'finance.read') then
    select jsonb_build_object(
      'revenue_minor',coalesce(sum(case when a.account_type='revenue' then jl.credit_minor-jl.debit_minor else 0 end),0),
      'expenses_minor',coalesce(sum(case when a.account_type='expense' then jl.debit_minor-jl.credit_minor else 0 end),0),
      'cogs_minor',coalesce(sum(case when a.code='5000' then jl.debit_minor-jl.credit_minor else 0 end),0),
      'gross_profit_minor',coalesce(sum(case when a.account_type='revenue' then jl.credit_minor-jl.debit_minor else 0 end),0)
        - coalesce(sum(case when a.code='5000' then jl.debit_minor-jl.credit_minor else 0 end),0),
      'posted_entries',count(distinct je.id)
    ) into v_financials
    from public.commerce_journal_entries je
    join public.commerce_journal_lines jl on jl.journal_entry_id=je.id and jl.workspace_id=je.workspace_id
    join public.commerce_chart_of_accounts a on a.id=jl.account_id and a.workspace_id=jl.workspace_id
    where je.workspace_id=p_workspace_id and je.status='posted'
      and je.entry_date between current_date-30 and current_date-1;
  end if;

  v_sales:=jsonb_build_object(
    'paid_revenue_minor',v_current_revenue,
    'previous_paid_revenue_minor',v_previous_revenue,
    'paid_orders',v_paid_orders,
    'cancelled_orders',v_cancelled_orders,
    'revenue_change_percent',case when v_previous_revenue>0
      then round((v_current_revenue-v_previous_revenue)::numeric*100/v_previous_revenue,1)
      else null end,
    'daily',v_daily,
    'channels',v_channels,
    'top_products',v_top_products
  );
  v_customer_metrics:=jsonb_build_object(
    'paying_customers_90d',v_customers,
    'repeat_customers_90d',v_repeat_customers,
    'repeat_rate_percent',case when v_customers>0 then round(v_repeat_customers::numeric*100/v_customers,1) else 0 end
  );

  return jsonb_build_object(
    'currency',v_currency,
    'generated_at',now(),
    'sales',v_sales,
    'customers',v_customer_metrics,
    'forecasts',v_forecasts,
    'recommendations',v_recommendations,
    'payment_reminders_due',v_pending_reminders,
    'financials',v_financials,
    'financials_restricted',v_financials is null
  );
end;
$intelligence$;
revoke all on function public.get_commerce_business_intelligence(uuid) from public,anon;
grant execute on function public.get_commerce_business_intelligence(uuid) to authenticated;

create or replace function public.resolve_commerce_business_recommendation(
  p_workspace_id uuid,p_recommendation_id uuid,p_decision text
)
returns boolean
language plpgsql
security definer
set search_path=''
as $resolve$
declare
  v_actor uuid:=(select auth.uid());
  v_previous text;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'reports.read');
  if p_decision not in ('accepted','dismissed','completed') then
    raise exception 'Invalid recommendation decision' using errcode='22023';
  end if;
  select status into v_previous
  from public.commerce_business_recommendations
  where id=p_recommendation_id and workspace_id=p_workspace_id
  for update;
  if not found then raise exception 'Recommendation not found' using errcode='23503'; end if;
  if v_previous<>'open' then return false; end if;
  update public.commerce_business_recommendations
  set status=p_decision,updated_at=now(),resolved_at=now(),resolved_by=v_actor
  where id=p_recommendation_id and workspace_id=p_workspace_id and status='open';
  if not found then return false; end if;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(p_workspace_id,v_actor,'business.recommendation_'||p_decision,'business_recommendation',p_recommendation_id,
    jsonb_build_object('previous_status',v_previous,'new_status',p_decision));
  return true;
end;
$resolve$;
revoke all on function public.resolve_commerce_business_recommendation(uuid,uuid,text) from public,anon;
grant execute on function public.resolve_commerce_business_recommendation(uuid,uuid,text) to authenticated;

comment on table public.commerce_business_demand_forecasts is
  'Persisted deterministic 30-day unit-demand estimates from paid order history and available/incoming stock; not a statistical guarantee.';
comment on table public.commerce_business_recommendations is
  'Workspace-scoped, evidence-backed recommendations; accepting or dismissing is audited and never executes a stock or payment mutation.';
