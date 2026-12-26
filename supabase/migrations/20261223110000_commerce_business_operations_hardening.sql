-- Tightening and completion pass for the Commerce business operations layer.
-- All provider credentials remain in server environment variables, never in Postgres.
-- This migration belongs only to the dedicated Commerce project.

-- Bank accounts are always linked to an asset ledger account in the same workspace.
create or replace function public.create_commerce_bank_account(
  p_workspace_id uuid,
  p_name text,
  p_bank_name text,
  p_account_last4 text,
  p_ledger_account_id uuid,
  p_currency text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'finance.manage');
  if p_name is null or char_length(btrim(p_name)) not between 2 and 120
    or (p_account_last4 is not null and p_account_last4 !~ '^[0-9]{4}$')
    or p_currency is null or upper(p_currency) !~ '^[A-Z]{3}$'
    or not exists (
      select 1 from public.commerce_chart_of_accounts a
      where a.id=p_ledger_account_id and a.workspace_id=p_workspace_id
        and a.account_type='asset' and a.is_active
    ) then
    raise exception 'Bank account details or linked asset account are invalid' using errcode='22023';
  end if;
  insert into public.commerce_bank_accounts(workspace_id,name,bank_name,account_last4,ledger_account_id,currency)
  values (p_workspace_id,btrim(p_name),nullif(btrim(p_bank_name),''),p_account_last4,p_ledger_account_id,upper(p_currency))
  returning id into v_id;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id)
  values (p_workspace_id,v_actor,'finance.bank_account_created','bank_account',v_id);
  return v_id;
end;
$$;
revoke all on function public.create_commerce_bank_account(uuid,text,text,text,uuid,text) from public,anon;
grant execute on function public.create_commerce_bank_account(uuid,text,text,text,uuid,text) to authenticated;

-- A reconciliation cannot be completed merely because every line was matched:
-- opening balance plus signed statement movements must equal the stated closing balance.
create or replace function public.complete_commerce_bank_reconciliation(
  p_workspace_id uuid,
  p_reconciliation_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_unmatched integer;
  v_statement_total bigint;
  v_recon public.commerce_bank_reconciliations%rowtype;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'finance.reconcile');
  select * into v_recon
  from public.commerce_bank_reconciliations
  where id=p_reconciliation_id and workspace_id=p_workspace_id and status='in_progress'
  for update;
  if not found then raise exception 'Reconciliation not found or already completed' using errcode='23514'; end if;

  select count(*) into v_unmatched
  from public.commerce_bank_statement_lines
  where reconciliation_id=p_reconciliation_id and workspace_id=p_workspace_id
    and matched_journal_line_id is null;
  if v_unmatched>0 then
    raise exception 'Every statement line must be matched before completion' using errcode='23514';
  end if;

  select coalesce(sum(amount_minor),0) into v_statement_total
  from public.commerce_bank_statement_lines
  where reconciliation_id=p_reconciliation_id and workspace_id=p_workspace_id;
  if v_recon.statement_opening_minor + v_statement_total <> v_recon.statement_closing_minor then
    raise exception 'Statement closing balance does not equal opening balance plus reconciled movement' using errcode='23514';
  end if;

  update public.commerce_bank_reconciliations
  set status='completed',completed_by=v_actor,completed_at=now()
  where id=p_reconciliation_id and workspace_id=p_workspace_id;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'finance.bank_reconciliation_completed','bank_reconciliation',p_reconciliation_id,
    jsonb_build_object(
      'statement_lines',(select count(*) from public.commerce_bank_statement_lines where reconciliation_id=p_reconciliation_id),
      'opening_minor',v_recon.statement_opening_minor,
      'statement_movement_minor',v_statement_total,
      'closing_minor',v_recon.statement_closing_minor
    ));
  return true;
end;
$$;
revoke all on function public.complete_commerce_bank_reconciliation(uuid,uuid) from public,anon;
grant execute on function public.complete_commerce_bank_reconciliation(uuid,uuid) to authenticated;

