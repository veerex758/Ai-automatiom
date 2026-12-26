-- Correct financial statement aggregation and recover jobs that lose their final lease.

create or replace view public.commerce_trial_balance
with (security_invoker=true)
as
select
  a.workspace_id,
  a.id as account_id,
  a.code,
  a.name,
  a.account_type,
  a.normal_balance,
  coalesce(sum(l.debit_minor) filter (where e.id is not null),0)::bigint as debit_total_minor,
  coalesce(sum(l.credit_minor) filter (where e.id is not null),0)::bigint as credit_total_minor,
  (
    coalesce(sum(l.debit_minor) filter (where e.id is not null),0)
    - coalesce(sum(l.credit_minor) filter (where e.id is not null),0)
  )::bigint as net_debit_minor
from public.commerce_chart_of_accounts a
left join public.commerce_journal_lines l
  on l.account_id=a.id and l.workspace_id=a.workspace_id
left join public.commerce_journal_entries e
  on e.id=l.journal_entry_id and e.workspace_id=l.workspace_id and e.status='posted'
group by a.workspace_id,a.id,a.code,a.name,a.account_type,a.normal_balance;

create or replace view public.commerce_profit_and_loss
with (security_invoker=true)
as
select
  a.workspace_id,
  a.account_type,
  a.code,
  a.name,
  coalesce(sum(l.credit_minor-l.debit_minor) filter (where e.id is not null),0)::bigint as net_amount_minor
from public.commerce_chart_of_accounts a
left join public.commerce_journal_lines l
  on l.account_id=a.id and l.workspace_id=a.workspace_id
left join public.commerce_journal_entries e
  on e.id=l.journal_entry_id and e.workspace_id=l.workspace_id and e.status='posted'
where a.account_type in ('revenue','expense')
group by a.workspace_id,a.account_type,a.code,a.name;

create or replace view public.commerce_balance_sheet
with (security_invoker=true)
as
select
  a.workspace_id,
  a.account_type,
  a.code,
  a.name,
  case when a.normal_balance='debit'
    then coalesce(sum(l.debit_minor-l.credit_minor) filter (where e.id is not null),0)
    else coalesce(sum(l.credit_minor-l.debit_minor) filter (where e.id is not null),0)
  end::bigint as balance_minor
from public.commerce_chart_of_accounts a
left join public.commerce_journal_lines l
  on l.account_id=a.id and l.workspace_id=a.workspace_id
left join public.commerce_journal_entries e
  on e.id=l.journal_entry_id and e.workspace_id=l.workspace_id and e.status='posted'
where a.account_type in ('asset','liability','equity')
group by a.workspace_id,a.account_type,a.code,a.name,a.normal_balance;

create or replace function public.claim_commerce_operations_jobs(
  p_worker_id text,
  p_batch_size integer default 20
)
returns table(id uuid,workspace_id uuid,job_type text,payload jsonb,attempts integer)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('request.jwt.claims',true)::jsonb->>'role','')<>'service_role' then
    raise exception 'Only the operations worker may claim jobs' using errcode='42501';
  end if;
  if p_worker_id is null or p_worker_id !~ '^[a-zA-Z0-9._:-]{3,120}$' then
    raise exception 'Invalid worker identity' using errcode='22023';
  end if;

  -- A worker may disappear after consuming the final attempt. Expired jobs at
  -- their attempt ceiling must move to dead-letter and emit a durable alert.
  with exhausted as (
    update public.commerce_operations_jobs as job
    set status='dead_letter',lease_owner=null,lease_expires_at=null,
        last_error_code='lease_expired_final_attempt',updated_at=now()
    where job.status='running' and job.lease_expires_at<=now()
      and job.attempts>=job.max_attempts
    returning job.id,job.workspace_id
  )
  insert into public.commerce_operations_notifications(
    workspace_id,notification_key,severity,title,details
  )
  select exhausted.workspace_id,'dead-letter:'||exhausted.id::text,'critical',
    'An operations job lost its final worker lease',
    'The worker lease expired after the maximum number of attempts.'
  from exhausted;
  -- The UPDATE CTE can return each exhausted job only once: the status change
  -- is transactional, so concurrent workers cannot enqueue this alert twice.

  return query
  with candidates as (
    select j.id
    from public.commerce_operations_jobs j
    where j.scheduled_at<=now()
      and (
        j.status in ('queued','retry')
        or (j.status='running' and j.lease_expires_at<now() and j.attempts<j.max_attempts)
      )
      and j.attempts<j.max_attempts
    order by j.scheduled_at,j.created_at
    for update skip locked
    limit greatest(1,least(coalesce(p_batch_size,20),100))
  ), claimed as (
    update public.commerce_operations_jobs j
    set status='running',lease_owner=p_worker_id,
        lease_expires_at=now()+interval '90 seconds',
        attempts=j.attempts+1,updated_at=now()
    from candidates c
    where j.id=c.id
    returning j.id,j.workspace_id,j.job_type,j.payload,j.attempts
  )
  select claimed.id,claimed.workspace_id,claimed.job_type,claimed.payload,claimed.attempts
  from claimed;
end;
$$;
revoke all on function public.claim_commerce_operations_jobs(text,integer) from public,anon,authenticated;
grant execute on function public.claim_commerce_operations_jobs(text,integer) to service_role;
