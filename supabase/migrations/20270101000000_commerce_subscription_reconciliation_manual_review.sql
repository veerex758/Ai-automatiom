-- Keep exhausted subscription reconciliation attempts in manual review without
-- violating the non-null retry timestamp. Manual-review rows are excluded from the
-- claim predicate by reconciliation_status and therefore cannot be retried again.
create or replace function public.claim_commerce_subscription_reconciliation_jobs(p_batch_size integer default 5)
returns table(
  payment_attempt_id uuid,
  provider text,
  provider_reference text,
  amount_minor bigint,
  currency character,
  reconciliation_attempts integer,
  provider_environment text
)
language plpgsql
security definer
set search_path=''
as $function$
begin
  if not commerce_private.is_platform_service_role() then
    raise exception 'Only the Commerce payment worker may claim subscription reconciliation jobs'
      using errcode='42501';
  end if;

  return query
  with due as (
    select pa.id
    from public.commerce_subscription_payment_attempts pa
    where pa.status in ('pending','failed')
      and pa.reconciliation_status='pending'
      and pa.next_reconciliation_at<=now()
    order by pa.next_reconciliation_at,pa.created_at
    for update skip locked
    limit greatest(1,least(coalesce(p_batch_size,5),20))
  ),
  claimed as (
    update public.commerce_subscription_payment_attempts pa
    set reconciliation_attempts=pa.reconciliation_attempts+1,
      last_reconciled_at=now(),
      next_reconciliation_at=case
        when pa.reconciliation_attempts+1>=12 then now()
        else now()+make_interval(
          secs=>least(3600,(120*power(2,least(pa.reconciliation_attempts,5)))::integer)
        )
      end,
      reconciliation_status=case
        when pa.reconciliation_attempts+1>=12 then 'manual_review'
        else 'pending'
      end,
      updated_at=now()
    from due
    where pa.id=due.id
    returning pa.id,pa.provider,pa.provider_reference,pa.amount_minor,pa.currency,
      pa.reconciliation_attempts,pa.provider_environment
  )
  select c.id,c.provider,c.provider_reference,c.amount_minor,c.currency,
    c.reconciliation_attempts,c.provider_environment
  from claimed c;
end;
$function$;

revoke all on function public.claim_commerce_subscription_reconciliation_jobs(integer)
  from public,anon,authenticated;
grant execute on function public.claim_commerce_subscription_reconciliation_jobs(integer)
  to service_role;