-- Posted journal data remains immutable. Only a one-way posted -> reversed status
-- transition is permitted, and it is only performed alongside a balanced reversing entry.
create or replace function commerce_private.prevent_posted_journal_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_status text;
begin
  if tg_table_name='commerce_journal_entries' then
    v_status:=old.status;
    if tg_op='UPDATE' and old.status='posted' and new.status='reversed'
      and (to_jsonb(new)-'status')=(to_jsonb(old)-'status') then
      return new;
    end if;
  else
    select status into v_status
    from public.commerce_journal_entries
    where id=old.journal_entry_id and workspace_id=old.workspace_id;
  end if;

  if v_status in ('posted','reversed') then
    raise exception 'Posted and reversed journal entries are immutable; post a correcting entry instead' using errcode='55000';
  end if;
  return case when tg_op='DELETE' then old else new end;
end;
$$;

create or replace function public.reverse_commerce_journal_entry(
  p_workspace_id uuid,
  p_journal_entry_id uuid,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_entry public.commerce_journal_entries%rowtype;
  v_reversal uuid;
  v_lines jsonb;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'finance.manage');
  if p_reason is null or char_length(btrim(p_reason)) not between 3 and 240 then
    raise exception 'A reason is required to reverse a journal entry' using errcode='22023';
  end if;

  select * into v_entry
  from public.commerce_journal_entries
  where id=p_journal_entry_id and workspace_id=p_workspace_id and status='posted'
  for update;
  if not found then raise exception 'Only a posted journal entry can be reversed' using errcode='23514'; end if;

  select jsonb_agg(jsonb_build_object(
    'account_id',l.account_id,
    'debit_minor',l.credit_minor,
    'credit_minor',l.debit_minor,
    'description','Reversal: '||coalesce(l.description,v_entry.description)
  ) order by l.created_at,l.id)
  into v_lines
  from public.commerce_journal_lines l
  where l.journal_entry_id=v_entry.id and l.workspace_id=p_workspace_id;
  if coalesce(jsonb_array_length(v_lines),0)<2 then
    raise exception 'Journal entry has no complete set of lines to reverse' using errcode='23514';
  end if;

  v_reversal:=commerce_private.create_journal_entry_internal(
    p_workspace_id,current_date,
    'Reversal of entry #'||v_entry.entry_number||': '||btrim(p_reason),
    'REV-'||v_entry.entry_number::text,
    'journal_reversal',v_entry.id,v_entry.currency,v_lines,v_actor
  );
  update public.commerce_journal_entries
  set status='reversed'
  where id=v_entry.id and workspace_id=p_workspace_id and status='posted';

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'finance.journal_reversed','journal_entry',v_entry.id,
    jsonb_build_object('reversal_entry_id',v_reversal,'reason',btrim(p_reason)));
  return v_reversal;
end;
$$;
revoke all on function public.reverse_commerce_journal_entry(uuid,uuid,text) from public,anon;
grant execute on function public.reverse_commerce_journal_entry(uuid,uuid,text) to authenticated;

-- Non-PO stock corrections also affect the value of inventory. Goods receipts
-- already post their own GRNI journal and must not be counted a second time.
create or replace function commerce_private.post_inventory_adjustment_journal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_currency text;
  v_unit_cost bigint;
  v_amount numeric;
  v_inventory_account uuid;
  v_adjustment_account uuid;
  v_lines jsonb;
begin
  if new.reason like 'Goods receipt %' then return new; end if;

  select w.default_currency into v_currency
  from public.commerce_workspaces w where w.id=new.workspace_id;
  select coalesce(v.cost_minor,0) into v_unit_cost
  from public.commerce_product_variants v
  where v.id=new.variant_id and v.workspace_id=new.workspace_id;
  v_amount:=abs(new.delta::bigint)::numeric*coalesce(v_unit_cost,0)::numeric;
  if v_amount<=0 then return new; end if;
  if v_amount>9223372036854775807 then
    raise exception 'Inventory adjustment valuation exceeds supported ledger precision' using errcode='22003';
  end if;

  select id into v_inventory_account
  from public.commerce_chart_of_accounts where workspace_id=new.workspace_id and code='1200';
  select id into v_adjustment_account
  from public.commerce_chart_of_accounts where workspace_id=new.workspace_id and code='5100';
  if v_inventory_account is null or v_adjustment_account is null then
    raise exception 'Inventory accounting accounts are not configured' using errcode='23514';
  end if;

  if new.delta>0 then
    v_lines:=jsonb_build_array(
      jsonb_build_object('account_id',v_inventory_account,'debit_minor',v_amount::bigint,'credit_minor',0,'description','Stock increase: '||new.reason),
      jsonb_build_object('account_id',v_adjustment_account,'debit_minor',0,'credit_minor',v_amount::bigint,'description','Inventory adjustment gain')
    );
  else
    v_lines:=jsonb_build_array(
      jsonb_build_object('account_id',v_adjustment_account,'debit_minor',v_amount::bigint,'credit_minor',0,'description','Stock shrinkage: '||new.reason),
      jsonb_build_object('account_id',v_inventory_account,'debit_minor',0,'credit_minor',v_amount::bigint,'description','Inventory relieved')
    );
  end if;

  perform commerce_private.create_journal_entry_internal(
    new.workspace_id,new.created_at::date,'Inventory adjustment '||new.id::text,
    new.id::text,'inventory_adjustment',new.id,v_currency,v_lines,new.actor_user_id
  );
  return new;
