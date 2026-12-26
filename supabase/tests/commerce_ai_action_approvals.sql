begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
  ('fa180000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-ai-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('fa180000-0000-4000-8000-000000000002','authenticated','authenticated','commerce-ai-manager@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('fa180000-0000-4000-8000-000000000003','authenticated','authenticated','commerce-ai-outsider@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('fa180000-0000-4000-8000-000000000101','AI Approval Test','ai-approval-test','fa180000-0000-4000-8000-000000000001','NGN');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
  ('fa180000-0000-4000-8000-000000000101','fa180000-0000-4000-8000-000000000001','owner'),
  ('fa180000-0000-4000-8000-000000000101','fa180000-0000-4000-8000-000000000002','manager');

insert into public.commerce_inventory_locations(id,workspace_id,name)
values ('fa180000-0000-4000-8000-000000000401','fa180000-0000-4000-8000-000000000101','Main');

insert into public.commerce_products(id,workspace_id,title,status)
values ('fa180000-0000-4000-8000-000000000501','fa180000-0000-4000-8000-000000000101','Agent Test Product','active');

insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,currency)
values ('fa180000-0000-4000-8000-000000000601','fa180000-0000-4000-8000-000000000101','fa180000-0000-4000-8000-000000000501','AI-001','Default',10000,'NGN');

insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
values ('fa180000-0000-4000-8000-000000000101','fa180000-0000-4000-8000-000000000601','fa180000-0000-4000-8000-000000000401',10,2);

set local role authenticated;
select set_config('request.jwt.claim.sub','fa180000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"fa180000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_price_approval uuid;
  v_inventory_approval uuid;
  v_duplicate uuid;
  v_denied boolean := false;
  v_count integer;
begin
  v_price_approval := public.request_commerce_ai_action_approval(
    'fa180000-0000-4000-8000-000000000101',
    'variant_price_update',
    jsonb_build_object('variant_id','fa180000-0000-4000-8000-000000000601','price_minor',12000,'reason','Supplier costs increased this month'),
    'The manager requested a price adjustment after reviewing a supplier cost increase.',
    'fa180000-0000-4000-8000-000000000701'
  );

  v_duplicate := public.request_commerce_ai_action_approval(
    'fa180000-0000-4000-8000-000000000101',
    'variant_price_update',
    jsonb_build_object('variant_id','fa180000-0000-4000-8000-000000000601','price_minor',12000,'reason','Supplier costs increased this month'),
    'The manager requested a price adjustment after reviewing a supplier cost increase.',
    'fa180000-0000-4000-8000-000000000701'
  );
  if v_duplicate <> v_price_approval then raise exception 'AI proposal idempotency did not return the existing proposal'; end if;

  v_inventory_approval := public.request_commerce_ai_action_approval(
    'fa180000-0000-4000-8000-000000000101',
    'inventory_adjustment',
    jsonb_build_object('variant_id','fa180000-0000-4000-8000-000000000601','location_id','fa180000-0000-4000-8000-000000000401','delta',-1,'reason','Cycle count correction'),
    'The cycle count found one fewer item than the system record.',
    'fa180000-0000-4000-8000-000000000702'
  );

  begin
    perform public.decide_commerce_ai_action_approval(
      'fa180000-0000-4000-8000-000000000101',v_price_approval,'approve'
    );
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A manager approved an AI action without owner/admin authority'; end if;

  if (select price_minor from public.commerce_product_variants where id='fa180000-0000-4000-8000-000000000601') <> 10000 then
    raise exception 'The proposal changed product price before approval';
  end if;

  select count(*) into v_count from public.commerce_ai_action_approvals
  where workspace_id='fa180000-0000-4000-8000-000000000101' and status='pending';
  if v_count <> 2 then raise exception 'AI proposals were not stored as pending approvals'; end if;

  perform set_config('request.jwt.claim.sub','fa180000-0000-4000-8000-000000000001',true);
  perform set_config('request.jwt.claims','{"sub":"fa180000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

  begin
    perform public.decide_commerce_ai_action_approval(
      'fa180000-0000-4000-8000-000000000101',v_price_approval,'approve'
    );
  exception when others then
    raise exception 'A distinct owner could not approve the manager proposal: %', sqlerrm;
  end;

  if (select price_minor from public.commerce_product_variants where id='fa180000-0000-4000-8000-000000000601') <> 12000 then
    raise exception 'Approved AI price action did not execute';
  end if;

  if not exists (
    select 1 from public.commerce_ai_action_approvals
    where id=v_price_approval and status='approved'
      and requested_by='fa180000-0000-4000-8000-000000000002'
      and decided_by='fa180000-0000-4000-8000-000000000001'
      and executed_at is not null and result->>'price_minor'='12000'
  ) then raise exception 'Approved action is missing requester/approver/result audit state'; end if;

  perform public.decide_commerce_ai_action_approval(
    'fa180000-0000-4000-8000-000000000101',v_inventory_approval,'approve'
  );
  if (select quantity_on_hand from public.commerce_inventory_levels
      where variant_id='fa180000-0000-4000-8000-000000000601'
        and location_id='fa180000-0000-4000-8000-000000000401') <> 9 then
    raise exception 'Approved inventory adjustment did not execute';
  end if;

  v_denied := false;
  begin
    perform public.request_commerce_ai_action_approval(
      'fa180000-0000-4000-8000-000000000101',
      'variant_price_update',
      jsonb_build_object('variant_id','fa180000-0000-4000-8000-000000000601','price_minor',-1,'reason','Invalid negative price'),
      'This action must reject invalid negative prices.',
      'fa180000-0000-4000-8000-000000000703'
    );
  exception when invalid_parameter_value then
    v_denied := true;
  end;
  if not v_denied then raise exception 'AI accepted an invalid negative price proposal'; end if;
end;
$$;

reset role;

do $$
begin
  if (select count(*) from public.commerce_audit_logs where workspace_id='fa180000-0000-4000-8000-000000000101' and action like 'ai_action.%') < 4 then
    raise exception 'AI action proposal/decision audit records are missing';
  end if;
end;
$$;

rollback;
