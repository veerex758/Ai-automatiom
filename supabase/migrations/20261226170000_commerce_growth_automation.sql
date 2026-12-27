-- Phase 3: consent-aware recovery with a durable, tenant-scoped queue.
-- A saved cart contains only validated product/variant snapshots and an opaque
-- customer reference. Contact details remain in commerce_customers.
begin;

create table public.commerce_growth_program_settings (
  workspace_id uuid primary key references public.commerce_workspaces(id) on delete cascade,
  abandoned_cart_recovery_enabled boolean not null default false,
  abandoned_cart_delay_minutes integer not null default 60 check(abandoned_cart_delay_minutes between 15 and 1440),
  abandoned_cart_expiry_hours integer not null default 72 check(abandoned_cart_expiry_hours between 24 and 720),
  referral_program_enabled boolean not null default false,
  referral_inviter_reward_minor bigint not null default 0 check(referral_inviter_reward_minor>=0),
  referral_referred_reward_minor bigint not null default 0 check(referral_referred_reward_minor>=0),
  referral_return_window_days smallint not null default 14 check(referral_return_window_days between 1 and 90),
  affiliate_program_enabled boolean not null default false,
  affiliate_default_commission_bps integer not null default 500 check(affiliate_default_commission_bps between 1 and 5000),
  affiliate_attribution_window_days smallint not null default 30 check(affiliate_attribution_window_days between 1 and 90),
  affiliate_return_window_days smallint not null default 14 check(affiliate_return_window_days between 1 and 90),
  google_feed_enabled boolean not null default false,
  google_feed_country char(2) not null default 'NG' check(google_feed_country ~ '^[A-Z]{2}$'),
  google_feed_currency char(3) not null default 'NGN' check(google_feed_currency ~ '^[A-Z]{3}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.commerce_growth_program_settings(workspace_id)
select id from public.commerce_workspaces
on conflict(workspace_id) do nothing;

create or replace function commerce_private.create_commerce_growth_settings_for_workspace()
returns trigger
language plpgsql
security definer
set search_path=''
as $fn$
begin
  insert into public.commerce_growth_program_settings(workspace_id)
  values(new.id)
  on conflict(workspace_id) do nothing;
  return new;
end;
$fn$;
revoke all on function commerce_private.create_commerce_growth_settings_for_workspace() from public,anon,authenticated,service_role;
drop trigger if exists commerce_growth_settings_after_workspace_insert on public.commerce_workspaces;
create trigger commerce_growth_settings_after_workspace_insert
after insert on public.commerce_workspaces
for each row execute function commerce_private.create_commerce_growth_settings_for_workspace();

alter table public.commerce_order_addresses
  add column if not exists marketing_email_opt_in boolean not null default false,
  add column if not exists marketing_sms_opt_in boolean not null default false;

create table public.commerce_growth_customer_identities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  customer_id uuid not null,
  identity_type text not null check(identity_type in ('email','phone')),
  identity_hash text not null check(identity_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  foreign key(customer_id,workspace_id) references public.commerce_customers(id,workspace_id) on delete cascade,
  unique(workspace_id,identity_type,identity_hash),
  unique(workspace_id,customer_id,identity_type)
);
create index commerce_growth_customer_identity_customer_idx
  on public.commerce_growth_customer_identities(workspace_id,customer_id);

create table public.commerce_growth_customer_preferences (
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  customer_id uuid not null,
  email_opt_in boolean not null default false,
  sms_opt_in boolean not null default false,
  consent_source text not null default 'storefront_checkout'
    check(consent_source in ('storefront_cart','storefront_checkout','merchant_import','customer_settings')),
  consented_at timestamptz,
  revoked_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key(workspace_id,customer_id),
  foreign key(customer_id,workspace_id) references public.commerce_customers(id,workspace_id) on delete cascade,
  check(not (email_opt_in or sms_opt_in) or consented_at is not null)
);

create table public.commerce_growth_cart_sessions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  store_id uuid not null,
  customer_id uuid not null,
  session_hash text not null check(session_hash ~ '^[a-f0-9]{64}$'),
  recovery_token_hash text not null unique check(recovery_token_hash ~ '^[a-f0-9]{64}$'),
  items jsonb not null check(jsonb_typeof(items)='array' and jsonb_array_length(items) between 1 and 20),
  subtotal_minor bigint not null check(subtotal_minor>=0),
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  status text not null default 'open'
    check(status in ('open','checkout_started','recovered','converted','expired','cancelled')),
  email_opt_in boolean not null default false,
  sms_opt_in boolean not null default false,
  order_id uuid,
  last_activity_at timestamptz not null default now(),
  recovery_due_at timestamptz,
  expires_at timestamptz not null,
  recovered_at timestamptz,
  converted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key(store_id,workspace_id) references public.commerce_stores(id,workspace_id) on delete cascade,
  foreign key(customer_id,workspace_id) references public.commerce_customers(id,workspace_id) on delete cascade,
  foreign key(order_id,workspace_id) references public.commerce_orders(id,workspace_id) on delete set null (order_id),
  unique(workspace_id,store_id,session_hash),
  unique(id,workspace_id)
);
create index commerce_growth_cart_due_idx
  on public.commerce_growth_cart_sessions(status,recovery_due_at,expires_at)
  where status in ('open','checkout_started','recovered');
create index commerce_growth_cart_customer_idx
  on public.commerce_growth_cart_sessions(workspace_id,customer_id,last_activity_at desc);

create table public.commerce_growth_recovery_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  cart_session_id uuid not null,
  channel text not null check(channel in ('email','sms')),
  status text not null default 'pending'
    check(status in ('pending','processing','retry','sent','suppressed','cancelled','dead_letter')),
  dedupe_key text not null unique,
  attempts integer not null default 0 check(attempts>=0),
  max_attempts smallint not null default 3 check(max_attempts between 1 and 5),
  next_attempt_at timestamptz not null,
  lease_owner text,
  lease_expires_at timestamptz,
  provider text,
  provider_message_id text,
  last_error_code text check(last_error_code is null or last_error_code ~ '^[a-z0-9_]{1,64}$'),
  suppressed_reason text check(suppressed_reason is null or suppressed_reason in ('customer_opted_out','invalid_contact','provider_unconfigured')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  foreign key(cart_session_id,workspace_id) references public.commerce_growth_cart_sessions(id,workspace_id) on delete cascade,
  unique(cart_session_id,channel),
  check((status='processing' and lease_owner is not null and lease_expires_at is not null) or status<>'processing')
);
create index commerce_growth_recovery_claim_idx
  on public.commerce_growth_recovery_jobs(status,next_attempt_at,created_at)
  where status in ('pending','retry','processing');

alter table public.commerce_growth_program_settings enable row level security;
alter table public.commerce_growth_customer_identities enable row level security;
alter table public.commerce_growth_customer_preferences enable row level security;
alter table public.commerce_growth_cart_sessions enable row level security;
alter table public.commerce_growth_recovery_jobs enable row level security;

revoke all on public.commerce_growth_program_settings from public,anon,authenticated;
revoke all on public.commerce_growth_customer_identities from public,anon,authenticated;
revoke all on public.commerce_growth_customer_preferences from public,anon,authenticated;
revoke all on public.commerce_growth_cart_sessions from public,anon,authenticated;
revoke all on public.commerce_growth_recovery_jobs from public,anon,authenticated;
grant all on public.commerce_growth_program_settings to service_role;
grant all on public.commerce_growth_customer_identities to service_role;
grant all on public.commerce_growth_customer_preferences to service_role;
grant all on public.commerce_growth_cart_sessions to service_role;
grant all on public.commerce_growth_recovery_jobs to service_role;

create or replace function commerce_private.save_commerce_growth_cart_session(
  p_workspace_slug text,
  p_store_slug text,
  p_session_hash text,
  p_recovery_token_hash text,
  p_customer_name text,
  p_email text,
  p_email_hash text,
  p_phone text,
  p_phone_hash text,
  p_items jsonb,
  p_email_opt_in boolean,
  p_sms_opt_in boolean
)
returns jsonb
language plpgsql
security definer
set search_path=''
as $fn$
declare
  v_workspace_id uuid;
  v_store_id uuid;
  v_currency char(3);
  v_settings public.commerce_growth_program_settings%rowtype;
  v_customer_id uuid;
  v_other_customer_id uuid;
  v_match_count integer;
  v_valid_count integer;
  v_subtotal bigint;
  v_items jsonb;
  v_cart_id uuid;
  v_due_at timestamptz;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Growth cart save requires the trusted server' using errcode='42501';
  end if;
  if p_session_hash is null or p_session_hash !~ '^[a-f0-9]{64}$'
    or p_recovery_token_hash is null or p_recovery_token_hash !~ '^[a-f0-9]{64}$'
    or p_customer_name is null or char_length(btrim(p_customer_name)) not between 2 and 160
    or p_items is null or jsonb_typeof(p_items)<>'array'
    or jsonb_array_length(p_items)<1 or jsonb_array_length(p_items)>20
    or coalesce(p_email_opt_in,false)=false and coalesce(p_sms_opt_in,false)=false then
    return jsonb_build_object('ok',false,'error','invalid_recovery_request');
  end if;
  if p_email_opt_in and (p_email is null or p_email_hash is null or p_email_hash !~ '^[a-f0-9]{64}$'
    or p_email !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$') then
    return jsonb_build_object('ok',false,'error','invalid_email_consent');
  end if;
  if p_sms_opt_in and (p_phone is null or p_phone_hash is null or p_phone_hash !~ '^[a-f0-9]{64}$'
    or char_length(p_phone) not between 7 and 40) then
    return jsonb_build_object('ok',false,'error','invalid_sms_consent');
  end if;

  select w.id,w.default_currency,s.id
  into v_workspace_id,v_currency,v_store_id
  from public.commerce_workspaces w
  join public.commerce_stores s on s.workspace_id=w.id
  where w.slug=lower(p_workspace_slug) and s.slug=lower(p_store_slug) and s.status='active';
  if v_workspace_id is null then return jsonb_build_object('ok',false,'error','store_unavailable'); end if;

  select * into v_settings from public.commerce_growth_program_settings
  where workspace_id=v_workspace_id;
  if not found then
    insert into public.commerce_growth_program_settings(workspace_id)
    values(v_workspace_id)
    on conflict(workspace_id) do nothing;
    select * into v_settings from public.commerce_growth_program_settings where workspace_id=v_workspace_id;
  end if;

  if (p_email_hash is not null and p_email_hash !~ '^[a-f0-9]{64}$')
    or (p_phone_hash is not null and p_phone_hash !~ '^[a-f0-9]{64}$') then
    return jsonb_build_object('ok',false,'error','invalid_identity_hash');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_workspace_id::text||coalesce(p_email_hash,'')||coalesce(p_phone_hash,''),0));

  select count(distinct i.customer_id) into v_match_count
  from public.commerce_growth_customer_identities i
  where i.workspace_id=v_workspace_id
    and ((p_email_hash is not null and i.identity_type='email' and i.identity_hash=p_email_hash)
      or (p_phone_hash is not null and i.identity_type='phone' and i.identity_hash=p_phone_hash));
  if v_match_count>1 then return jsonb_build_object('ok',false,'error','contact_identity_conflict'); end if;
  if v_match_count=1 then
    select distinct i.customer_id into v_customer_id
    from public.commerce_growth_customer_identities i
    where i.workspace_id=v_workspace_id
      and ((p_email_hash is not null and i.identity_type='email' and i.identity_hash=p_email_hash)
        or (p_phone_hash is not null and i.identity_type='phone' and i.identity_hash=p_phone_hash))
    limit 1;
  else
    select count(distinct c.id) into v_match_count
    from public.commerce_customers c
    where c.workspace_id=v_workspace_id
      and ((p_email is not null and lower(c.email)=lower(p_email))
        or (p_phone is not null and c.phone=p_phone));
    if v_match_count>1 then return jsonb_build_object('ok',false,'error','contact_identity_conflict'); end if;
    if v_match_count=1 then
      select c.id into v_customer_id
      from public.commerce_customers c
      where c.workspace_id=v_workspace_id
        and ((p_email is not null and lower(c.email)=lower(p_email))
          or (p_phone is not null and c.phone=p_phone))
      limit 1;
    else
      insert into public.commerce_customers(workspace_id,full_name,email,phone)
      values(v_workspace_id,btrim(p_customer_name),lower(p_email),p_phone)
      returning id into v_customer_id;
    end if;
  end if;

  update public.commerce_customers
  set full_name=coalesce(nullif(btrim(full_name),''),btrim(p_customer_name)),
      email=coalesce(email,lower(p_email)),
      phone=coalesce(phone,p_phone),
      updated_at=now()
  where id=v_customer_id and workspace_id=v_workspace_id;

  if p_email_hash is not null then
    insert into public.commerce_growth_customer_identities(workspace_id,customer_id,identity_type,identity_hash)
    values(v_workspace_id,v_customer_id,'email',p_email_hash)
    on conflict(workspace_id,identity_type,identity_hash) do nothing;
  end if;
  if p_phone_hash is not null then
    insert into public.commerce_growth_customer_identities(workspace_id,customer_id,identity_type,identity_hash)
    values(v_workspace_id,v_customer_id,'phone',p_phone_hash)
    on conflict(workspace_id,identity_type,identity_hash) do nothing;
  end if;

  select count(*)::integer,
         coalesce(sum(v.price_minor*(entry.value->>'quantity')::integer),0)::bigint,
         coalesce(jsonb_agg(jsonb_build_object(
           'variant_id',v.id,'product_id',p.id,'title',p.title,'quantity',(entry.value->>'quantity')::integer,
           'unit_price_minor',v.price_minor,'currency',v.currency
         ) order by v.created_at,v.id),'[]'::jsonb)
  into v_valid_count,v_subtotal,v_items
  from jsonb_array_elements(p_items) entry
  join public.commerce_product_variants v
    on v.id=(entry.value->>'variant_id')::uuid and v.workspace_id=v_workspace_id and v.currency=v_currency
  join public.commerce_products p
    on p.id=v.product_id and p.workspace_id=v_workspace_id and p.status='active'
  join lateral (
    select coalesce(sum(greatest(0,il.quantity_on_hand-il.quantity_reserved)),0)::integer as available
    from public.commerce_inventory_levels il
    where il.workspace_id=v_workspace_id and il.variant_id=v.id
  ) stock on stock.available>=(entry.value->>'quantity')::integer
  where jsonb_typeof(entry.value)='object'
    and (entry.value->>'variant_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and (entry.value->>'quantity') ~ '^[1-9][0-9]{0,2}$'
    and (entry.value->>'quantity')::integer between 1 and 100;

  if v_valid_count<>jsonb_array_length(p_items) then
    return jsonb_build_object('ok',false,'error','cart_items_unavailable');
  end if;
  if (select count(distinct entry.value->>'variant_id') from jsonb_array_elements(p_items) entry)<>jsonb_array_length(p_items) then
    return jsonb_build_object('ok',false,'error','duplicate_cart_variant');
  end if;

  v_due_at:=case when v_settings.abandoned_cart_recovery_enabled
    then now()+make_interval(mins=>v_settings.abandoned_cart_delay_minutes)
    else null end;

  insert into public.commerce_growth_cart_sessions(
    workspace_id,store_id,customer_id,session_hash,recovery_token_hash,items,subtotal_minor,currency,
    status,email_opt_in,sms_opt_in,recovery_due_at,expires_at,last_activity_at
  ) values (
    v_workspace_id,v_store_id,v_customer_id,p_session_hash,p_recovery_token_hash,v_items,v_subtotal,v_currency,
    'open',p_email_opt_in,p_sms_opt_in,v_due_at,
    now()+make_interval(hours=>v_settings.abandoned_cart_expiry_hours),now()
  )
  on conflict(workspace_id,store_id,session_hash) do update set
    customer_id=excluded.customer_id,recovery_token_hash=excluded.recovery_token_hash,
    items=excluded.items,subtotal_minor=excluded.subtotal_minor,currency=excluded.currency,
    status=case when commerce_growth_cart_sessions.status in ('converted','cancelled') then commerce_growth_cart_sessions.status else 'open' end,
    email_opt_in=excluded.email_opt_in,sms_opt_in=excluded.sms_opt_in,recovery_due_at=excluded.recovery_due_at,
    expires_at=excluded.expires_at,last_activity_at=now(),updated_at=now()
  where commerce_growth_cart_sessions.status not in ('converted','cancelled')
  returning id into v_cart_id;

  if v_cart_id is null then return jsonb_build_object('ok',false,'error','cart_already_converted'); end if;

  if v_settings.abandoned_cart_recovery_enabled then
    if p_email_opt_in then
      insert into public.commerce_growth_recovery_jobs(
        workspace_id,cart_session_id,channel,status,dedupe_key,next_attempt_at
      ) values(v_workspace_id,v_cart_id,'email','pending',v_cart_id::text||':email',v_due_at)
      on conflict(cart_session_id,channel) do update set
        status='pending',attempts=0,next_attempt_at=excluded.next_attempt_at,
        lease_owner=null,lease_expires_at=null,last_error_code=null,suppressed_reason=null,updated_at=now()
      where public.commerce_growth_recovery_jobs.status in ('pending','retry','cancelled','suppressed');
    end if;
    if p_sms_opt_in then
      insert into public.commerce_growth_recovery_jobs(
        workspace_id,cart_session_id,channel,status,dedupe_key,next_attempt_at
      ) values(v_workspace_id,v_cart_id,'sms','pending',v_cart_id::text||':sms',v_due_at)
      on conflict(cart_session_id,channel) do update set
        status='pending',attempts=0,next_attempt_at=excluded.next_attempt_at,
        lease_owner=null,lease_expires_at=null,last_error_code=null,suppressed_reason=null,updated_at=now()
      where public.commerce_growth_recovery_jobs.status in ('pending','retry','cancelled','suppressed');
    end if;
  end if;

  insert into public.commerce_growth_customer_preferences(
    workspace_id,customer_id,email_opt_in,sms_opt_in,consent_source,consented_at,revoked_at,updated_at
  ) values(v_workspace_id,v_customer_id,p_email_opt_in,p_sms_opt_in,'storefront_cart',
    case when p_email_opt_in or p_sms_opt_in then now() else null end,null,now())
  on conflict(workspace_id,customer_id) do update set
    email_opt_in=commerce_growth_customer_preferences.email_opt_in or excluded.email_opt_in,
    sms_opt_in=commerce_growth_customer_preferences.sms_opt_in or excluded.sms_opt_in,
    consent_source='storefront_cart',
    consented_at=case when excluded.email_opt_in or excluded.sms_opt_in then now() else commerce_growth_customer_preferences.consented_at end,
    revoked_at=null,updated_at=now();

  return jsonb_build_object('ok',true,'cart_session_id',v_cart_id,'recovery_enabled',v_settings.abandoned_cart_recovery_enabled,
    'recovery_scheduled_at',v_due_at,'item_count',v_valid_count,'subtotal_minor',v_subtotal,'currency',v_currency);
end;
$fn$;
revoke all on function commerce_private.save_commerce_growth_cart_session(text,text,text,text,text,text,text,text,text,jsonb,boolean,boolean) from public,anon,authenticated;
grant execute on function commerce_private.save_commerce_growth_cart_session(text,text,text,text,text,text,text,text,text,jsonb,boolean,boolean) to service_role;

create or replace function public.save_commerce_growth_cart_session(
  p_workspace_slug text,p_store_slug text,p_session_hash text,p_recovery_token_hash text,
  p_customer_name text,p_email text,p_email_hash text,p_phone text,p_phone_hash text,
  p_items jsonb,p_email_opt_in boolean,p_sms_opt_in boolean
)
returns jsonb language sql security invoker set search_path=''
as $fn$ select commerce_private.save_commerce_growth_cart_session(
  p_workspace_slug,p_store_slug,p_session_hash,p_recovery_token_hash,
  p_customer_name,p_email,p_email_hash,p_phone,p_phone_hash,p_items,p_email_opt_in,p_sms_opt_in
); $fn$;
revoke all on function public.save_commerce_growth_cart_session(text,text,text,text,text,text,text,text,text,jsonb,boolean,boolean) from public,anon,authenticated;
grant execute on function public.save_commerce_growth_cart_session(text,text,text,text,text,text,text,text,text,jsonb,boolean,boolean) to service_role;

create or replace function commerce_private.attach_commerce_growth_cart_to_order(
  p_session_hash text,p_order_id uuid,p_public_token text
)
returns boolean
language plpgsql
security definer
set search_path=''
as $fn$
declare
  v_order public.commerce_orders%rowtype;
  v_cart public.commerce_growth_cart_sessions%rowtype;
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
  if p_session_hash is null or p_session_hash !~ '^[a-f0-9]{64}$' then return false; end if;
  select * into v_order from public.commerce_orders
  where id=p_order_id and public_token=p_public_token for update;
  if not found then return false; end if;
  select * into v_cart from public.commerce_growth_cart_sessions
  where workspace_id=v_order.workspace_id and store_id=v_order.store_id and session_hash=p_session_hash
  for update;
  if not found or v_cart.status in ('converted','cancelled','expired') then return false; end if;
  if v_cart.customer_id<>v_order.customer_id then return false; end if;

  update public.commerce_growth_cart_sessions
  set order_id=v_order.id,status='checkout_started',last_activity_at=now(),updated_at=now()
  where id=v_cart.id and workspace_id=v_cart.workspace_id;
  return true;
end;
$fn$;
revoke all on function commerce_private.attach_commerce_growth_cart_to_order(text,uuid,text) from public,anon,authenticated;
grant execute on function commerce_private.attach_commerce_growth_cart_to_order(text,uuid,text) to service_role;

create or replace function public.attach_commerce_growth_cart_to_order(p_session_hash text,p_order_id uuid,p_public_token text)
returns boolean language sql security invoker set search_path=''
as $fn$ select commerce_private.attach_commerce_growth_cart_to_order(p_session_hash,p_order_id,p_public_token); $fn$;
revoke all on function public.attach_commerce_growth_cart_to_order(text,uuid,text) from public,anon,authenticated;
grant execute on function public.attach_commerce_growth_cart_to_order(text,uuid,text) to service_role;

create or replace function commerce_private.attach_commerce_growth_cart_to_order_by_id(
  p_cart_session_id uuid,p_order_id uuid,p_public_token text
)
returns boolean
language plpgsql
security definer
set search_path=''
as $fn$
declare
  v_order public.commerce_orders%rowtype;
  v_cart public.commerce_growth_cart_sessions%rowtype;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  select * into v_order from public.commerce_orders
  where id=p_order_id and public_token=p_public_token for update;
  if not found then return false; end if;
  select * into v_cart from public.commerce_growth_cart_sessions
  where id=p_cart_session_id and workspace_id=v_order.workspace_id
    and store_id=v_order.store_id and customer_id=v_order.customer_id
  for update;
  if not found or v_cart.status in ('converted','cancelled','expired') then return false; end if;
  if v_cart.order_id is not null and v_cart.order_id<>v_order.id then return false; end if;
  update public.commerce_growth_cart_sessions
  set order_id=v_order.id,status='checkout_started',last_activity_at=now(),updated_at=now()
  where id=v_cart.id and workspace_id=v_cart.workspace_id;
  return true;
end;
$fn$;
revoke all on function commerce_private.attach_commerce_growth_cart_to_order_by_id(uuid,uuid,text) from public,anon,authenticated;
grant execute on function commerce_private.attach_commerce_growth_cart_to_order_by_id(uuid,uuid,text) to service_role;

create or replace function public.attach_commerce_growth_cart_to_order_by_id(p_cart_session_id uuid,p_order_id uuid,p_public_token text)
returns boolean language sql security invoker set search_path=''
as $fn$ select commerce_private.attach_commerce_growth_cart_to_order_by_id(p_cart_session_id,p_order_id,p_public_token); $fn$;
revoke all on function public.attach_commerce_growth_cart_to_order_by_id(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.attach_commerce_growth_cart_to_order_by_id(uuid,uuid,text) to service_role;

create or replace function commerce_private.resolve_commerce_growth_cart_recovery(p_recovery_token_hash text)
returns jsonb
language plpgsql
security definer
set search_path=''
as $fn$
declare
  v_cart public.commerce_growth_cart_sessions%rowtype;
  v_store public.commerce_stores%rowtype;
  v_workspace public.commerce_workspaces%rowtype;
  v_order public.commerce_orders%rowtype;
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
  if p_recovery_token_hash is null or p_recovery_token_hash !~ '^[a-f0-9]{64}$' then
    return jsonb_build_object('ok',false,'error','recovery_link_invalid');
  end if;
  select * into v_cart from public.commerce_growth_cart_sessions
  where recovery_token_hash=p_recovery_token_hash and expires_at>now()
    and status in ('open','checkout_started','recovered')
  for update;
  if not found then return jsonb_build_object('ok',false,'error','recovery_link_expired'); end if;

  if v_cart.order_id is not null then
    select * into v_order from public.commerce_orders
    where id=v_cart.order_id and workspace_id=v_cart.workspace_id;
    if found and v_order.payment_status='paid' then
      update public.commerce_growth_cart_sessions set status='converted',converted_at=coalesce(converted_at,now()),updated_at=now()
      where id=v_cart.id;
      update public.commerce_growth_recovery_jobs set status='cancelled',updated_at=now()
      where cart_session_id=v_cart.id and status in ('pending','retry','processing');
      return jsonb_build_object('ok',false,'error','order_already_paid');
    end if;
    if found and v_order.status='cancelled' then
      return jsonb_build_object('ok',false,'error','order_cancelled');
    end if;
    if found then
      return jsonb_build_object('ok',true,'kind','payment','public_token',v_order.public_token);
    end if;
  end if;

  select * into v_store from public.commerce_stores
  where id=v_cart.store_id and workspace_id=v_cart.workspace_id and status='active';
  select * into v_workspace from public.commerce_workspaces where id=v_cart.workspace_id;
  if not found or v_store.id is null then return jsonb_build_object('ok',false,'error','store_unavailable'); end if;

  update public.commerce_growth_cart_sessions
  set status='recovered',recovered_at=coalesce(recovered_at,now()),last_activity_at=now(),updated_at=now()
  where id=v_cart.id;
  update public.commerce_growth_recovery_jobs set status='cancelled',updated_at=now()
  where cart_session_id=v_cart.id and status in ('pending','retry');

  return jsonb_build_object('ok',true,'kind','cart','cart_session_id',v_cart.id,
    'workspace_slug',v_workspace.slug,'store_slug',v_store.slug,'items',v_cart.items);
end;
$fn$;
revoke all on function commerce_private.resolve_commerce_growth_cart_recovery(text) from public,anon,authenticated;
grant execute on function commerce_private.resolve_commerce_growth_cart_recovery(text) to service_role;

create or replace function public.resolve_commerce_growth_cart_recovery(p_recovery_token_hash text)
returns jsonb language sql security invoker set search_path=''
as $fn$ select commerce_private.resolve_commerce_growth_cart_recovery(p_recovery_token_hash); $fn$;
revoke all on function public.resolve_commerce_growth_cart_recovery(text) from public,anon,authenticated;
grant execute on function public.resolve_commerce_growth_cart_recovery(text) to service_role;

create or replace function commerce_private.mark_commerce_growth_cart_converted()
returns trigger
language plpgsql
security definer
set search_path=''
as $fn$
begin
  if (new.payment_status='paid' and old.payment_status is distinct from new.payment_status)
    or (new.status='cancelled' and old.status is distinct from new.status)
    or (new.payment_status='refunded' and old.payment_status is distinct from new.payment_status) then
    update public.commerce_growth_cart_sessions
    set status=case when new.payment_status='paid' then 'converted' else 'cancelled' end,
        converted_at=case when new.payment_status='paid' then coalesce(converted_at,now()) else converted_at end,
        updated_at=now()
    where order_id=new.id and workspace_id=new.workspace_id;
    update public.commerce_growth_recovery_jobs j
    set status='cancelled',lease_owner=null,lease_expires_at=null,updated_at=now()
    from public.commerce_growth_cart_sessions c
    where c.id=j.cart_session_id and c.order_id=new.id and c.workspace_id=new.workspace_id
      and j.status in ('pending','retry','processing');
  end if;
  return new;
end;
$fn$;
revoke all on function commerce_private.mark_commerce_growth_cart_converted() from public,anon,authenticated,service_role;
drop trigger if exists commerce_orders_growth_cart_converted on public.commerce_orders;
create trigger commerce_orders_growth_cart_converted
after update of payment_status,status on public.commerce_orders
for each row execute function commerce_private.mark_commerce_growth_cart_converted();

create or replace function commerce_private.claim_commerce_growth_recovery_jobs(
  p_worker_id text,p_channel text,p_batch_size integer default 10
)
returns table(
  id uuid,workspace_id uuid,cart_session_id uuid,customer_id uuid,store_id uuid,
  channel text,attempts integer,order_id uuid
)
language plpgsql
security definer
set search_path=''
as $fn$
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'Growth recovery worker requires service role' using errcode='42501'; end if;
  if p_worker_id is null or p_worker_id !~ '^[a-zA-Z0-9_-]{8,80}$'
    or p_channel not in ('email','sms') or p_batch_size is null or p_batch_size<1 or p_batch_size>100 then
    raise exception 'Invalid growth recovery worker claim' using errcode='22023';
  end if;

  update public.commerce_growth_recovery_jobs j
  set status='dead_letter',lease_owner=null,lease_expires_at=null,last_error_code='lease_expired_max_attempts',updated_at=now()
  where j.status='processing' and j.lease_expires_at<now() and j.attempts>=j.max_attempts;

  return query
  with candidates as (
    select j.id,j.workspace_id,j.cart_session_id
    from public.commerce_growth_recovery_jobs j
    join public.commerce_growth_cart_sessions c on c.id=j.cart_session_id and c.workspace_id=j.workspace_id
    join public.commerce_growth_program_settings s on s.workspace_id=j.workspace_id and s.abandoned_cart_recovery_enabled
    join public.commerce_growth_customer_preferences cp on cp.workspace_id=c.workspace_id and cp.customer_id=c.customer_id
    join public.commerce_customers cu on cu.id=c.customer_id and cu.workspace_id=c.workspace_id
    where j.channel=p_channel
      and ((j.status in ('pending','retry') and j.next_attempt_at<=now())
        or (j.status='processing' and j.lease_expires_at<now() and j.attempts<j.max_attempts))
      and c.status in ('open','checkout_started','recovered')
      and c.expires_at>now()
      and ((p_channel='email' and c.email_opt_in and cp.email_opt_in and cu.email is not null)
        or (p_channel='sms' and c.sms_opt_in and cp.sms_opt_in and cu.phone is not null))
      and not exists(
        select 1 from public.commerce_orders o
        where o.workspace_id=c.workspace_id and o.store_id=c.store_id and o.customer_id=c.customer_id
          and o.payment_status='paid' and o.created_at>=c.created_at
      )
      and not exists(
        select 1 from public.commerce_orders o
        where o.id=c.order_id and o.workspace_id=c.workspace_id
          and (o.payment_status in ('paid','refunded') or o.status='cancelled')
      )
    order by j.next_attempt_at,j.created_at
    for update of j skip locked
    limit p_batch_size
  )
  update public.commerce_growth_recovery_jobs j
  set status='processing',attempts=j.attempts+1,lease_owner=p_worker_id,
      lease_expires_at=now()+interval '90 seconds',updated_at=now()
  from candidates cnd
  join public.commerce_growth_cart_sessions c
    on c.id=cnd.cart_session_id and c.workspace_id=cnd.workspace_id
  where j.id=cnd.id
  returning j.id,j.workspace_id,j.cart_session_id,c.customer_id,c.store_id,j.channel,j.attempts,c.order_id;
end;
$fn$;
revoke all on function commerce_private.claim_commerce_growth_recovery_jobs(text,text,integer) from public,anon,authenticated;
grant execute on function commerce_private.claim_commerce_growth_recovery_jobs(text,text,integer) to service_role;

create or replace function public.claim_commerce_growth_recovery_jobs(p_worker_id text,p_channel text,p_batch_size integer default 10)
returns table(id uuid,workspace_id uuid,cart_session_id uuid,customer_id uuid,store_id uuid,channel text,attempts integer,order_id uuid)
language sql security invoker set search_path=''
as $fn$ select * from commerce_private.claim_commerce_growth_recovery_jobs(p_worker_id,p_channel,p_batch_size); $fn$;
revoke all on function public.claim_commerce_growth_recovery_jobs(text,text,integer) from public,anon,authenticated;
grant execute on function public.claim_commerce_growth_recovery_jobs(text,text,integer) to service_role;

create or replace function commerce_private.complete_commerce_growth_recovery_job(
  p_id uuid,p_worker_id text,p_provider text,p_provider_message_id text
)
returns boolean
language plpgsql security definer set search_path=''
as $fn$
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
  if p_provider not in ('termii','resend') or p_provider_message_id is null
    or char_length(p_provider_message_id) not between 1 and 160 then return false; end if;
  update public.commerce_growth_recovery_jobs
  set status='sent',provider=p_provider,provider_message_id=p_provider_message_id,sent_at=now(),
      lease_owner=null,lease_expires_at=null,last_error_code=null,updated_at=now()
  where id=p_id and status='processing' and lease_owner=p_worker_id;
  return found;
end;
$fn$;
revoke all on function commerce_private.complete_commerce_growth_recovery_job(uuid,text,text,text) from public,anon,authenticated;
grant execute on function commerce_private.complete_commerce_growth_recovery_job(uuid,text,text,text) to service_role;

create or replace function public.complete_commerce_growth_recovery_job(p_id uuid,p_worker_id text,p_provider text,p_provider_message_id text)
returns boolean language sql security invoker set search_path=''
as $fn$ select commerce_private.complete_commerce_growth_recovery_job(p_id,p_worker_id,p_provider,p_provider_message_id); $fn$;
revoke all on function public.complete_commerce_growth_recovery_job(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.complete_commerce_growth_recovery_job(uuid,text,text,text) to service_role;

create or replace function commerce_private.fail_commerce_growth_recovery_job(p_id uuid,p_worker_id text,p_error_code text)
returns text language plpgsql security definer set search_path=''
as $fn$
declare v_status text;
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
  update public.commerce_growth_recovery_jobs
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
revoke all on function commerce_private.fail_commerce_growth_recovery_job(uuid,text,text) from public,anon,authenticated;
grant execute on function commerce_private.fail_commerce_growth_recovery_job(uuid,text,text) to service_role;

create or replace function public.fail_commerce_growth_recovery_job(p_id uuid,p_worker_id text,p_error_code text)
returns text language sql security invoker set search_path=''
as $fn$ select commerce_private.fail_commerce_growth_recovery_job(p_id,p_worker_id,p_error_code); $fn$;
revoke all on function public.fail_commerce_growth_recovery_job(uuid,text,text) from public,anon,authenticated;
grant execute on function public.fail_commerce_growth_recovery_job(uuid,text,text) to service_role;

create or replace function commerce_private.suppress_commerce_growth_recovery_job(p_id uuid,p_worker_id text,p_reason text)
returns boolean language plpgsql security definer set search_path=''
as $fn$
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
  if p_reason not in ('customer_opted_out','invalid_contact','provider_unconfigured') then return false; end if;
  update public.commerce_growth_recovery_jobs set status='suppressed',suppressed_reason=p_reason,
    lease_owner=null,lease_expires_at=null,last_error_code=null,updated_at=now()
  where id=p_id and status='processing' and lease_owner=p_worker_id;
  return found;
end;
$fn$;
revoke all on function commerce_private.suppress_commerce_growth_recovery_job(uuid,text,text) from public,anon,authenticated;
grant execute on function commerce_private.suppress_commerce_growth_recovery_job(uuid,text,text) to service_role;

create or replace function public.suppress_commerce_growth_recovery_job(p_id uuid,p_worker_id text,p_reason text)
returns boolean language sql security invoker set search_path=''
as $fn$ select commerce_private.suppress_commerce_growth_recovery_job(p_id,p_worker_id,p_reason); $fn$;
revoke all on function public.suppress_commerce_growth_recovery_job(uuid,text,text) from public,anon,authenticated;
grant execute on function public.suppress_commerce_growth_recovery_job(uuid,text,text) to service_role;


create or replace function commerce_private.revoke_commerce_growth_cart_consent(
  p_recovery_token_hash text,p_channel text
)
returns boolean
language plpgsql
security definer
set search_path=''
as $fn$
declare
  v_cart public.commerce_growth_cart_sessions%rowtype;
  v_changed integer;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_recovery_token_hash is null or p_recovery_token_hash !~ '^[a-f0-9]{64}$'
    or p_channel not in ('email','sms') then
    raise exception 'Invalid recovery consent request' using errcode='22023';
  end if;
  select * into v_cart from public.commerce_growth_cart_sessions
  where recovery_token_hash=p_recovery_token_hash
  for update;
  if not found then return false; end if;

  if p_channel='email' then
    update public.commerce_growth_customer_preferences
      set email_opt_in=false,revoked_at=now(),updated_at=now()
      where workspace_id=v_cart.workspace_id and customer_id=v_cart.customer_id;
    update public.commerce_growth_cart_sessions set email_opt_in=false,updated_at=now()
      where id=v_cart.id and workspace_id=v_cart.workspace_id;
  else
    update public.commerce_growth_customer_preferences
      set sms_opt_in=false,revoked_at=now(),updated_at=now()
      where workspace_id=v_cart.workspace_id and customer_id=v_cart.customer_id;
    update public.commerce_growth_cart_sessions set sms_opt_in=false,updated_at=now()
      where id=v_cart.id and workspace_id=v_cart.workspace_id;
  end if;

  update public.commerce_growth_recovery_jobs
  set status='suppressed',suppressed_reason='customer_opted_out',lease_owner=null,lease_expires_at=null,
      last_error_code=null,updated_at=now()
  where cart_session_id=v_cart.id and channel=p_channel
    and status in ('pending','retry','processing');
  get diagnostics v_changed=row_count;
  insert into public.commerce_audit_logs(workspace_id,action,entity_type,entity_id,metadata)
  values(v_cart.workspace_id,'growth.recovery_consent_revoked','customer',v_cart.customer_id,
    jsonb_build_object('channel',p_channel,'suppressed_jobs',v_changed));
  return true;
end;
$fn$;
revoke all on function commerce_private.revoke_commerce_growth_cart_consent(text,text) from public,anon,authenticated;
grant execute on function commerce_private.revoke_commerce_growth_cart_consent(text,text) to service_role;

create or replace function public.revoke_commerce_growth_cart_consent(p_recovery_token_hash text,p_channel text)
returns boolean language sql security invoker set search_path=''
as $fn$ select commerce_private.revoke_commerce_growth_cart_consent(p_recovery_token_hash,p_channel); $fn$;
revoke all on function public.revoke_commerce_growth_cart_consent(text,text) from public,anon,authenticated;
grant execute on function public.revoke_commerce_growth_cart_consent(text,text) to service_role;


create or replace function commerce_private.cancel_commerce_growth_cart_session(
  p_cart_session_id uuid,p_session_hash text
)
returns boolean
language plpgsql
security definer
set search_path=''
as $fn$
declare v_workspace_id uuid;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_session_hash is null or p_session_hash !~ '^[a-f0-9]{64}$' then return false; end if;
  update public.commerce_growth_cart_sessions
  set status='cancelled',recovery_due_at=null,updated_at=now()
  where id=p_cart_session_id and session_hash=p_session_hash
    and order_id is null and status in ('open','recovered','checkout_started')
  returning workspace_id into v_workspace_id;
  if v_workspace_id is null then return false; end if;
  update public.commerce_growth_recovery_jobs
  set status='cancelled',lease_owner=null,lease_expires_at=null,updated_at=now()
  where cart_session_id=p_cart_session_id and workspace_id=v_workspace_id
    and status in ('pending','retry','processing');
  return true;
end;
$fn$;
revoke all on function commerce_private.cancel_commerce_growth_cart_session(uuid,text) from public,anon,authenticated;
grant execute on function commerce_private.cancel_commerce_growth_cart_session(uuid,text) to service_role;

create or replace function public.cancel_commerce_growth_cart_session(p_cart_session_id uuid,p_session_hash text)
returns boolean language sql security invoker set search_path=''
as $fn$ select commerce_private.cancel_commerce_growth_cart_session(p_cart_session_id,p_session_hash); $fn$;
revoke all on function public.cancel_commerce_growth_cart_session(uuid,text) from public,anon,authenticated;
grant execute on function public.cancel_commerce_growth_cart_session(uuid,text) to service_role;


create or replace function commerce_private.cancel_commerce_growth_cart_session_by_token(
  p_cart_session_id uuid,p_recovery_token_hash text
)
returns boolean
language plpgsql
security definer
set search_path=''
as $fn$
declare v_workspace_id uuid;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_recovery_token_hash is null or p_recovery_token_hash !~ '^[a-f0-9]{64}$' then return false; end if;
  update public.commerce_growth_cart_sessions
  set status='cancelled',recovery_due_at=null,updated_at=now()
  where id=p_cart_session_id and recovery_token_hash=p_recovery_token_hash
    and order_id is null and status in ('open','recovered','checkout_started')
  returning workspace_id into v_workspace_id;
  if v_workspace_id is null then return false; end if;
  update public.commerce_growth_recovery_jobs
  set status='cancelled',lease_owner=null,lease_expires_at=null,updated_at=now()
  where cart_session_id=p_cart_session_id and workspace_id=v_workspace_id
    and status in ('pending','retry','processing');
  return true;
end;
$fn$;
revoke all on function commerce_private.cancel_commerce_growth_cart_session_by_token(uuid,text) from public,anon,authenticated;
grant execute on function commerce_private.cancel_commerce_growth_cart_session_by_token(uuid,text) to service_role;

create or replace function public.cancel_commerce_growth_cart_session_by_token(p_cart_session_id uuid,p_recovery_token_hash text)
returns boolean language sql security invoker set search_path=''
as $fn$ select commerce_private.cancel_commerce_growth_cart_session_by_token(p_cart_session_id,p_recovery_token_hash); $fn$;
revoke all on function public.cancel_commerce_growth_cart_session_by_token(uuid,text) from public,anon,authenticated;
grant execute on function public.cancel_commerce_growth_cart_session_by_token(uuid,text) to service_role;

commit;