end;
$$;
drop trigger if exists commerce_post_inventory_adjustment_journal on public.commerce_inventory_adjustments;
create trigger commerce_post_inventory_adjustment_journal
after insert on public.commerce_inventory_adjustments
for each row execute function commerce_private.post_inventory_adjustment_journal();

-- CRM-role users may create/update customer profiles through customer-management
-- pages; the workspace id remains enforced by RLS on every row.
create policy "CRM roles read customer profiles"
on public.commerce_customers for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'crm.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'crm.manage')));
create policy "CRM managers create customer profiles"
on public.commerce_customers for insert to authenticated
with check ((select commerce_private.has_workspace_permission(workspace_id,'crm.manage')));
create policy "CRM managers update customer profiles"
on public.commerce_customers for update to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'crm.manage')))
with check ((select commerce_private.has_workspace_permission(workspace_id,'crm.manage')));

-- Integration records store the *name* of a deployment secret only, never its value.
alter table public.commerce_integration_test_runs
  add column if not exists currency char(3) not null default 'NGN'
  check (currency ~ '^[A-Z]{3}$');

create or replace function commerce_private.seed_commerce_integrations()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.commerce_integrations(workspace_id,provider,environment,status)
  values (new.id,'paystack','sandbox','not_configured'),
         (new.id,'flutterwave','sandbox','not_configured')
  on conflict (workspace_id,provider) do nothing;
  return new;
end;
$$;
drop trigger if exists commerce_seed_integrations on public.commerce_workspaces;
create trigger commerce_seed_integrations after insert on public.commerce_workspaces
for each row execute function commerce_private.seed_commerce_integrations();
insert into public.commerce_integrations(workspace_id,provider,environment,status)
select w.id,p.provider,'sandbox','not_configured'
from public.commerce_workspaces w
cross join (values ('paystack'),('flutterwave')) p(provider)
on conflict (workspace_id,provider) do nothing;

create or replace function public.save_commerce_integration_settings(
  p_workspace_id uuid,
  p_provider text,
  p_environment text,
  p_credential_reference text,
  p_webhook_url text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'integrations.manage');
  if p_provider not in ('paystack','flutterwave','whatsapp','outbound_webhooks')
    or p_environment not in ('sandbox','production')
    or (p_environment='production' and not commerce_private.has_workspace_role(p_workspace_id,array['owner','admin']))
    or (p_credential_reference is not null and p_credential_reference !~ '^[A-Z][A-Z0-9_]{2,79}$')
    or (p_webhook_url is not null and p_webhook_url !~ '^https://[^[:space:]]+$') then
    raise exception 'Integration settings are invalid; only secret environment variable names may be stored' using errcode='22023';
  end if;
  insert into public.commerce_integrations(
    workspace_id,provider,environment,status,credential_reference,webhook_url,updated_by,updated_at
  )
  values (p_workspace_id,p_provider,p_environment,'configured',p_credential_reference,p_webhook_url,v_actor,now())
  on conflict (workspace_id,provider) do update set
    environment=excluded.environment,status='configured',
    credential_reference=excluded.credential_reference,webhook_url=excluded.webhook_url,
    updated_by=v_actor,updated_at=now();
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,metadata)
  values (p_workspace_id,v_actor,'integration.settings_updated','integration',
    jsonb_build_object('provider',p_provider,'environment',p_environment,'credential_reference_set',p_credential_reference is not null));
  return true;
