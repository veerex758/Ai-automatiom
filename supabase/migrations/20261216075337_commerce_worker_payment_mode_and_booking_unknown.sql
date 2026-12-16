-- Add an explicit stop state for ambiguous shipment-booking outcomes and expose
-- provider_environment to the durable reconciliation worker.

alter table public.commerce_shipments
  drop constraint if exists commerce_shipments_status_check;
alter table public.commerce_shipments
  add constraint commerce_shipments_status_check
  check (status in (
    'awaiting_payment','awaiting_supplier','booking_pending','booking','booking_unknown',
    'retry_scheduled','booked','picked_up','in_transit','out_for_delivery','delivered',
    'delivery_failed','cancel_pending','cancelled','exception','failed'
  )) not valid;

create or replace function commerce_private.fail_commerce_shipment_booking(p_shipment_id uuid,p_error text)
returns text language plpgsql security definer set search_path=''
as $$
declare v_attempts integer; v_status text; v_error text:=left(coalesce(p_error,'Booking failed'),500);
begin
 select booking_attempts into v_attempts
 from public.commerce_shipments where id=p_shipment_id and status='booking' for update;
 if not found then return 'unchanged'; end if;
 v_status:=case
   when left(v_error,10)='ambiguous:' then 'booking_unknown'
   when left(v_error,10)='permanent:' then 'failed'
   when v_attempts>=8 then 'failed'
   else 'retry_scheduled'
 end;
 update public.commerce_shipments
 set status=v_status,
     next_attempt_at=case when v_status='retry_scheduled'
       then now()+make_interval(mins=>least(60,power(2,least(v_attempts,6))::integer))
       else null end,
     last_error=v_error,
     updated_at=now()
 where id=p_shipment_id;
 return v_status;
end;
$$;
revoke all on function commerce_private.fail_commerce_shipment_booking(uuid,text) from public,anon,authenticated;
grant execute on function commerce_private.fail_commerce_shipment_booking(uuid,text) to service_role;
create or replace function public.fail_commerce_shipment_booking(p_shipment_id uuid,p_error text)
returns text language sql security definer set search_path=''
as $$ select commerce_private.fail_commerce_shipment_booking(p_shipment_id,p_error); $$;
revoke all on function public.fail_commerce_shipment_booking(uuid,text) from public,anon,authenticated;
grant execute on function public.fail_commerce_shipment_booking(uuid,text) to service_role;

drop function if exists public.claim_commerce_payment_reconciliation_jobs(integer);
create function public.claim_commerce_payment_reconciliation_jobs(p_batch_size integer default 5)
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
as $$
declare v_batch_size integer:=greatest(1,least(coalesce(p_batch_size,5),20));
begin
 return query
 with due as (
  select pa.id
  from public.commerce_payment_attempts pa
  where pa.status in ('pending','failed')
   and pa.provider in ('paystack','flutterwave')
   and pa.provider_reference is not null
   and pa.reconciliation_status='pending'
   and pa.next_reconciliation_at<=now()
  order by pa.next_reconciliation_at asc,pa.created_at asc
  limit v_batch_size
  for update skip locked
 ),
 claimed as (
  update public.commerce_payment_attempts pa
  set reconciliation_attempts=pa.reconciliation_attempts+1,
      last_reconciled_at=now(),
      next_reconciliation_at=case
       when pa.reconciliation_attempts+1>=12 then null
       else now()+make_interval(secs=>least(3600,(120*power(2,least(pa.reconciliation_attempts,5)))::integer))
      end,
      reconciliation_status=case when pa.reconciliation_attempts+1>=12 then 'manual_review' else 'pending' end
  from due
  where pa.id=due.id
  returning pa.id,pa.provider,pa.provider_reference,pa.amount_minor,pa.currency,pa.reconciliation_attempts,pa.provider_environment
 )
 select c.id,c.provider,c.provider_reference,c.amount_minor,c.currency,c.reconciliation_attempts,c.provider_environment
 from claimed c;
end;
$$;
revoke all on function public.claim_commerce_payment_reconciliation_jobs(integer) from public,anon,authenticated;
grant execute on function public.claim_commerce_payment_reconciliation_jobs(integer) to service_role;
