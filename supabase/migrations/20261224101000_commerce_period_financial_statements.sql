-- Period-scoped financial statements sourced from posted, non-reversed journals.
-- P&L and trial balance use the selected period; balance sheet is cumulative to period end.

create or replace function public.get_commerce_financial_statements(
  p_workspace_id uuid,
  p_start_date date,
  p_end_date date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_currency text;
  v_trial jsonb;
  v_profit_loss jsonb;
  v_balance_sheet jsonb;
  v_debits bigint;
  v_credits bigint;
  v_current_earnings bigint;
begin
  perform commerce_private.require_workspace_permission(p_workspace_id,'finance.read');
  if p_start_date is null or p_end_date is null or p_start_date>p_end_date
    or p_end_date-p_start_date>366 then
    raise exception 'Financial statement period is invalid or exceeds 367 days' using errcode='22023';
  end if;
  select default_currency into v_currency
  from public.commerce_workspaces where id=p_workspace_id;
  if v_currency is null then
    raise exception 'Workspace not found' using errcode='23503';
  end if;

  with period_totals as (
    select jl.account_id,
      coalesce(sum(jl.debit_minor),0)::bigint as debits,
      coalesce(sum(jl.credit_minor),0)::bigint as credits
    from public.commerce_journal_lines jl
    join public.commerce_journal_entries je
      on je.id=jl.journal_entry_id and je.workspace_id=jl.workspace_id
    where jl.workspace_id=p_workspace_id and je.status='posted'
      and je.entry_date between p_start_date and p_end_date
    group by jl.account_id
  )
  select
    coalesce(jsonb_agg(jsonb_build_object(
      'account_id',a.id,'code',a.code,'name',a.name,'account_type',a.account_type,
      'debit_total_minor',coalesce(t.debits,0),'credit_total_minor',coalesce(t.credits,0),
      'net_debit_minor',coalesce(t.debits,0)-coalesce(t.credits,0)
    ) order by a.code),'[]'::jsonb),
    coalesce(sum(coalesce(t.debits,0)),0)::bigint,
    coalesce(sum(coalesce(t.credits,0)),0)::bigint
  into v_trial,v_debits,v_credits
  from public.commerce_chart_of_accounts a
  left join period_totals t on t.account_id=a.id
  where a.workspace_id=p_workspace_id and a.is_active;

  with period_totals as (
    select jl.account_id,
      coalesce(sum(jl.debit_minor),0)::bigint as debits,
      coalesce(sum(jl.credit_minor),0)::bigint as credits
    from public.commerce_journal_lines jl
    join public.commerce_journal_entries je
      on je.id=jl.journal_entry_id and je.workspace_id=jl.workspace_id
    where jl.workspace_id=p_workspace_id and je.status='posted'
      and je.entry_date between p_start_date and p_end_date
    group by jl.account_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'code',a.code,'name',a.name,'account_type',a.account_type,
    'net_amount_minor',case when a.account_type='revenue'
      then coalesce(t.credits,0)-coalesce(t.debits,0)
      else coalesce(t.debits,0)-coalesce(t.credits,0) end
  ) order by a.code),'[]'::jsonb)
  into v_profit_loss
  from public.commerce_chart_of_accounts a
  left join period_totals t on t.account_id=a.id
  where a.workspace_id=p_workspace_id and a.is_active
    and a.account_type in ('revenue','expense');

  with as_of_totals as (
    select jl.account_id,
      coalesce(sum(jl.debit_minor),0)::bigint as debits,
      coalesce(sum(jl.credit_minor),0)::bigint as credits
    from public.commerce_journal_lines jl
    join public.commerce_journal_entries je
      on je.id=jl.journal_entry_id and je.workspace_id=jl.workspace_id
    where jl.workspace_id=p_workspace_id and je.status='posted'
      and je.entry_date<=p_end_date
    group by jl.account_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'code',a.code,'name',a.name,'account_type',a.account_type,
    'balance_minor',case when a.normal_balance='debit'
      then coalesce(t.debits,0)-coalesce(t.credits,0)
      else coalesce(t.credits,0)-coalesce(t.debits,0) end
  ) order by a.code),'[]'::jsonb)
  into v_balance_sheet
  from public.commerce_chart_of_accounts a
  left join as_of_totals t on t.account_id=a.id
  where a.workspace_id=p_workspace_id and a.is_active
    and a.account_type in ('asset','liability','equity');

  -- Until year-end close journals transfer income/expenses into retained earnings,
  -- present cumulative unclosed earnings as an equity component of the as-of balance sheet.
  select coalesce(sum(jl.credit_minor-jl.debit_minor),0)::bigint
  into v_current_earnings
  from public.commerce_journal_lines jl
  join public.commerce_journal_entries je
    on je.id=jl.journal_entry_id and je.workspace_id=jl.workspace_id
  join public.commerce_chart_of_accounts a
    on a.id=jl.account_id and a.workspace_id=jl.workspace_id
  where jl.workspace_id=p_workspace_id and je.status='posted'
    and je.entry_date<=p_end_date and a.account_type in ('revenue','expense');

  v_balance_sheet:=v_balance_sheet || jsonb_build_array(jsonb_build_object(
    'code','3900','name','Current earnings (unclosed)','account_type','equity',
    'balance_minor',v_current_earnings
  ));

  return jsonb_build_object(
    'currency',v_currency,
    'start_date',p_start_date,
    'end_date',p_end_date,
    'trial_balance',v_trial,
    'profit_loss',v_profit_loss,
    'balance_sheet',v_balance_sheet,
    'period_debits_minor',v_debits,
    'period_credits_minor',v_credits,
    'period_balanced',v_debits=v_credits
  );
end;
$$;
revoke all on function public.get_commerce_financial_statements(uuid,date,date) from public,anon;
grant execute on function public.get_commerce_financial_statements(uuid,date,date) to authenticated;