end;
$$;
revoke all on function public.save_commerce_integration_settings(uuid,text,text,text,text) from public,anon;
grant execute on function public.save_commerce_integration_settings(uuid,text,text,text,text) to authenticated;

-- Provider verification and signed webhook arrival must both be evidenced before
-- an integration run is marked verified.
create or replace function public.complete_commerce_integration_test_verification(
  p_test_run_id uuid,
  p_provider_reference text,
  p_transaction_id text,
  p_amount_minor bigint,
  p_currency text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('request.jwt.claims',true)::jsonb->>'role','')<>'service_role' then
    raise exception 'Only the server-side provider verifier may complete sandbox verification' using errcode='42501';
  end if;
  if p_provider_reference is null or p_transaction_id is null or p_amount_minor<=0
    or p_currency is null or upper(p_currency) !~ '^[A-Z]{3}$' then
    raise exception 'Verified transaction details are invalid' using errcode='22023';
  end if;
  update public.commerce_integration_test_runs
  set status='verified',verified_at=now()
  where id=p_test_run_id
    and status='webhook_received'
    and environment='sandbox'
    and provider_reference=p_provider_reference
    and transaction_id=p_transaction_id
    and amount_minor=p_amount_minor
    and currency=upper(p_currency);
  return found;
end;
$$;
revoke all on function public.complete_commerce_integration_test_verification(uuid,text,text,bigint,text) from public,anon,authenticated;
grant execute on function public.complete_commerce_integration_test_verification(uuid,text,text,bigint,text) to service_role;

-- Aggregate-only reporting: the RPC never returns email, phone, address or order IDs.
-- Finance aggregates are null unless the caller separately has finance.read.
create or replace function public.get_commerce_business_reports(
  p_workspace_id uuid,
  p_start_date date,
  p_end_date date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sales jsonb;
  v_inventory jsonb;
  v_purchasing jsonb;
  v_financials jsonb;
  v_currency text;
begin
  if (select auth.uid()) is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'reports.read');
  if p_start_date is null or p_end_date is null or p_end_date<p_start_date or p_end_date-p_start_date>366 then
    raise exception 'Report date range must be between one day and one year' using errcode='22023';
  end if;
  select default_currency into v_currency from public.commerce_workspaces where id=p_workspace_id;

  select jsonb_build_object(
    'paid_revenue_minor',coalesce(sum(o.total_minor),0),
    'paid_orders',count(*) filter (where o.payment_status='paid'),
    'cancelled_orders',count(*) filter (where o.status='cancelled'),
    'daily',coalesce((
      select jsonb_agg(jsonb_build_object('day',d.day,'paid_orders',d.orders,'paid_revenue_minor',d.revenue) order by d.day)
      from (
        select o2.created_at::date as day,count(*) as orders,sum(o2.total_minor) as revenue
        from public.commerce_orders o2
        where o2.workspace_id=p_workspace_id and o2.payment_status='paid'
          and o2.created_at>=p_start_date::timestamptz
          and o2.created_at<(p_end_date+1)::timestamptz
        group by o2.created_at::date
      ) d
    ),'[]'::jsonb),
    'channels',coalesce((
      select jsonb_agg(jsonb_build_object('channel',ch.channel,'orders',ch.orders,'revenue_minor',ch.revenue) order by ch.revenue desc)
      from (
        select coalesce(sc.display_name,'Unattributed') as channel,count(*) as orders,sum(o3.total_minor) as revenue
        from public.commerce_orders o3
        left join public.commerce_sales_channels sc on sc.id=o3.channel_id and sc.workspace_id=o3.workspace_id
        where o3.workspace_id=p_workspace_id and o3.payment_status='paid'
          and o3.created_at>=p_start_date::timestamptz and o3.created_at<(p_end_date+1)::timestamptz
        group by sc.display_name
      ) ch
    ),'[]'::jsonb)
  ) into v_sales
  from public.commerce_orders o
  where o.workspace_id=p_workspace_id and o.payment_status='paid'
    and o.created_at>=p_start_date::timestamptz and o.created_at<(p_end_date+1)::timestamptz;

  select jsonb_build_object(
    'variants',count(distinct il.variant_id),
    'on_hand_units',coalesce(sum(il.quantity_on_hand),0),
    'reserved_units',coalesce(sum(il.quantity_reserved),0),
    'available_units',coalesce(sum(il.quantity_on_hand-il.quantity_reserved),0),
    'valuation_minor',coalesce(sum(il.quantity_on_hand*pv.cost_minor),0)
  ) into v_inventory
  from public.commerce_inventory_levels il
  join public.commerce_product_variants pv on pv.id=il.variant_id and pv.workspace_id=il.workspace_id
  where il.workspace_id=p_workspace_id;

  select jsonb_build_object(
    'orders',count(*),
    'ordered_value_minor',coalesce(sum(po.total_minor),0),
    'received_value_minor',coalesce((
      select sum(ri.quantity_received::bigint*ri.unit_cost_minor)
      from public.commerce_purchase_receipt_items ri
      join public.commerce_purchase_receipts rr on rr.id=ri.receipt_id and rr.workspace_id=ri.workspace_id
      where ri.workspace_id=p_workspace_id
        and rr.received_at>=p_start_date::timestamptz and rr.received_at<(p_end_date+1)::timestamptz
    ),0),
    'open_orders',count(*) filter(where po.status in ('draft','pending_approval','approved','partially_received','overdue')),
    'received_orders',count(*) filter(where po.status='received')
  ) into v_purchasing
  from public.commerce_purchase_orders po
  where po.workspace_id=p_workspace_id and po.created_at>=p_start_date::timestamptz and po.created_at<(p_end_date+1)::timestamptz;

  if commerce_private.has_workspace_permission(p_workspace_id,'finance.read') then
    select jsonb_build_object(
      'revenue_minor',coalesce(sum(case when a.account_type='revenue' then jl.credit_minor-jl.debit_minor else 0 end),0),
      'expense_minor',coalesce(sum(case when a.account_type='expense' then jl.debit_minor-jl.credit_minor else 0 end),0),
      'gross_profit_minor',coalesce(sum(case when a.code='4000' then jl.credit_minor-jl.debit_minor when a.code='5000' then jl.credit_minor-jl.debit_minor else 0 end),0),
      'posted_entries',count(distinct je.id)
    ) into v_financials
    from public.commerce_journal_entries je
    join public.commerce_journal_lines jl on jl.journal_entry_id=je.id and jl.workspace_id=je.workspace_id
    join public.commerce_chart_of_accounts a on a.id=jl.account_id and a.workspace_id=jl.workspace_id
    where je.workspace_id=p_workspace_id and je.status='posted'
      and je.entry_date between p_start_date and p_end_date;
  else
    v_financials:=null;
  end if;

  return jsonb_build_object(
    'currency',v_currency,'start_date',p_start_date,'end_date',p_end_date,
    'sales',v_sales,'inventory',v_inventory,'purchasing',v_purchasing,
    'financials',v_financials,'financials_restricted',v_financials is null
  );
