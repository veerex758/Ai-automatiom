-- Recipient-controlled delivery handoff. The OTP is delivered out-of-band by Termii SMS.
-- Only a keyed hash is persisted; browser roles cannot read or verify OTP records.

-- An order with courier shipments cannot be declared fulfilled before every recipient handoff.
create or replace function commerce_private.require_handoff_before_order_fulfillment()
returns trigger language plpgsql security definer set search_path='' as $handoff_guard$
begin
  if new.status='fulfilled' and old.status is distinct from 'fulfilled'
    and exists (
      select 1 from public.commerce_shipments s
      where s.order_id=new.id and s.workspace_id=new.workspace_id
        and s.status<>'delivered'
    ) then
    raise exception 'Recipient handoff verification is required before order fulfillment'
      using errcode='23514';
  end if;
  return new;
end;
$handoff_guard$;
drop trigger if exists commerce_orders_require_handoff_before_fulfilled on public.commerce_orders;
create trigger commerce_orders_require_handoff_before_fulfilled
before update of status on public.commerce_orders
for each row execute function commerce_private.require_handoff_before_order_fulfillment();

alter table public.commerce_shipments
  add column if not exists handoff_verified_at timestamptz,
  add column if not exists provider_delivered_at timestamptz;

create table public.commerce_shipment_handoff_otps (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  shipment_id uuid not null,
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  issued_at timestamptz not null default now(),
  expires_at timestamptz not null,
  attempts integer not null default 0 check (attempts between 0 and 5),
  issue_count integer not null default 1 check (issue_count between 1 and 3),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (shipment_id, workspace_id)
    references public.commerce_shipments(id, workspace_id) on delete cascade,
  unique (shipment_id),
  check (expires_at > issued_at),
  check (verified_at is null or verified_at >= issued_at)
);

create index commerce_shipment_handoff_otp_expiry_idx
  on public.commerce_shipment_handoff_otps(expires_at)
  where verified_at is null;

alter table public.commerce_shipment_handoff_otps enable row level security;
revoke all on public.commerce_shipment_handoff_otps from public, anon, authenticated;
grant all on public.commerce_shipment_handoff_otps to service_role;

