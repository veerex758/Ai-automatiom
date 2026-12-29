-- Durable transactional customer SMS notifications (separate from marketing).
-- The outbox stores order references and event names only. Recipient phone numbers
-- are resolved at send time from the restricted order-address record.
alter table public.commerce_order_addresses
  add column if not exists transactional_sms_opt_in boolean not null default false;

create table public.commerce_transactional_notification_outbox (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  order_id uuid not null,
  shipment_id uuid,
  notification_type text not null check(notification_type in (
    'payment_confirmed','shipment_booked','shipment_picked_up','shipment_in_transit',
    'shipment_out_for_delivery','shipment_delivered','shipment_exception'
  )),
  channel text not null default 'sms' check(channel='sms'),
  status text not null default 'pending' check(status in (
    'pending','processing','retry','sent','suppressed','dead_letter'
  )),
  dedupe_key text not null unique,
  attempts integer not null default 0 check(attempts>=0),
  max_attempts smallint not null default 6 check(max_attempts between 1 and 10),
  next_attempt_at timestamptz not null default now(),
  lease_owner text,
  lease_expires_at timestamptz,
  provider text,
  provider_message_id text,
  last_error_code text check(last_error_code is null or last_error_code ~ '^[a-z0-9_]{1,64}$'),
  suppressed_reason text check(suppressed_reason is null or suppressed_reason in ('customer_opted_out','invalid_contact','provider_unconfigured')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  foreign key(order_id,workspace_id) references public.commerce_orders(id,workspace_id) on delete cascade,
  foreign key(shipment_id,workspace_id) references public.commerce_shipments(id,workspace_id) on delete cascade,
  check((status='processing' and lease_owner is not null and lease_expires_at is not null)
    or status<>'processing')
);

create index commerce_notification_outbox_claim_idx
  on public.commerce_transactional_notification_outbox(status,next_attempt_at,created_at)
  where status in ('pending','retry','processing');
create index commerce_notification_outbox_workspace_idx
  on public.commerce_transactional_notification_outbox(workspace_id,created_at desc);

alter table public.commerce_transactional_notification_outbox enable row level security;
revoke all on public.commerce_transactional_notification_outbox from public,anon,authenticated;
grant all on public.commerce_transactional_notification_outbox to service_role;

create or replace function commerce_private.enqueue_commerce_transactional_notification(
  p_workspace_id uuid,p_order_id uuid,p_notification_type text,p_shipment_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path=''
as $fn$
declare
  v_opt_in boolean;
  v_id uuid;
  v_status text;
  v_key text;
begin
  if p_notification_type not in (
    'payment_confirmed','shipment_booked','shipment_picked_up','shipment_in_transit',
    'shipment_out_for_delivery','shipment_delivered','shipment_exception'
  ) then
    raise exception 'Unsupported transactional notification type' using errcode='22023';
  end if;
  if not exists(select 1 from public.commerce_orders o where o.id=p_order_id and o.workspace_id=p_workspace_id) then
    raise exception 'Notification order not found' using errcode='23503';
  end if;
  select coalesce(a.transactional_sms_opt_in,false) into v_opt_in
  from public.commerce_order_addresses a
  where a.order_id=p_order_id and a.workspace_id=p_workspace_id;
  v_status:=case when coalesce(v_opt_in,false) then 'pending' else 'suppressed' end;
  v_key:=p_order_id::text||':'||coalesce(p_shipment_id::text,'order')||':'||p_notification_type;
  insert into public.commerce_transactional_notification_outbox(
    workspace_id,order_id,shipment_id,notification_type,status,dedupe_key,suppressed_reason
  ) values (
    p_workspace_id,p_order_id,p_shipment_id,p_notification_type,v_status,v_key,
    case when v_status='suppressed' then 'customer_opted_out' else null end
  )
  on conflict(dedupe_key) do update set dedupe_key=excluded.dedupe_key
  returning id into v_id;
  return v_id;
end;
$fn$;
revoke all on function commerce_private.enqueue_commerce_transactional_notification(uuid,uuid,text,uuid) from public,anon,authenticated,service_role;

create or replace function commerce_private.enqueue_paid_order_notification()
returns trigger
language plpgsql
security definer
set search_path=''
as $fn$
begin
  if new.payment_status='paid' and old.payment_status is distinct from new.payment_status then
    perform commerce_private.enqueue_commerce_transactional_notification(
      new.workspace_id,new.id,'payment_confirmed',null
    );
  end if;
  return new;
end;
$fn$;
revoke all on function commerce_private.enqueue_paid_order_notification() from public,anon,authenticated,service_role;

drop trigger if exists commerce_orders_transactional_notification on public.commerce_orders;
create trigger commerce_orders_transactional_notification
after update of payment_status on public.commerce_orders
for each row execute function commerce_private.enqueue_paid_order_notification();

create or replace function commerce_private.enqueue_shipment_status_notification()
returns trigger
language plpgsql
security definer
set search_path=''
as $fn$
declare v_type text;
begin
  if new.status is not distinct from old.status then return new; end if;
  v_type:=case new.status
    when 'booked' then 'shipment_booked'
    when 'picked_up' then 'shipment_picked_up'
    when 'in_transit' then 'shipment_in_transit'
    when 'out_for_delivery' then 'shipment_out_for_delivery'
    when 'delivered' then 'shipment_delivered'
    when 'delivery_failed' then 'shipment_exception'
    when 'exception' then 'shipment_exception'
    else null
  end;
  if v_type is not null then
    perform commerce_private.enqueue_commerce_transactional_notification(
      new.workspace_id,new.order_id,v_type,new.id
    );
  end if;
  return new;
end;
$fn$;
revoke all on function commerce_private.enqueue_shipment_status_notification() from public,anon,authenticated,service_role;

drop trigger if exists commerce_shipments_transactional_notification on public.commerce_shipments;
create trigger commerce_shipments_transactional_notification
after update of status on public.commerce_shipments
for each row execute function commerce_private.enqueue_shipment_status_notification();

create or replace function commerce_private.claim_commerce_transactional_notifications(
  p_worker_id text,p_batch_size integer default 20
)
returns table(
  id uuid,workspace_id uuid,order_id uuid,shipment_id uuid,notification_type text,attempts integer
)
language plpgsql
security definer
set search_path=''
as $fn$
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Transactional notification worker requires service role' using errcode='42501';
  end if;
  if p_worker_id is null or p_worker_id !~ '^[a-zA-Z0-9_-]{8,80}$'
    or p_batch_size is null or p_batch_size<1 or p_batch_size>100 then
    raise exception 'Invalid notification worker claim' using errcode='22023';
  end if;

  update public.commerce_transactional_notification_outbox o
  set status='dead_letter',lease_owner=null,lease_expires_at=null,
      last_error_code='lease_expired_max_attempts',updated_at=now()
  where o.status='processing' and o.lease_expires_at<now() and o.attempts>=o.max_attempts;

  return query
  with candidates as (
    select o.id
    from public.commerce_transactional_notification_outbox o
    where (
      (o.status in ('pending','retry') and o.next_attempt_at<=now())
      or (o.status='processing' and o.lease_expires_at<now() and o.attempts<o.max_attempts)
    )
    order by o.next_attempt_at,o.created_at
    for update skip locked
    limit p_batch_size
  )
  update public.commerce_transactional_notification_outbox o
  set status='processing',attempts=o.attempts+1,
      lease_owner=p_worker_id,lease_expires_at=now()+interval '90 seconds',updated_at=now()
  from candidates c
  where o.id=c.id
  returning o.id,o.workspace_id,o.order_id,o.shipment_id,o.notification_type,o.attempts;
end;
$fn$;
revoke all on function commerce_private.claim_commerce_transactional_notifications(text,integer) from public,anon,authenticated;
grant execute on function commerce_private.claim_commerce_transactional_notifications(text,integer) to service_role;

create or replace function public.claim_commerce_transactional_notifications(p_worker_id text,p_batch_size integer default 20)
returns table(id uuid,workspace_id uuid,order_id uuid,shipment_id uuid,notification_type text,attempts integer)
language sql security invoker set search_path=''
as $$ select * from commerce_private.claim_commerce_transactional_notifications(p_worker_id,p_batch_size); $$;
revoke all on function public.claim_commerce_transactional_notifications(text,integer) from public,anon,authenticated;
grant execute on function public.claim_commerce_transactional_notifications(text,integer) to service_role;

create or replace function commerce_private.complete_commerce_transactional_notification(
  p_id uuid,p_worker_id text,p_provider_message_id text
)
returns boolean
language plpgsql security definer set search_path=''
as $fn$
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
  update public.commerce_transactional_notification_outbox
  set status='sent',provider='termii',provider_message_id=left(coalesce(p_provider_message_id,''),160),
      sent_at=now(),lease_owner=null,lease_expires_at=null,last_error_code=null,
      suppressed_reason=null,updated_at=now()
  where id=p_id and status='processing' and lease_owner=p_worker_id
    and p_provider_message_id is not null and char_length(p_provider_message_id) between 1 and 160;
  return found;
end;
$fn$;
revoke all on function commerce_private.complete_commerce_transactional_notification(uuid,text,text) from public,anon,authenticated;
grant execute on function commerce_private.complete_commerce_transactional_notification(uuid,text,text) to service_role;

create or replace function public.complete_commerce_transactional_notification(p_id uuid,p_worker_id text,p_provider_message_id text)
returns boolean language sql security invoker set search_path=''
as $$ select commerce_private.complete_commerce_transactional_notification(p_id,p_worker_id,p_provider_message_id); $$;
revoke all on function public.complete_commerce_transactional_notification(uuid,text,text) from public,anon,authenticated;
grant execute on function public.complete_commerce_transactional_notification(uuid,text,text) to service_role;

create or replace function commerce_private.fail_commerce_transactional_notification(
  p_id uuid,p_worker_id text,p_error_code text
)
returns text
language plpgsql security definer set search_path=''
as $fn$
declare v_status text;
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
  update public.commerce_transactional_notification_outbox
  set status=case when attempts>=max_attempts then 'dead_letter' else 'retry' end,
      next_attempt_at=now()+make_interval(secs=>least(3600,(60*power(2,greatest(attempts-1,0)))::integer)),
      lease_owner=null,lease_expires_at=null,
      last_error_code=case when p_error_code ~ '^[a-z0-9_]{1,64}$' then p_error_code else 'provider_error' end,
      updated_at=now()
  where id=p_id and status='processing' and lease_owner=p_worker_id
  returning status into v_status;
  return v_status;
end;
$fn$;
revoke all on function commerce_private.fail_commerce_transactional_notification(uuid,text,text) from public,anon,authenticated;
grant execute on function commerce_private.fail_commerce_transactional_notification(uuid,text,text) to service_role;

create or replace function public.fail_commerce_transactional_notification(p_id uuid,p_worker_id text,p_error_code text)
returns text language sql security invoker set search_path=''
as $$ select commerce_private.fail_commerce_transactional_notification(p_id,p_worker_id,p_error_code); $$;
revoke all on function public.fail_commerce_transactional_notification(uuid,text,text) from public,anon,authenticated;
grant execute on function public.fail_commerce_transactional_notification(uuid,text,text) to service_role;


create or replace function commerce_private.suppress_commerce_transactional_notification(
  p_id uuid,p_worker_id text,p_reason text
)
returns boolean
language plpgsql security definer set search_path=''
as $fn$
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_reason not in ('customer_opted_out','invalid_contact','provider_unconfigured') then
    raise exception 'Invalid suppression reason' using errcode='22023';
  end if;
  update public.commerce_transactional_notification_outbox
  set status='suppressed',suppressed_reason=p_reason,lease_owner=null,lease_expires_at=null,
      last_error_code=null,updated_at=now()
  where id=p_id and status='processing' and lease_owner=p_worker_id;
  return found;
end;
$fn$;
revoke all on function commerce_private.suppress_commerce_transactional_notification(uuid,text,text) from public,anon,authenticated;
grant execute on function commerce_private.suppress_commerce_transactional_notification(uuid,text,text) to service_role;

create or replace function public.suppress_commerce_transactional_notification(p_id uuid,p_worker_id text,p_reason text)
returns boolean language sql security invoker set search_path=''
as $$ select commerce_private.suppress_commerce_transactional_notification(p_id,p_worker_id,p_reason); $$;
revoke all on function public.suppress_commerce_transactional_notification(uuid,text,text) from public,anon,authenticated;
grant execute on function public.suppress_commerce_transactional_notification(uuid,text,text) to service_role;
