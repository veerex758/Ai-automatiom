-- Reconcile pending provider attempts even when a provider webhook is lost.
-- Apply only to the isolated Commerce database.

alter table public.commerce_payment_attempts
  add column if not exists reconciliation_status text not null default 'pending'
    check (reconciliation_status in ('pending','resolved','manual_review')),
  add column if not exists reconciliation_attempts integer not null default 0
    check (reconciliation_attempts >= 0),
  add column if not exists next_reconciliation_at timestamptz not null default (now() + interval '2 minutes'),
  add column if not exists last_reconciled_at timestamptz,
  add column if not exists last_reconciliation_error text;

create index if not exists commerce_payment_reconciliation_due_idx
  on public.commerce_payment_attempts(next_reconciliation_at, created_at)
  where status in ('pending','failed')
    and provider in ('paystack','flutterwave')
    and provider_reference is not null
    and reconciliation_status = 'pending';

create or replace function public.claim_commerce_payment_reconciliation_jobs(
  p_batch_size integer default 5
)
returns table(
  payment_attempt_id uuid,
  provider text,
  provider_reference text,
  amount_minor bigint,
  currency char(3),
  reconciliation_attempts integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_batch_size integer := greatest(1, least(coalesce(p_batch_size, 5), 20));
begin
  return query
  with due as (
    select pa.id
    from public.commerce_payment_attempts pa
    where pa.status in ('pending','failed')
      and pa.provider in ('paystack','flutterwave')
      and pa.provider_reference is not null
      and pa.reconciliation_status = 'pending'
      and pa.next_reconciliation_at <= now()
    order by pa.next_reconciliation_at asc, pa.created_at asc
    limit v_batch_size
    for update skip locked
  ),
  claimed as (
    update public.commerce_payment_attempts pa
    set reconciliation_attempts = pa.reconciliation_attempts + 1,
        last_reconciled_at = now(),
        next_reconciliation_at = case
          when pa.reconciliation_attempts + 1 >= 12 then null
          else now() + make_interval(secs => least(
            3600,
            (120 * power(2, least(pa.reconciliation_attempts, 5)))::integer
          ))
        end,
        reconciliation_status = case
          when pa.reconciliation_attempts + 1 >= 12 then 'manual_review'
          else 'pending'
        end
    from due
    where pa.id = due.id
    returning pa.id, pa.provider, pa.provider_reference, pa.amount_minor, pa.currency, pa.reconciliation_attempts
  )
  select c.id, c.provider, c.provider_reference, c.amount_minor, c.currency, c.reconciliation_attempts
  from claimed c;
end;
$$;

revoke all on function public.claim_commerce_payment_reconciliation_jobs(integer) from public, anon, authenticated;
grant execute on function public.claim_commerce_payment_reconciliation_jobs(integer) to service_role;

create or replace function public.complete_commerce_payment_reconciliation(p_payment_attempt_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.commerce_payment_attempts
  set reconciliation_status = 'resolved',
      next_reconciliation_at = null,
      last_reconciliation_error = null
  where id = p_payment_attempt_id
    and status in ('succeeded','failed');

  return found;
end;
$$;

revoke all on function public.complete_commerce_payment_reconciliation(uuid) from public, anon, authenticated;
grant execute on function public.complete_commerce_payment_reconciliation(uuid) to service_role;

create or replace function public.record_commerce_payment_reconciliation_error(
  p_payment_attempt_id uuid,
  p_error text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.commerce_payment_attempts
  set last_reconciliation_error = left(coalesce(p_error, 'Reconciliation failed'), 500)
  where id = p_payment_attempt_id
    and reconciliation_status in ('pending','manual_review');

  return found;
end;
$$;

revoke all on function public.record_commerce_payment_reconciliation_error(uuid,text) from public, anon, authenticated;
grant execute on function public.record_commerce_payment_reconciliation_error(uuid,text) to service_role;