end;
$$;
revoke all on function public.get_commerce_business_reports(uuid,date,date) from public,anon;
grant execute on function public.get_commerce_business_reports(uuid,date,date) to authenticated;

-- Mark approved but overdue purchasing commitments. This is service-role-only.
create or replace function public.mark_commerce_overdue_purchase_orders(p_batch_size integer default 100)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare v_count integer;
begin
  if coalesce(current_setting('request.jwt.claims',true)::jsonb->>'role','')<>'service_role' then
    raise exception 'Only the operations worker may mark overdue purchase orders' using errcode='42501';
  end if;
  with overdue as (
    select id,workspace_id,reference
    from public.commerce_purchase_orders
    where expected_at<current_date and status in ('approved','partially_received')
    order by expected_at
    for update skip locked
    limit greatest(1,least(coalesce(p_batch_size,100),500))
  ), changed as (
    update public.commerce_purchase_orders po
    set status='overdue',updated_at=now()
    from overdue o
    where po.id=o.id and po.workspace_id=o.workspace_id
    returning po.id,po.workspace_id,po.reference
  ), alerts as (
    insert into public.commerce_operations_notifications(workspace_id,notification_key,severity,title,details)
    select workspace_id,'po-overdue:'||id::text,'warning','Purchase order is overdue',reference
    from changed
    on conflict (workspace_id,notification_key) do nothing
    returning id
  )
  select count(*) into v_count from changed;
  return v_count;
end;
$$;
revoke all on function public.mark_commerce_overdue_purchase_orders(integer) from public,anon,authenticated;
grant execute on function public.mark_commerce_overdue_purchase_orders(integer) to service_role;
