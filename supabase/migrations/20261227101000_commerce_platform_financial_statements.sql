
-- Platform-only financial statements and safe terminal handling of a rejected
-- provider initialization. This migration is safe for clean CI only until the
-- production migration drift and actual archive restore are resolved.

create or replace function public.fail_commerce_subscription_payment_initialization(
  p_payment_attempt_id uuid,
  p_error_code text
)
returns boolean
language plpgsql
security definer
set search_path=''
as $function$
declare
  v_attempt public.commerce_subscription_payment_attempts%rowtype;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the Commerce server may finalize subscription initialization failures' using errcode='42501';
  end if;
  if p_payment_attempt_id is null or p_error_code is null
    or p_error_code !~ '^[a-z0-9_:-]{3,80}$' then
    raise exception 'Invalid subscription initialization failure envelope' using errcode='22023';
  end if;
  select * into v_attempt
  from public.commerce_subscription_payment_attempts
  where id=p_payment_attempt_id
  for update;
  if not found then return false; end if;
  if v_attempt.status<>'pending' then return v_attempt.status='failed'; end if;

  update public.commerce_subscription_payment_attempts
  set status='failed',
      reconciliation_status='resolved',
      next_reconciliation_at=null,
      last_reconciliation_error=p_error_code,
      updated_at=now()
  where id=v_attempt.id;
  update public.commerce_billing_invoices
  set status='void'
  where id=v_attempt.invoice_id and status='open';
  return true;
end;
$function$;
revoke all on function public.fail_commerce_subscription_payment_initialization(uuid,text)
  from public,anon,authenticated;
grant execute on function public.fail_commerce_subscription_payment_initialization(uuid,text)
  to service_role;

create or replace function public.get_commerce_platform_financial_statements(
  p_start_date date,
  p_end_date date,
  p_currency text default 'NGN'
)
returns jsonb
language plpgsql
stable
security definer
set search_path=''
as $function$
declare
  v_currency text := upper(btrim(coalesce(p_currency,'NGN')));
  v_trial jsonb;
  v_profit_loss jsonb;
  v_balance_sheet jsonb;
  v_period_debits bigint;
  v_period_credits bigint;
  v_current_earnings bigint;
  v_assets bigint;
  v_liabilities_equity bigint;
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Platform financial statements are restricted to the platform finance service' using errcode='42501';
  end if;
  if p_start_date is null or p_end_date is null or p_start_date>p_end_date
    or p_end_date-p_start_date>366 or v_currency !~ '^[A-Z]{3}$' then
    raise exception 'Invalid platform financial statement period or currency' using errcode='22023';
  end if;

  select coalesce(sum(l.debit_minor),0)::bigint,
         coalesce(sum(l.credit_minor),0)::bigint
  into v_period_debits,v_period_credits
  from public.commerce_platform_journal_lines l
  join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
  where e.currency=v_currency
    and e.posted_at::date between p_start_date and p_end_date;

  select coalesce(jsonb_agg(jsonb_build_object(
    'account_code',a.account_code,
    'account_name',a.account_name,
    'account_type',a.account_type,
    'normal_balance',a.normal_balance,
    'debit_minor',coalesce(t.debits,0),
    'credit_minor',coalesce(t.credits,0),
    'net_debit_minor',coalesce(t.debits,0)-coalesce(t.credits,0)
  ) order by a.account_code),'[]'::jsonb)
  into v_trial
  from public.commerce_platform_accounts a
  left join lateral (
    select sum(l.debit_minor)::bigint as debits,
           sum(l.credit_minor)::bigint as credits
    from public.commerce_platform_journal_lines l
    join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
    where l.account_code=a.account_code
      and e.currency=v_currency
      and e.posted_at::date between p_start_date and p_end_date
  ) t on true
  where a.is_active;

  select coalesce(jsonb_agg(jsonb_build_object(
    'account_code',a.account_code,
    'account_name',a.account_name,
    'account_type',a.account_type,
    'net_amount_minor',case when a.account_type='revenue'
      then coalesce(t.credits,0)-coalesce(t.debits,0)
      else coalesce(t.debits,0)-coalesce(t.credits,0) end
  ) order by a.account_code),'[]'::jsonb)
  into v_profit_loss
  from public.commerce_platform_accounts a
  left join lateral (
    select sum(l.debit_minor)::bigint as debits,
           sum(l.credit_minor)::bigint as credits
    from public.commerce_platform_journal_lines l
    join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
    where l.account_code=a.account_code
      and e.currency=v_currency
      and e.posted_at::date between p_start_date and p_end_date
  ) t on true
  where a.is_active
    and a.account_type in ('revenue','expense');

  select coalesce(sum(l.credit_minor-l.debit_minor),0)::bigint
  into v_current_earnings
  from public.commerce_platform_journal_lines l
  join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
  join public.commerce_platform_accounts a on a.account_code=l.account_code
  where e.currency=v_currency
    and e.posted_at::date<=p_end_date
    and a.account_type in ('revenue','expense');

  select coalesce(jsonb_agg(jsonb_build_object(
    'account_code',a.account_code,
    'account_name',a.account_name,
    'account_type',a.account_type,
    'balance_minor',case when a.normal_balance='debit'
      then coalesce(t.debits,0)-coalesce(t.credits,0)
      else coalesce(t.credits,0)-coalesce(t.debits,0) end
  ) order by a.account_code),'[]'::jsonb),
  coalesce(sum(case when a.account_type='asset'
    then coalesce(t.debits,0)-coalesce(t.credits,0) else 0 end),0)::bigint,
  coalesce(sum(case when a.account_type in ('liability','equity')
    then coalesce(t.credits,0)-coalesce(t.debits,0) else 0 end),0)::bigint
  into v_balance_sheet,v_assets,v_liabilities_equity
  from public.commerce_platform_accounts a
  left join lateral (
    select sum(l.debit_minor)::bigint as debits,
           sum(l.credit_minor)::bigint as credits
    from public.commerce_platform_journal_lines l
    join public.commerce_platform_journal_entries e on e.id=l.journal_entry_id
    where l.account_code=a.account_code
      and e.currency=v_currency
      and e.posted_at::date<=p_end_date
  ) t on true
  where a.is_active
    and a.account_type in ('asset','liability','equity');

  v_balance_sheet:=v_balance_sheet || jsonb_build_array(jsonb_build_object(
    'account_code','3900',
    'account_name','Current earnings (unclosed)',
    'account_type','equity',
    'balance_minor',v_current_earnings
  ));

  return jsonb_build_object(
    'currency',v_currency,
    'start_date',p_start_date,
    'end_date',p_end_date,
    'trial_balance',v_trial,
    'profit_loss',v_profit_loss,
    'balance_sheet',v_balance_sheet,
    'period_debits_minor',v_period_debits,
    'period_credits_minor',v_period_credits,
    'period_balanced',v_period_debits=v_period_credits,
    'assets_minor',v_assets,
    'liabilities_and_equity_minor',v_liabilities_equity+v_current_earnings,
    'balance_sheet_balanced',v_assets=v_liabilities_equity+v_current_earnings
  );
end;
$function$;
revoke all on function public.get_commerce_platform_financial_statements(date,date,text)
  from public,anon,authenticated;
grant execute on function public.get_commerce_platform_financial_statements(date,date,text)
  to service_role;
