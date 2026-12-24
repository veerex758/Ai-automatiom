-- Ensure paid cash orders are journalled after their succeeded tender row exists.
create or replace function commerce_private.post_order_financial_journals()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_previous_payment_status text;
  v_previous_order_status text;
  v_currency text;
  v_payment_account uuid;
  v_revenue_account uuid;
  v_inventory_account uuid;
  v_cogs_account uuid;
  v_cost bigint;
  v_lines jsonb;
  v_provider text;
begin
  if tg_op='UPDATE' then
    v_previous_payment_status:=old.payment_status;
    v_previous_order_status:=old.status;
  end if;

  select w.default_currency into v_currency
  from public.commerce_workspaces w where w.id=new.workspace_id;
  select id into v_revenue_account
  from public.commerce_chart_of_accounts where workspace_id=new.workspace_id and code='4000';
  select id into v_inventory_account
  from public.commerce_chart_of_accounts where workspace_id=new.workspace_id and code='1200';
  select id into v_cogs_account
  from public.commerce_chart_of_accounts where workspace_id=new.workspace_id and code='5000';

  if new.payment_status='paid'
    and v_revenue_account is not null
    and not exists (
      select 1 from public.commerce_journal_entries je
      where je.workspace_id=new.workspace_id and je.source_type='order_payment' and je.source_id=new.id
    ) then
    select pa.provider into v_provider
    from public.commerce_payment_attempts pa
    where pa.workspace_id=new.workspace_id and pa.order_id=new.id and pa.status='succeeded'
    order by pa.created_at desc limit 1;

    if v_provider is not null then
      select id into v_payment_account
      from public.commerce_chart_of_accounts
      where workspace_id=new.workspace_id and code=case when v_provider='cash' then '1000' else '1010' end;

      if v_payment_account is not null and new.total_minor>0 then
        v_lines:=jsonb_build_array(
          jsonb_build_object('account_id',v_payment_account,'debit_minor',new.total_minor,'credit_minor',0,'description','Verified order payment'),
          jsonb_build_object('account_id',v_revenue_account,'debit_minor',0,'credit_minor',new.total_minor,'description','Sales revenue')
        );
        perform commerce_private.create_journal_entry_internal(
          new.workspace_id,current_date,'Verified sales payment '||new.order_number,new.order_number,
          'order_payment',new.id,v_currency,v_lines,null
        );
      end if;
    end if;
  end if;

  if new.status='fulfilled'
    and v_cogs_account is not null and v_inventory_account is not null
    and not exists (
      select 1 from public.commerce_journal_entries je
      where je.workspace_id=new.workspace_id and je.source_type='order_cogs' and je.source_id=new.id
    ) then
    select coalesce(sum(oi.quantity::bigint*oi.unit_cost_minor),0) into v_cost
    from public.commerce_order_items oi
    where oi.workspace_id=new.workspace_id and oi.order_id=new.id;

    if v_cost>0 then
      v_lines:=jsonb_build_array(
        jsonb_build_object('account_id',v_cogs_account,'debit_minor',v_cost,'credit_minor',0,'description','Cost of goods sold'),
        jsonb_build_object('account_id',v_inventory_account,'debit_minor',0,'credit_minor',v_cost,'description','Inventory relieved on fulfilment')
      );
      perform commerce_private.create_journal_entry_internal(
        new.workspace_id,current_date,'COGS for fulfilled order '||new.order_number,new.order_number,
        'order_cogs',new.id,v_currency,v_lines,null
      );
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists commerce_post_order_financial_journals on public.commerce_orders;
create trigger commerce_post_order_financial_journals
after insert or update of payment_status,status on public.commerce_orders
for each row execute function commerce_private.post_order_financial_journals();

create or replace function commerce_private.wake_order_financial_journal_from_payment_attempt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status='succeeded' then
    -- Explicitly touch the paid state so the order journal trigger runs after
    -- the succeeded payment-attempt row is committed.
    update public.commerce_orders as target_order
    set payment_status='paid', updated_at=now()
    where target_order.id=new.order_id
      and target_order.workspace_id=new.workspace_id
      and target_order.payment_status='paid';
  end if;
  return new;
end;
$$;
drop trigger if exists commerce_wake_order_journal_from_payment_attempt on public.commerce_payment_attempts;
create trigger commerce_wake_order_journal_from_payment_attempt
after insert or update of status on public.commerce_payment_attempts
for each row execute function commerce_private.wake_order_financial_journal_from_payment_attempt();

create or replace function commerce_private.wake_fulfilled_order_cogs_from_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Explicitly touch the fulfilled state so the COGS journal trigger runs
  -- after the order item (including its unit cost) has been inserted.
  update public.commerce_orders as target_order
  set status='fulfilled', updated_at=now()
  where target_order.id=new.order_id
    and target_order.workspace_id=new.workspace_id
    and target_order.status='fulfilled';
  return new;
end;
$$;
drop trigger if exists commerce_wake_order_cogs_from_item on public.commerce_order_items;
create trigger commerce_wake_order_cogs_from_item
after insert on public.commerce_order_items
for each row execute function commerce_private.wake_fulfilled_order_cogs_from_item();

-- Idempotently backfill legacy paid/fulfilled orders that pre-date the journal hooks.
update public.commerce_orders o
set payment_status=o.payment_status
where o.payment_status='paid'
  and exists (
    select 1 from public.commerce_payment_attempts pa
    where pa.workspace_id=o.workspace_id and pa.order_id=o.id and pa.status='succeeded'
  )
  and not exists (
    select 1 from public.commerce_journal_entries je
    where je.workspace_id=o.workspace_id and je.source_type='order_payment' and je.source_id=o.id
  );

update public.commerce_orders o
set status=o.status
where o.status='fulfilled'
  and exists (
    select 1 from public.commerce_order_items oi
    where oi.workspace_id=o.workspace_id and oi.order_id=o.id and oi.unit_cost_minor>0
  )
  and not exists (
    select 1 from public.commerce_journal_entries je
    where je.workspace_id=o.workspace_id and je.source_type='order_cogs' and je.source_id=o.id
  );
