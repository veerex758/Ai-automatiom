-- Idempotent order accounting: post revenue after verified tender exists and
-- post COGS after fulfilled order items (including their cost snapshots) exist.
-- One routine is called directly by each state-changing table trigger; no
-- no-op UPDATE wake-up chain is required.

create or replace function commerce_private.ensure_order_financial_journals(
  p_workspace_id uuid,
  p_order_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_order public.commerce_orders%rowtype;
  v_currency text;
  v_payment_provider text;
  v_payment_account uuid;
  v_revenue_account uuid;
  v_inventory_account uuid;
  v_cogs_account uuid;
  v_cost bigint := 0;
  v_lines jsonb;
begin
  if p_workspace_id is null or p_order_id is null then
    raise exception 'Workspace and order are required' using errcode='22023';
  end if;

  select o.* into v_order
  from public.commerce_orders o
  where o.id=p_order_id and o.workspace_id=p_workspace_id;

  if not found then
    return;
  end if;

  select w.default_currency into v_currency
  from public.commerce_workspaces w
  where w.id=p_workspace_id;

  select a.id into v_revenue_account
  from public.commerce_chart_of_accounts a
  where a.workspace_id=p_workspace_id and a.code='4000' and a.is_active;

  select a.id into v_inventory_account
  from public.commerce_chart_of_accounts a
  where a.workspace_id=p_workspace_id and a.code='1200' and a.is_active;

  select a.id into v_cogs_account
  from public.commerce_chart_of_accounts a
  where a.workspace_id=p_workspace_id and a.code='5000' and a.is_active;

  -- Revenue is posted only when the order is paid and a succeeded tender exists.
  if v_order.payment_status='paid'
    and v_order.total_minor>0
    and v_revenue_account is not null
    and not exists (
      select 1 from public.commerce_journal_entries je
      where je.workspace_id=p_workspace_id
        and je.source_type='order_payment'
        and je.source_id=p_order_id
    ) then
    select pa.provider into v_payment_provider
    from public.commerce_payment_attempts pa
    where pa.workspace_id=p_workspace_id
      and pa.order_id=p_order_id
      and pa.status='succeeded'
    order by pa.created_at desc,pa.id desc
    limit 1;

    if v_payment_provider is not null then
      select a.id into v_payment_account
      from public.commerce_chart_of_accounts a
      where a.workspace_id=p_workspace_id
        and a.code=case when v_payment_provider='cash' then '1000' else '1010' end
        and a.is_active;

      if v_payment_account is not null then
        v_lines:=jsonb_build_array(
          jsonb_build_object(
            'account_id',v_payment_account,
            'debit_minor',v_order.total_minor,
            'credit_minor',0,
            'description','Verified order payment'
          ),
          jsonb_build_object(
            'account_id',v_revenue_account,
            'debit_minor',0,
            'credit_minor',v_order.total_minor,
            'description','Sales revenue'
          )
        );

        perform commerce_private.create_journal_entry_internal(
          p_workspace_id,current_date,
          'Verified sales payment '||v_order.order_number,
          v_order.order_number,'order_payment',p_order_id,
          coalesce(v_currency,v_order.currency),v_lines,null
        );
      end if;
    end if;
  end if;

  -- COGS is posted only after fulfilment and only once all item costs are present.
  if v_order.status='fulfilled'
    and v_inventory_account is not null
    and v_cogs_account is not null
    and not exists (
      select 1 from public.commerce_journal_entries je
      where je.workspace_id=p_workspace_id
        and je.source_type='order_cogs'
        and je.source_id=p_order_id
    ) then
    select coalesce(sum(oi.quantity::bigint*oi.unit_cost_minor),0)
    into v_cost
    from public.commerce_order_items oi
    where oi.workspace_id=p_workspace_id and oi.order_id=p_order_id;

    if v_cost>0 then
      v_lines:=jsonb_build_array(
        jsonb_build_object(
          'account_id',v_cogs_account,
          'debit_minor',v_cost,
          'credit_minor',0,
          'description','Cost of goods sold'
        ),
        jsonb_build_object(
          'account_id',v_inventory_account,
          'debit_minor',0,
          'credit_minor',v_cost,
          'description','Inventory relieved on fulfilment'
        )
      );

      perform commerce_private.create_journal_entry_internal(
        p_workspace_id,current_date,
        'COGS for fulfilled order '||v_order.order_number,
        v_order.order_number,'order_cogs',p_order_id,
        coalesce(v_currency,v_order.currency),v_lines,null
      );
    end if;
  end if;
end;
$function$;

revoke all on function commerce_private.ensure_order_financial_journals(uuid,uuid)
from public,anon,authenticated,service_role;

-- Replace the previous no-op UPDATE wake-up mechanism with direct, idempotent calls.
drop trigger if exists commerce_post_order_financial_journals on public.commerce_orders;
drop trigger if exists commerce_wake_order_financial_journal_from_payment_attempt on public.commerce_payment_attempts;
drop trigger if exists commerce_wake_order_cogs_from_item on public.commerce_order_items;

create or replace function commerce_private.ensure_order_financial_journals_from_order()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform commerce_private.ensure_order_financial_journals(new.workspace_id,new.id);
  return new;
end;
$function$;

create or replace function commerce_private.ensure_order_financial_journals_from_payment_attempt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if new.status='succeeded' then
    perform commerce_private.ensure_order_financial_journals(new.workspace_id,new.order_id);
  end if;
  return new;
end;
$function$;

create or replace function commerce_private.ensure_order_financial_journals_from_order_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform commerce_private.ensure_order_financial_journals(new.workspace_id,new.order_id);
  return new;
end;
$function$;

revoke all on function commerce_private.ensure_order_financial_journals_from_order() from public,anon,authenticated,service_role;
revoke all on function commerce_private.ensure_order_financial_journals_from_payment_attempt() from public,anon,authenticated,service_role;
revoke all on function commerce_private.ensure_order_financial_journals_from_order_item() from public,anon,authenticated,service_role;

create trigger commerce_ensure_order_financial_journals_from_order
after insert or update of payment_status,status on public.commerce_orders
for each row execute function commerce_private.ensure_order_financial_journals_from_order();

create trigger commerce_ensure_order_financial_journals_from_payment_attempt
after insert or update of status on public.commerce_payment_attempts
for each row execute function commerce_private.ensure_order_financial_journals_from_payment_attempt();

create trigger commerce_ensure_order_financial_journals_from_order_item
after insert or update of quantity,unit_cost_minor on public.commerce_order_items
for each row execute function commerce_private.ensure_order_financial_journals_from_order_item();

comment on function commerce_private.ensure_order_financial_journals(uuid,uuid)
is 'Idempotently creates paid-order revenue and fulfilled-order COGS journals within one workspace.';