create or replace function public.issue_commerce_shipment_handoff_otp(
  p_workspace_id uuid,
  p_shipment_id uuid,
  p_code_hash text,
  p_expires_at timestamptz
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_shipment public.commerce_shipments%rowtype;
  v_otp public.commerce_shipment_handoff_otps%rowtype;
begin
  if coalesce(auth.jwt()->>'role','') <> 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$'
    or p_expires_at < now()+interval '14 minutes'
    or p_expires_at > now()+interval '16 minutes' then
    raise exception 'Invalid handoff code parameters' using errcode='22023';
  end if;

  select s.* into v_shipment
  from public.commerce_shipments s
  join public.commerce_orders o on o.id=s.order_id and o.workspace_id=s.workspace_id
  where s.id=p_shipment_id and s.workspace_id=p_workspace_id
    and s.status='out_for_delivery' and s.handoff_verified_at is null
    and o.payment_status='paid'
  for update of s;
  if not found then return jsonb_build_object('status','not_ready'); end if;

  select * into v_otp from public.commerce_shipment_handoff_otps
  where shipment_id=p_shipment_id and workspace_id=p_workspace_id
  for update;

  if found then
    if v_otp.verified_at is not null then
      return jsonb_build_object('status','already_verified');
    end if;
    if v_otp.expires_at>now() then
      return jsonb_build_object('status','active');
    end if;
    if v_otp.issue_count>=3 then
      return jsonb_build_object('status','issue_limit');
    end if;
    if v_otp.issued_at>now()-interval '60 seconds' then
      return jsonb_build_object('status','cooldown');
    end if;
    update public.commerce_shipment_handoff_otps
    set code_hash=p_code_hash,issued_at=now(),expires_at=p_expires_at,
        attempts=0,issue_count=issue_count+1,updated_at=now()
    where id=v_otp.id;
  else
    insert into public.commerce_shipment_handoff_otps(
      workspace_id,shipment_id,code_hash,issued_at,expires_at,attempts,issue_count
    ) values (p_workspace_id,p_shipment_id,p_code_hash,now(),p_expires_at,0,1);
  end if;

  return jsonb_build_object('status','issued');
end;
$$;
revoke all on function public.issue_commerce_shipment_handoff_otp(uuid,uuid,text,timestamptz)
  from public,anon,authenticated;
grant execute on function public.issue_commerce_shipment_handoff_otp(uuid,uuid,text,timestamptz)
  to service_role;

create or replace function public.revoke_commerce_shipment_handoff_otp(
  p_workspace_id uuid,p_shipment_id uuid,p_code_hash text
)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if coalesce(auth.jwt()->>'role','') <> 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  update public.commerce_shipment_handoff_otps
  set code_hash=repeat('0',64),attempts=5,
      issued_at=now()-interval '61 seconds',
      expires_at=now()-interval '60 seconds',
      updated_at=now()
  where workspace_id=p_workspace_id and shipment_id=p_shipment_id
    and code_hash=p_code_hash and verified_at is null;
  return found;
end;
$$;
revoke all on function public.revoke_commerce_shipment_handoff_otp(uuid,uuid,text)
  from public,anon,authenticated;
grant execute on function public.revoke_commerce_shipment_handoff_otp(uuid,uuid,text)
  to service_role;

create or replace function public.verify_commerce_shipment_handoff_otp(
  p_workspace_id uuid,p_shipment_id uuid,p_code_hash text
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_otp public.commerce_shipment_handoff_otps%rowtype;
  v_shipment public.commerce_shipments%rowtype;
  v_attempts integer;
begin
  if coalesce(auth.jwt()->>'role','') <> 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_code_hash is null or p_code_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid handoff code parameters' using errcode='22023';
  end if;

  select s.* into v_shipment
  from public.commerce_shipments s
  join public.commerce_orders o on o.id=s.order_id and o.workspace_id=s.workspace_id
  where s.id=p_shipment_id and s.workspace_id=p_workspace_id and o.payment_status='paid'
  for update of s;
  if not found then return jsonb_build_object('status','not_found'); end if;
  if v_shipment.handoff_verified_at is not null or v_shipment.status='delivered' then
    return jsonb_build_object('status','already_verified');
  end if;
  if v_shipment.status<>'out_for_delivery' then
    return jsonb_build_object('status','not_ready');
  end if;

  select * into v_otp from public.commerce_shipment_handoff_otps
  where shipment_id=p_shipment_id and workspace_id=p_workspace_id
  for update;
  if not found then return jsonb_build_object('status','not_issued'); end if;
  if v_otp.verified_at is not null then return jsonb_build_object('status','already_verified'); end if;
  if v_otp.expires_at<=now() then return jsonb_build_object('status','expired'); end if;
  if v_otp.attempts>=5 then return jsonb_build_object('status','locked'); end if;

  if v_otp.code_hash<>p_code_hash then
    update public.commerce_shipment_handoff_otps
    set attempts=attempts+1,updated_at=now()
    where id=v_otp.id returning attempts into v_attempts;
    return jsonb_build_object('status',case when v_attempts>=5 then 'locked' else 'invalid' end);
  end if;

  update public.commerce_shipment_handoff_otps
  set verified_at=now(),updated_at=now()
  where id=v_otp.id;

  update public.commerce_shipments
  set status='delivered',handoff_verified_at=now(),updated_at=now()
  where id=p_shipment_id and workspace_id=p_workspace_id;

  insert into public.commerce_shipment_events(
    workspace_id,origin_workspace_id,shipment_id,event_fingerprint,provider_status,
    normalized_status,message,happened_at
  ) values (
    v_shipment.workspace_id,v_shipment.origin_workspace_id,v_shipment.id,
    encode(extensions.digest(v_shipment.id::text||':handoff-verified:'||v_otp.id::text,'sha256'),'hex'),
    'handoff_otp_verified','delivered','Recipient handoff verified by SMS one-time code',now()
  ) on conflict(shipment_id,event_fingerprint) do nothing;

  update public.commerce_dropship_fulfilments
  set status='delivered',delivered_at=coalesce(delivered_at,now()),updated_at=now()
  where shipment_id=p_shipment_id and status='shipped';

  return jsonb_build_object('status','verified');
end;
$$;
revoke all on function public.verify_commerce_shipment_handoff_otp(uuid,uuid,text)
  from public,anon,authenticated;
grant execute on function public.verify_commerce_shipment_handoff_otp(uuid,uuid,text)
  to service_role;

-- Provider delivery is evidence, not recipient handoff proof.
create or replace function commerce_private.complete_commerce_shipment_booking(
  p_shipment_id uuid,p_provider_shipment_id text,p_tracking_reference text,p_tracking_url text,
  p_courier_name text,p_provider_status text
)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_s public.commerce_shipments%rowtype;
  v_status text;
  v_provider_delivered boolean;
begin
  select * into v_s from public.commerce_shipments where id=p_shipment_id for update;
  if not found or v_s.status<>'booking' or v_s.provider_shipment_id is not null then return false; end if;

  v_provider_delivered:=lower(coalesce(p_provider_status,''))='completed';
  v_status:=case lower(coalesce(p_provider_status,'')) when 'pending' then 'booked'
    when 'confirmed' then 'booked' when 'picked_up' then 'picked_up'
    when 'in_transit' then 'in_transit' when 'completed' then 'out_for_delivery'
    when 'cancelled' then 'cancelled' else 'exception' end;

  if p_provider_shipment_id is null or char_length(p_provider_shipment_id) not between 3 and 120
    or (p_tracking_url is not null and p_tracking_url !~ '^https://') then
    raise exception 'Provider shipment confirmation was incomplete' using errcode='22023';
  end if;

  update public.commerce_shipments set provider_shipment_id=p_provider_shipment_id,
    tracking_reference=nullif(btrim(coalesce(p_tracking_reference,'')),''),
    tracking_url=p_tracking_url,courier_name=coalesce(nullif(btrim(coalesce(p_courier_name,'')),''),courier_name),
    status=v_status,provider_delivered_at=case when v_provider_delivered then now() else provider_delivered_at end,
    booked_at=now(),next_attempt_at=null,last_error=null,updated_at=now()
  where id=p_shipment_id;

  insert into public.commerce_shipment_events(
    workspace_id,origin_workspace_id,shipment_id,event_fingerprint,provider_event_id,
    provider_status,normalized_status,message,happened_at
  ) values (
    v_s.workspace_id,v_s.origin_workspace_id,p_shipment_id,
    encode(extensions.digest(v_s.id::text||':booked:'||p_provider_shipment_id,'sha256'),'hex'),
    p_provider_shipment_id,p_provider_status,v_status,
    case when v_provider_delivered then 'Courier reported delivery; waiting for SMS handoff verification'
      else 'Shipment booked with courier' end,now()
  ) on conflict(shipment_id,event_fingerprint) do nothing;

  update public.commerce_dropship_fulfilments set shipment_id=p_shipment_id,status='shipped',
    carrier=coalesce(nullif(btrim(coalesce(p_courier_name,'')),''),carrier),
    tracking_reference=nullif(btrim(coalesce(p_tracking_reference,'')),''),
    shipped_at=coalesce(shipped_at,now()),updated_at=now()
  where order_id=v_s.order_id and reseller_workspace_id=v_s.workspace_id
    and supplier_workspace_id=v_s.origin_workspace_id and status='packed';
  return true;
end;
$$;
revoke all on function commerce_private.complete_commerce_shipment_booking(uuid,text,text,text,text,text)
  from public,anon,authenticated;
grant execute on function commerce_private.complete_commerce_shipment_booking(uuid,text,text,text,text,text)
  to service_role;

create or replace function public.complete_commerce_shipment_booking(
  p_shipment_id uuid,p_provider_shipment_id text,p_tracking_reference text,p_tracking_url text,
  p_courier_name text,p_provider_status text
)
returns boolean language sql security definer set search_path='' as $$
  select commerce_private.complete_commerce_shipment_booking(
    p_shipment_id,p_provider_shipment_id,p_tracking_reference,p_tracking_url,p_courier_name,p_provider_status
  );
$$;
revoke all on function public.complete_commerce_shipment_booking(uuid,text,text,text,text,text)
  from public,anon,authenticated;
grant execute on function public.complete_commerce_shipment_booking(uuid,text,text,text,text,text)
  to service_role;

create or replace function commerce_private.record_commerce_shipment_event(
  p_shipment_id uuid,p_event_fingerprint text,p_provider_event_id text,p_provider_status text,
  p_normalized_status text,p_location text,p_message text,p_happened_at timestamptz,
  p_tracking_reference text,p_tracking_url text,p_courier_name text
)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_s public.commerce_shipments%rowtype;
  v_event_status text:=p_normalized_status;
  v_event_message text:=left(p_message,500);
  v_current_rank integer;
  v_next_rank integer;
  v_inserted integer;
begin
  if p_event_fingerprint is null or p_event_fingerprint !~ '^[0-9a-f]{64}$'
    or p_normalized_status not in ('booked','picked_up','in_transit','out_for_delivery','delivered','delivery_failed','cancelled','exception') then
    raise exception 'Invalid shipment event' using errcode='22023';
  end if;

  select * into v_s from public.commerce_shipments where id=p_shipment_id for update;
  if not found or v_s.provider_shipment_id is null then return false; end if;

  if p_normalized_status='delivered' and v_s.handoff_verified_at is null
    and v_s.status not in ('delivered','cancelled') then
    v_event_status:='out_for_delivery';
    v_event_message:='Courier reported delivery; waiting for recipient SMS handoff verification';
  end if;

  insert into public.commerce_shipment_events(
    workspace_id,origin_workspace_id,shipment_id,event_fingerprint,provider_event_id,
    provider_status,normalized_status,location,message,happened_at
  ) values (
    v_s.workspace_id,v_s.origin_workspace_id,p_shipment_id,p_event_fingerprint,p_provider_event_id,
    p_provider_status,v_event_status,left(p_location,180),v_event_message,p_happened_at
  ) on conflict(shipment_id,event_fingerprint) do nothing;
  get diagnostics v_inserted=row_count;
  if v_inserted=0 then return true; end if;

  v_current_rank:=case v_s.status when 'awaiting_payment' then 0 when 'awaiting_supplier' then 0
    when 'booking_pending' then 0 when 'booking' then 0 when 'retry_scheduled' then 0
    when 'booked' then 1 when 'picked_up' then 2 when 'in_transit' then 3 when 'out_for_delivery' then 4
    when 'delivered' then 5 else -1 end;
  v_next_rank:=case v_event_status when 'booked' then 1 when 'picked_up' then 2 when 'in_transit' then 3
    when 'out_for_delivery' then 4 when 'delivered' then 5 else -1 end;

  if p_normalized_status='delivered' and v_s.handoff_verified_at is null
    and v_s.status not in ('delivered','cancelled') then
    update public.commerce_shipments set status='out_for_delivery',
      provider_delivered_at=coalesce(provider_delivered_at,now()),
      tracking_reference=coalesce(nullif(btrim(coalesce(p_tracking_reference,'')),''),tracking_reference),
      tracking_url=coalesce(p_tracking_url,tracking_url),
      courier_name=coalesce(nullif(btrim(coalesce(p_courier_name,'')),''),courier_name),
      last_synced_at=now(),updated_at=now()
    where id=p_shipment_id;
  elsif v_s.status not in ('delivered','cancelled')
    and (v_next_rank>=v_current_rank or p_normalized_status in ('delivery_failed','cancelled','exception')) then
    update public.commerce_shipments set status=v_event_status,
      tracking_reference=coalesce(nullif(btrim(coalesce(p_tracking_reference,'')),''),tracking_reference),
      tracking_url=coalesce(p_tracking_url,tracking_url),
      courier_name=coalesce(nullif(btrim(coalesce(p_courier_name,'')),''),courier_name),
      last_synced_at=now(),updated_at=now()
    where id=p_shipment_id;
  end if;

  if p_normalized_status='delivered' and
    (v_s.handoff_verified_at is not null or v_s.status='delivered') then
    update public.commerce_dropship_fulfilments set status='delivered',
      delivered_at=coalesce(delivered_at,now()),updated_at=now()
    where shipment_id=p_shipment_id and status='shipped';
  end if;
  return true;
end;
$$;
revoke all on function commerce_private.record_commerce_shipment_event(uuid,text,text,text,text,text,text,timestamptz,text,text,text)
  from public,anon,authenticated;
grant execute on function commerce_private.record_commerce_shipment_event(uuid,text,text,text,text,text,text,timestamptz,text,text,text)
  to service_role;

create or replace function public.record_commerce_shipment_event(
  p_shipment_id uuid,p_event_fingerprint text,p_provider_event_id text,p_provider_status text,
  p_normalized_status text,p_location text,p_message text,p_happened_at timestamptz,
  p_tracking_reference text,p_tracking_url text,p_courier_name text
)
returns boolean language sql security definer set search_path='' as $$
  select commerce_private.record_commerce_shipment_event(
    p_shipment_id,p_event_fingerprint,p_provider_event_id,p_provider_status,p_normalized_status,
    p_location,p_message,p_happened_at,p_tracking_reference,p_tracking_url,p_courier_name
  );
$$;
revoke all on function public.record_commerce_shipment_event(uuid,text,text,text,text,text,text,timestamptz,text,text,text)
  from public,anon,authenticated;
grant execute on function public.record_commerce_shipment_event(uuid,text,text,text,text,text,text,timestamptz,text,text,text)
  to service_role;

-- Guest tracking remains limited to tracking fields and adds only the opaque shipment ID
-- and whether the carrier reported delivery. It never returns the OTP/hash or buyer address.
create or replace function public.get_guest_commerce_shipment_tracking(p_public_token text)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',s.id,'status',s.status,'provider_delivered_at',s.provider_delivered_at,
    'courier_name',s.courier_name,'tracking_reference',s.tracking_reference,
    'tracking_url',s.tracking_url,'created_at',s.created_at,
    'events',coalesce((
      select jsonb_agg(jsonb_build_object(
        'status',e.normalized_status,'message',e.message,'location',e.location,'happened_at',e.happened_at
      ) order by e.happened_at nulls last,e.received_at)
      from public.commerce_shipment_events e where e.shipment_id=s.id
    ),'[]'::jsonb)
  ) order by s.created_at),'[]'::jsonb)
  from public.commerce_shipments s
  join public.commerce_orders o on o.id=s.order_id and o.workspace_id=s.workspace_id
  where o.public_token=p_public_token and p_public_token ~ '^[0-9a-f]{32}$' and o.payment_status='paid';
$$;
revoke all on function public.get_guest_commerce_shipment_tracking(text) from public,anon,authenticated;
grant execute on function public.get_guest_commerce_shipment_tracking(text) to service_role;
