-- Phase 3: referrals, affiliate tracking and reconciled reward/commission ledgers.
begin;

create table public.commerce_affiliates (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  display_name text not null check(char_length(btrim(display_name)) between 2 and 120),
  handle text check(handle is null or handle ~ '^[a-zA-Z0-9_.-]{2,80}$'),
  channel text not null default 'creator' check(channel in ('creator','influencer','publisher','agency','other')),
  contact_email_hash text check(contact_email_hash is null or contact_email_hash ~ '^[a-f0-9]{64}$'),
  commission_bps integer not null check(commission_bps between 1 and 5000),
  attribution_window_days smallint not null default 30 check(attribution_window_days between 1 and 90),
  return_window_days smallint not null default 14 check(return_window_days between 1 and 90),
  status text not null default 'pending' check(status in ('pending','active','paused','terminated')),
  created_by uuid references auth.users(id) on delete set null,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(id,workspace_id),
  unique(workspace_id,handle)
);
create index commerce_affiliates_workspace_status_idx on public.commerce_affiliates(workspace_id,status,created_at desc);

alter table public.commerce_store_share_links
  add column if not exists affiliate_id uuid,
  add column if not exists affiliate_commission_bps integer,
  add column if not exists affiliate_attribution_window_days smallint;
alter table public.commerce_store_share_links
  add constraint commerce_share_links_affiliate_workspace_fk
  foreign key(affiliate_id,workspace_id) references public.commerce_affiliates(id,workspace_id) on delete set null (affiliate_id);
alter table public.commerce_store_share_links
  add constraint commerce_share_links_affiliate_snapshot_check
  check((affiliate_id is null and affiliate_commission_bps is null and affiliate_attribution_window_days is null)
    or (affiliate_id is not null and affiliate_commission_bps between 1 and 5000
      and affiliate_attribution_window_days between 1 and 90));

alter table public.commerce_order_attributions
  add column if not exists affiliate_id uuid,
  add column if not exists affiliate_commission_bps integer,
  add column if not exists affiliate_attribution_expires_at timestamptz;
alter table public.commerce_order_attributions
  add constraint commerce_order_attributions_affiliate_workspace_fk
  foreign key(affiliate_id,workspace_id) references public.commerce_affiliates(id,workspace_id) on delete set null (affiliate_id);

alter table public.commerce_order_attributions
  add constraint commerce_order_attributions_id_workspace_key unique(id,workspace_id);

create table public.commerce_affiliate_commissions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  affiliate_id uuid not null,
  order_id uuid not null,
  share_link_id uuid,
  attribution_id uuid not null,
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  base_minor bigint not null check(base_minor>=0),
  commission_bps integer not null check(commission_bps between 1 and 5000),
  commission_minor bigint not null check(commission_minor>=0),
  reversed_minor bigint not null default 0 check(reversed_minor>=0 and reversed_minor<=commission_minor),
  status text not null default 'pending' check(status in ('pending','payable','paid','held','reversed')),
  eligible_at timestamptz,
  paid_at timestamptz,
  paid_reference text check(paid_reference is null or char_length(paid_reference) between 3 and 180),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key(affiliate_id,workspace_id) references public.commerce_affiliates(id,workspace_id) on delete restrict,
  foreign key(order_id,workspace_id) references public.commerce_orders(id,workspace_id) on delete cascade,
  foreign key(share_link_id,workspace_id) references public.commerce_store_share_links(id,workspace_id) on delete set null (share_link_id),
  foreign key(attribution_id,workspace_id) references public.commerce_order_attributions(id,workspace_id) on delete restrict,
  unique(order_id),
  unique(id,workspace_id)
);
create index commerce_affiliate_commissions_status_idx
  on public.commerce_affiliate_commissions(workspace_id,status,eligible_at);
create index commerce_affiliate_commissions_affiliate_idx
  on public.commerce_affiliate_commissions(workspace_id,affiliate_id,created_at desc);

create table public.commerce_affiliate_commission_ledger (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  affiliate_id uuid not null,
  commission_id uuid not null,
  order_id uuid not null,
  entry_type text not null check(entry_type in ('accrual','payout','reversal','adjustment')),
  amount_minor bigint not null check(amount_minor<>0),
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  idempotency_key text not null,
  external_reference text check(external_reference is null or char_length(external_reference)<=180),
  created_at timestamptz not null default now(),
  foreign key(affiliate_id,workspace_id) references public.commerce_affiliates(id,workspace_id) on delete restrict,
  foreign key(commission_id,workspace_id) references public.commerce_affiliate_commissions(id,workspace_id) on delete restrict,
  foreign key(order_id,workspace_id) references public.commerce_orders(id,workspace_id) on delete cascade,
  unique(workspace_id,idempotency_key)
);
create index commerce_affiliate_ledger_balance_idx on public.commerce_affiliate_commission_ledger(workspace_id,affiliate_id,created_at);

create table public.commerce_referral_codes (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  store_id uuid,
  code text not null check(code=upper(btrim(code)) and code ~ '^[A-Z0-9]{6,16}$'),
  owner_type text not null check(owner_type in ('merchant','customer')),
  owner_customer_id uuid,
  owner_email_hash text check(owner_email_hash is null or owner_email_hash ~ '^[a-f0-9]{64}$'),
  owner_phone_hash text check(owner_phone_hash is null or owner_phone_hash ~ '^[a-f0-9]{64}$'),
  status text not null default 'active' check(status in ('active','suspended','revoked')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key(store_id,workspace_id) references public.commerce_stores(id,workspace_id) on delete cascade,
  foreign key(owner_customer_id,workspace_id) references public.commerce_customers(id,workspace_id) on delete cascade,
  unique(workspace_id,code),
  unique(id,workspace_id),
  check((owner_type='merchant' and owner_customer_id is null)
     or (owner_type='customer' and owner_customer_id is not null))
);
create index commerce_referral_codes_owner_idx
  on public.commerce_referral_codes(workspace_id,owner_customer_id)
  where owner_customer_id is not null;

create table public.commerce_referral_attributions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  referral_code_id uuid not null,
  order_id uuid not null,
  referrer_customer_id uuid,
  referred_customer_id uuid,
  referred_email_hash text check(referred_email_hash is null or referred_email_hash ~ '^[a-f0-9]{64}$'),
  referred_phone_hash text check(referred_phone_hash is null or referred_phone_hash ~ '^[a-f0-9]{64}$'),
  status text not null default 'pending' check(status in ('pending','qualified','held','reversed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key(referral_code_id,workspace_id) references public.commerce_referral_codes(id,workspace_id) on delete restrict,
  foreign key(order_id,workspace_id) references public.commerce_orders(id,workspace_id) on delete cascade,
  foreign key(referrer_customer_id,workspace_id) references public.commerce_customers(id,workspace_id) on delete set null (referrer_customer_id),
  foreign key(referred_customer_id,workspace_id) references public.commerce_customers(id,workspace_id) on delete set null (referred_customer_id),
  unique(order_id),
  unique(id,workspace_id)
);
create unique index commerce_referrals_referred_customer_uidx
  on public.commerce_referral_attributions(workspace_id,referred_customer_id)
  where referred_customer_id is not null;
create unique index commerce_referrals_referred_email_uidx
  on public.commerce_referral_attributions(workspace_id,referred_email_hash)
  where referred_email_hash is not null;
create unique index commerce_referrals_referred_phone_uidx
  on public.commerce_referral_attributions(workspace_id,referred_phone_hash)
  where referred_phone_hash is not null;

create table public.commerce_referral_rewards (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  referral_attribution_id uuid not null,
  order_id uuid not null,
  recipient_kind text not null check(recipient_kind in ('referrer','referred')),
  recipient_type text not null check(recipient_type in ('merchant','customer')),
  recipient_customer_id uuid,
  amount_minor bigint not null check(amount_minor>0),
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  status text not null default 'pending' check(status in ('pending','payable','issued','held','reversed')),
  eligible_at timestamptz,
  issued_at timestamptz,
  issued_reference text check(issued_reference is null or char_length(issued_reference) between 3 and 180),
  reversed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key(referral_attribution_id,workspace_id) references public.commerce_referral_attributions(id,workspace_id) on delete cascade,
  foreign key(order_id,workspace_id) references public.commerce_orders(id,workspace_id) on delete cascade,
  foreign key(recipient_customer_id,workspace_id) references public.commerce_customers(id,workspace_id) on delete cascade,
  unique(referral_attribution_id,recipient_kind),
  unique(id,workspace_id),
  check((recipient_type='merchant' and recipient_customer_id is null)
     or (recipient_type='customer' and recipient_customer_id is not null))
);
create index commerce_referral_rewards_status_idx on public.commerce_referral_rewards(workspace_id,status,eligible_at);

create table public.commerce_referral_reward_ledger (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  reward_id uuid not null,
  order_id uuid not null,
  entry_type text not null check(entry_type in ('accrual','issue','reversal','adjustment')),
  amount_minor bigint not null check(amount_minor<>0),
  currency char(3) not null check(currency ~ '^[A-Z]{3}$'),
  idempotency_key text not null,
  external_reference text check(external_reference is null or char_length(external_reference)<=180),
  created_at timestamptz not null default now(),
  foreign key(reward_id,workspace_id) references public.commerce_referral_rewards(id,workspace_id) on delete restrict,
  foreign key(order_id,workspace_id) references public.commerce_orders(id,workspace_id) on delete cascade,
  unique(workspace_id,idempotency_key)
);
create index commerce_referral_reward_ledger_order_idx on public.commerce_referral_reward_ledger(workspace_id,order_id,created_at);

alter table public.commerce_affiliates enable row level security;
alter table public.commerce_affiliate_commissions enable row level security;
alter table public.commerce_affiliate_commission_ledger enable row level security;
alter table public.commerce_referral_codes enable row level security;
alter table public.commerce_referral_attributions enable row level security;
alter table public.commerce_referral_rewards enable row level security;
alter table public.commerce_referral_reward_ledger enable row level security;
revoke all on public.commerce_affiliates,public.commerce_affiliate_commissions,public.commerce_affiliate_commission_ledger,
  public.commerce_referral_codes,public.commerce_referral_attributions,public.commerce_referral_rewards,
  public.commerce_referral_reward_ledger from public,anon,authenticated;
grant all on public.commerce_affiliates,public.commerce_affiliate_commissions,public.commerce_affiliate_commission_ledger,
  public.commerce_referral_codes,public.commerce_referral_attributions,public.commerce_referral_rewards,
  public.commerce_referral_reward_ledger to service_role;

create or replace function commerce_private.reject_growth_ledger_mutation()
returns trigger
language plpgsql
set search_path=''
as $fn$
begin
  raise exception 'Growth ledgers are append-only' using errcode='55000';
end;
$fn$;
revoke all on function commerce_private.reject_growth_ledger_mutation() from public,anon,authenticated,service_role;
create trigger commerce_affiliate_ledger_immutable
before update or delete on public.commerce_affiliate_commission_ledger
for each row execute function commerce_private.reject_growth_ledger_mutation();
create trigger commerce_referral_reward_ledger_immutable
before update or delete on public.commerce_referral_reward_ledger
for each row execute function commerce_private.reject_growth_ledger_mutation();

create or replace function commerce_private.attach_commerce_referral_attribution(
  p_public_token text,p_code text,p_referred_email_hash text,p_referred_phone_hash text
)
returns boolean
language plpgsql
security definer
set search_path=''
as $fn$
declare
  v_order public.commerce_orders%rowtype;
  v_code public.commerce_referral_codes%rowtype;
  v_settings public.commerce_growth_program_settings%rowtype;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Referral attribution requires trusted server' using errcode='42501';
  end if;
  if p_code is null or p_code !~ '^[A-Za-z0-9]{6,16}$' then return false; end if;
  if (p_referred_email_hash is not null and p_referred_email_hash !~ '^[a-f0-9]{64}$')
    or (p_referred_phone_hash is not null and p_referred_phone_hash !~ '^[a-f0-9]{64}$') then
    return false;
  end if;
  select * into v_order from public.commerce_orders
  where public_token=p_public_token;
  if not found or v_order.customer_id is null or v_order.store_id is null then return false; end if;
  select * into v_settings from public.commerce_growth_program_settings where workspace_id=v_order.workspace_id;
  if not found or not v_settings.referral_program_enabled then return false; end if;
  select * into v_code from public.commerce_referral_codes
  where workspace_id=v_order.workspace_id and code=upper(btrim(p_code)) and status='active'
    and (store_id is null or store_id=v_order.store_id);
  if not found then return false; end if;
  if v_code.owner_customer_id=v_order.customer_id then return false; end if;
  if v_code.owner_email_hash is not null and v_code.owner_email_hash=p_referred_email_hash then return false; end if;
  if v_code.owner_phone_hash is not null and v_code.owner_phone_hash=p_referred_phone_hash then return false; end if;

  -- Block direct reciprocal loops and any duplicate referred customer/contact.
  if v_code.owner_customer_id is not null and exists(
    select 1 from public.commerce_referral_attributions r
    where r.workspace_id=v_order.workspace_id and r.referrer_customer_id=v_order.customer_id
      and r.referred_customer_id=v_code.owner_customer_id
  ) then return false; end if;

  insert into public.commerce_referral_attributions(
    workspace_id,referral_code_id,order_id,referrer_customer_id,referred_customer_id,
    referred_email_hash,referred_phone_hash
  ) values(
    v_order.workspace_id,v_code.id,v_order.id,v_code.owner_customer_id,v_order.customer_id,
    p_referred_email_hash,p_referred_phone_hash
  )
  on conflict(order_id) do nothing;
  return found;
exception when unique_violation then
  return false;
end;
$fn$;
revoke all on function commerce_private.attach_commerce_referral_attribution(text,text,text,text) from public,anon,authenticated;
grant execute on function commerce_private.attach_commerce_referral_attribution(text,text,text,text) to service_role;

create or replace function public.attach_commerce_referral_attribution(p_public_token text,p_code text,p_referred_email_hash text,p_referred_phone_hash text)
returns boolean language sql security invoker set search_path=''
as $fn$ select commerce_private.attach_commerce_referral_attribution(p_public_token,p_code,p_referred_email_hash,p_referred_phone_hash); $fn$;
revoke all on function public.attach_commerce_referral_attribution(text,text,text,text) from public,anon,authenticated;
grant execute on function public.attach_commerce_referral_attribution(text,text,text,text) to service_role;

create or replace function commerce_private.create_commerce_referral_code_for_customer(
  p_public_token text,p_code text,p_email_hash text,p_phone_hash text
)
returns jsonb
language plpgsql
security definer
set search_path=''
as $fn$
declare
  v_order public.commerce_orders%rowtype;
  v_settings public.commerce_growth_program_settings%rowtype;
  v_existing public.commerce_referral_codes%rowtype;
  v_customer_id uuid;
  v_store_id uuid;
  v_code_id uuid;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Customer referral code issuance requires trusted server' using errcode='42501';
  end if;
  if p_code is null or p_code !~ '^[A-Z0-9]{6,16}$'
    or (p_email_hash is not null and p_email_hash !~ '^[a-f0-9]{64}$')
    or (p_phone_hash is not null and p_phone_hash !~ '^[a-f0-9]{64}$') then
    return jsonb_build_object('ok',false,'error','invalid_referral_code');
  end if;
  select * into v_order from public.commerce_orders where public_token=p_public_token;
  if not found or v_order.customer_id is null then return jsonb_build_object('ok',false,'error','order_unavailable'); end if;
  if v_order.payment_status<>'paid' or not exists(
    select 1 from public.commerce_shipments sh
    where sh.order_id=v_order.id and sh.workspace_id=v_order.workspace_id and sh.status='delivered'
  ) then return jsonb_build_object('ok',false,'error','order_not_eligible'); end if;
  select * into v_settings from public.commerce_growth_program_settings where workspace_id=v_order.workspace_id;
  if not found or not v_settings.referral_program_enabled then return jsonb_build_object('ok',false,'error','referral_program_disabled'); end if;
  select * into v_existing from public.commerce_referral_codes
  where workspace_id=v_order.workspace_id and owner_type='customer' and owner_customer_id=v_order.customer_id
    and status='active' and (store_id is null or store_id=v_order.store_id)
  order by created_at limit 1;
  if found then return jsonb_build_object('ok',true,'code',v_existing.code); end if;

  insert into public.commerce_referral_codes(
    workspace_id,store_id,code,owner_type,owner_customer_id,owner_email_hash,owner_phone_hash
  ) values(
    v_order.workspace_id,v_order.store_id,p_code,'customer',v_order.customer_id,p_email_hash,p_phone_hash
  ) returning id into v_code_id;
  return jsonb_build_object('ok',true,'code',p_code,'referral_code_id',v_code_id);
exception when unique_violation then
  select code into p_code from public.commerce_referral_codes
  where workspace_id=v_order.workspace_id and owner_type='customer' and owner_customer_id=v_order.customer_id and status='active'
  order by created_at limit 1;
  return jsonb_build_object('ok',true,'code',p_code);
end;
$fn$;
revoke all on function commerce_private.create_commerce_referral_code_for_customer(text,text,text,text) from public,anon,authenticated;
grant execute on function commerce_private.create_commerce_referral_code_for_customer(text,text,text,text) to service_role;

create or replace function public.create_commerce_referral_code_for_customer(p_public_token text,p_code text,p_email_hash text,p_phone_hash text)
returns jsonb language sql security invoker set search_path=''
as $fn$ select commerce_private.create_commerce_referral_code_for_customer(p_public_token,p_code,p_email_hash,p_phone_hash); $fn$;
revoke all on function public.create_commerce_referral_code_for_customer(text,text,text,text) from public,anon,authenticated;
grant execute on function public.create_commerce_referral_code_for_customer(text,text,text,text) to service_role;

create or replace function commerce_private.record_commerce_paid_growth_ledger_entries()
returns trigger
language plpgsql
security definer
set search_path=''
as $fn$
declare
  v_attribution public.commerce_order_attributions%rowtype;
  v_settings public.commerce_growth_program_settings%rowtype;
  v_base bigint;
  v_commission bigint;
  v_commission_id uuid;
  v_referral public.commerce_referral_attributions%rowtype;
  v_reward_id uuid;
begin
  if new.payment_status<>'paid' or old.payment_status is not distinct from new.payment_status then return new; end if;

  select * into v_attribution from public.commerce_order_attributions
  where order_id=new.id and workspace_id=new.workspace_id;
  if found and v_attribution.affiliate_id is not null and v_attribution.affiliate_commission_bps between 1 and 5000
    and (v_attribution.affiliate_attribution_expires_at is null or new.created_at<=v_attribution.affiliate_attribution_expires_at) then
    v_base:=greatest(0,new.subtotal_minor-coalesce(new.discount_minor,0));
    v_commission:=floor(v_base::numeric*v_attribution.affiliate_commission_bps/10000)::bigint;
    if v_commission>0 then
      insert into public.commerce_affiliate_commissions(
        workspace_id,affiliate_id,order_id,share_link_id,attribution_id,currency,base_minor,
        commission_bps,commission_minor,status
      ) values(
        new.workspace_id,v_attribution.affiliate_id,new.id,v_attribution.share_link_id,v_attribution.id,
        new.currency,v_base,v_attribution.affiliate_commission_bps,v_commission,'pending'
      ) on conflict(order_id) do nothing
      returning id into v_commission_id;
      if v_commission_id is not null then
        insert into public.commerce_affiliate_commission_ledger(
          workspace_id,affiliate_id,commission_id,order_id,entry_type,amount_minor,currency,idempotency_key
        ) values(
          new.workspace_id,v_attribution.affiliate_id,v_commission_id,new.id,'accrual',v_commission,
          new.currency,'affiliate-accrual:'||v_commission_id::text
        ) on conflict(workspace_id,idempotency_key) do nothing;
      end if;
    end if;
  end if;

  select * into v_referral from public.commerce_referral_attributions
  where order_id=new.id and workspace_id=new.workspace_id and status='pending';
  if found then
    select * into v_settings from public.commerce_growth_program_settings where workspace_id=new.workspace_id;
    if found and v_settings.referral_program_enabled then
      if v_settings.referral_inviter_reward_minor>0 then
        insert into public.commerce_referral_rewards(
          workspace_id,referral_attribution_id,order_id,recipient_kind,recipient_type,
          recipient_customer_id,amount_minor,currency,status
        ) values(
          new.workspace_id,v_referral.id,new.id,'referrer',
          case when v_referral.referrer_customer_id is null then 'merchant' else 'customer' end,
          v_referral.referrer_customer_id,v_settings.referral_inviter_reward_minor,new.currency,'pending'
        ) on conflict(referral_attribution_id,recipient_kind) do nothing
        returning id into v_reward_id;
        if v_reward_id is not null then
          insert into public.commerce_referral_reward_ledger(
            workspace_id,reward_id,order_id,entry_type,amount_minor,currency,idempotency_key
          ) values(new.workspace_id,v_reward_id,new.id,'accrual',v_settings.referral_inviter_reward_minor,
            new.currency,'referral-accrual:'||v_reward_id::text) on conflict(workspace_id,idempotency_key) do nothing;
        end if;
      end if;
      if v_settings.referral_referred_reward_minor>0 then
        insert into public.commerce_referral_rewards(
          workspace_id,referral_attribution_id,order_id,recipient_kind,recipient_type,
          recipient_customer_id,amount_minor,currency,status
        ) values(
          new.workspace_id,v_referral.id,new.id,'referred','customer',
          v_referral.referred_customer_id,v_settings.referral_referred_reward_minor,new.currency,'pending'
        ) on conflict(referral_attribution_id,recipient_kind) do nothing
        returning id into v_reward_id;
        if v_reward_id is not null then
          insert into public.commerce_referral_reward_ledger(
            workspace_id,reward_id,order_id,entry_type,amount_minor,currency,idempotency_key
          ) values(new.workspace_id,v_reward_id,new.id,'accrual',v_settings.referral_referred_reward_minor,
            new.currency,'referral-accrual:'||v_reward_id::text) on conflict(workspace_id,idempotency_key) do nothing;
        end if;
      end if;
    end if;
  end if;
  return new;
end;
$fn$;
revoke all on function commerce_private.record_commerce_paid_growth_ledger_entries() from public,anon,authenticated,service_role;
drop trigger if exists commerce_orders_paid_growth_ledger on public.commerce_orders;
create trigger commerce_orders_paid_growth_ledger
after update of payment_status on public.commerce_orders
for each row execute function commerce_private.record_commerce_paid_growth_ledger_entries();

create or replace function commerce_private.reconcile_commerce_growth_ledgers(p_workspace_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path=''
as $fn$
declare
  v_commission record;
  v_reward record;
  v_delivered_at timestamptz;
  v_refund_total bigint;
  v_return_total bigint;
  v_target_reversal bigint;
  v_open_case boolean;
  v_commission_changed integer:=0;
  v_rewards_changed integer:=0;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Growth ledger reconciliation requires service role' using errcode='42501';
  end if;

  for v_commission in
    select c.*,o.payment_status,o.status as order_status
    from public.commerce_affiliate_commissions c
    join public.commerce_orders o on o.id=c.order_id and o.workspace_id=c.workspace_id
    where (p_workspace_id is null or c.workspace_id=p_workspace_id)
      and c.status not in ('reversed')
  loop
    select max(coalesce(e.happened_at,e.received_at)) into v_delivered_at
    from public.commerce_shipments sh
    join public.commerce_shipment_events e on e.shipment_id=sh.id and e.workspace_id=sh.workspace_id
    where sh.order_id=v_commission.order_id and sh.workspace_id=v_commission.workspace_id
      and e.normalized_status='delivered';
    if v_delivered_at is null and exists(
      select 1 from public.commerce_shipments sh
      where sh.order_id=v_commission.order_id and sh.workspace_id=v_commission.workspace_id and sh.status='delivered'
    ) then
      select max(sh.updated_at) into v_delivered_at from public.commerce_shipments sh
      where sh.order_id=v_commission.order_id and sh.workspace_id=v_commission.workspace_id and sh.status='delivered';
    end if;

    select coalesce(sum(r.amount_minor),0)::bigint into v_refund_total
    from public.commerce_refund_requests r
    where r.order_id=v_commission.order_id and r.workspace_id=v_commission.workspace_id and r.status='succeeded';

    select coalesce(sum(oi.unit_price_minor*rr.quantity),0)::bigint into v_return_total
    from public.commerce_return_requests rr
    join public.commerce_order_items oi on oi.id=rr.order_item_id and oi.workspace_id=rr.workspace_id
    where rr.order_id=v_commission.order_id and rr.workspace_id=v_commission.workspace_id and rr.status='received';

    select exists(
      select 1 from public.commerce_refund_requests r
      where r.order_id=v_commission.order_id and r.workspace_id=v_commission.workspace_id
        and r.status in ('requested','processing','needs_attention','needs_reconciliation')
    ) or exists(
      select 1 from public.commerce_return_requests rr
      where rr.order_id=v_commission.order_id and rr.workspace_id=v_commission.workspace_id
        and rr.status in ('requested','approved')
    ) into v_open_case;

    v_target_reversal:=case
      when v_commission.base_minor<=0 then v_commission.commission_minor
      when v_commission.payment_status='refunded' then v_commission.commission_minor
      else floor(v_commission.commission_minor::numeric*
        least(v_commission.base_minor,greatest(v_refund_total,v_return_total))/v_commission.base_minor)::bigint
    end;
    v_target_reversal:=least(v_commission.commission_minor,greatest(0,v_target_reversal));

    if v_target_reversal>v_commission.reversed_minor then
      insert into public.commerce_affiliate_commission_ledger(
        workspace_id,affiliate_id,commission_id,order_id,entry_type,amount_minor,currency,idempotency_key
      ) values(
        v_commission.workspace_id,v_commission.affiliate_id,v_commission.id,v_commission.order_id,
        'reversal',-(v_target_reversal-v_commission.reversed_minor),v_commission.currency,
        'affiliate-reversal:'||v_commission.id::text||':'||v_target_reversal::text
      ) on conflict(workspace_id,idempotency_key) do nothing;
      update public.commerce_affiliate_commissions
      set reversed_minor=v_target_reversal,updated_at=now()
      where id=v_commission.id and workspace_id=v_commission.workspace_id;
    end if;

    update public.commerce_affiliate_commissions
    set eligible_at=coalesce(eligible_at,v_delivered_at+make_interval(days=>(
          select a.return_window_days from public.commerce_affiliates a
          where a.id=v_commission.affiliate_id and a.workspace_id=v_commission.workspace_id
        ))),
        status=case
          when v_target_reversal>=v_commission.commission_minor then 'reversed'
          when v_open_case or v_target_reversal>0 then 'held'
          when v_commission.status='paid' then 'paid'
          when v_delivered_at is not null and now()>=coalesce(eligible_at,v_delivered_at+make_interval(days=>(
            select a.return_window_days from public.commerce_affiliates a
            where a.id=v_commission.affiliate_id and a.workspace_id=v_commission.workspace_id
          ))) then 'payable'
          else 'pending'
        end,
        updated_at=now()
    where id=v_commission.id and workspace_id=v_commission.workspace_id;
    v_commission_changed:=v_commission_changed+1;
  end loop;

  for v_reward in
    select rw.*,o.payment_status
    from public.commerce_referral_rewards rw
    join public.commerce_orders o on o.id=rw.order_id and o.workspace_id=rw.workspace_id
    where (p_workspace_id is null or rw.workspace_id=p_workspace_id)
      and rw.status not in ('reversed')
  loop
    select max(coalesce(e.happened_at,e.received_at)) into v_delivered_at
    from public.commerce_shipments sh
    join public.commerce_shipment_events e on e.shipment_id=sh.id and e.workspace_id=sh.workspace_id
    where sh.order_id=v_reward.order_id and sh.workspace_id=v_reward.workspace_id
      and e.normalized_status='delivered';
    if v_delivered_at is null and exists(
      select 1 from public.commerce_shipments sh
      where sh.order_id=v_reward.order_id and sh.workspace_id=v_reward.workspace_id and sh.status='delivered'
    ) then
      select max(sh.updated_at) into v_delivered_at from public.commerce_shipments sh
      where sh.order_id=v_reward.order_id and sh.workspace_id=v_reward.workspace_id and sh.status='delivered';
    end if;

    select exists(
      select 1 from public.commerce_refund_requests r
      where r.order_id=v_reward.order_id and r.workspace_id=v_reward.workspace_id
        and r.status in ('requested','processing','needs_attention','needs_reconciliation')
    ) or exists(
      select 1 from public.commerce_return_requests rr
      where rr.order_id=v_reward.order_id and rr.workspace_id=v_reward.workspace_id
        and rr.status in ('requested','approved')
    ) into v_open_case;

    if v_reward.payment_status='refunded' or exists(
      select 1 from public.commerce_refund_requests r
      where r.order_id=v_reward.order_id and r.workspace_id=v_reward.workspace_id and r.status='succeeded'
        and r.amount_minor>0
    ) or exists(
      select 1 from public.commerce_return_requests rr
      where rr.order_id=v_reward.order_id and rr.workspace_id=v_reward.workspace_id and rr.status='received'
    ) then
      if v_reward.status<>'reversed' then
        insert into public.commerce_referral_reward_ledger(
          workspace_id,reward_id,order_id,entry_type,amount_minor,currency,idempotency_key
        ) values(v_reward.workspace_id,v_reward.id,v_reward.order_id,'reversal',-v_reward.amount_minor,
          v_reward.currency,'referral-reversal:'||v_reward.id::text)
        on conflict(workspace_id,idempotency_key) do nothing;
        update public.commerce_referral_rewards
        set status='reversed',reversed_at=coalesce(reversed_at,now()),updated_at=now()
        where id=v_reward.id and workspace_id=v_reward.workspace_id;
      end if;
    else
      update public.commerce_referral_rewards
      set eligible_at=coalesce(eligible_at,v_delivered_at+make_interval(days=>(
            select s.referral_return_window_days from public.commerce_growth_program_settings s
            where s.workspace_id=v_reward.workspace_id
          ))),
          status=case
            when v_open_case then 'held'
            when v_reward.status='issued' then 'issued'
            when v_delivered_at is not null and now()>=coalesce(eligible_at,v_delivered_at+make_interval(days=>(
              select s.referral_return_window_days from public.commerce_growth_program_settings s
              where s.workspace_id=v_reward.workspace_id
            ))) then 'payable'
            else 'pending'
          end,updated_at=now()
      where id=v_reward.id and workspace_id=v_reward.workspace_id;
    end if;
    v_rewards_changed:=v_rewards_changed+1;
  end loop;

  return jsonb_build_object('affiliate_commissions_reconciled',v_commission_changed,
    'referral_rewards_reconciled',v_rewards_changed,'reconciled_at',now());
end;
$fn$;
revoke all on function commerce_private.reconcile_commerce_growth_ledgers(uuid) from public,anon,authenticated;
grant execute on function commerce_private.reconcile_commerce_growth_ledgers(uuid) to service_role;

create or replace function public.reconcile_commerce_growth_ledgers(p_workspace_id uuid default null)
returns jsonb language sql security invoker set search_path=''
as $fn$ select commerce_private.reconcile_commerce_growth_ledgers(p_workspace_id); $fn$;
revoke all on function public.reconcile_commerce_growth_ledgers(uuid) from public,anon,authenticated;
grant execute on function public.reconcile_commerce_growth_ledgers(uuid) to service_role;


create or replace function commerce_private.attach_commerce_order_attribution(
  p_public_token text,p_share_token text,p_order_id uuid,p_visitor_hash text default null
)
returns boolean
language plpgsql
security definer
set search_path=''
as $fn$
declare
  v_order public.commerce_orders%rowtype;
  v_link public.commerce_store_share_links%rowtype;
  v_has_link boolean:=false;
  v_affiliate_id uuid;
  v_affiliate_bps integer;
  v_affiliate_expires timestamptz;
  v_click_at timestamptz;
  v_program_enabled boolean:=false;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  select * into v_order from public.commerce_orders where id=p_order_id and public_token=p_public_token;
  if not found or v_order.store_id is null then return false; end if;
  if p_visitor_hash is not null and p_visitor_hash !~ '^[a-f0-9]{64}$' then return false; end if;

  if p_share_token is not null and p_share_token ~ '^[a-f0-9]{48}$' then
    select * into v_link from public.commerce_store_share_links
    where token=p_share_token and workspace_id=v_order.workspace_id and store_id=v_order.store_id and is_active;
    v_has_link:=found;
  end if;
  if v_has_link and v_link.affiliate_id is not null and p_visitor_hash is not null then
    select affiliate_program_enabled into v_program_enabled
    from public.commerce_growth_program_settings
    where workspace_id=v_order.workspace_id;
    select min(e.occurred_at) into v_click_at
    from public.commerce_marketing_events e
    where e.workspace_id=v_order.workspace_id and e.store_id=v_order.store_id
      and e.share_link_id=v_link.id and e.visitor_hash=p_visitor_hash
      and e.event_type='share_link_clicked' and e.occurred_at<=v_order.created_at;
    if v_program_enabled is true and v_click_at is not null
      and v_click_at+make_interval(days=>v_link.affiliate_attribution_window_days)>=v_order.created_at then
      select a.id into v_affiliate_id from public.commerce_affiliates a
      where a.id=v_link.affiliate_id and a.workspace_id=v_order.workspace_id and a.status='active';
      if found then
        v_affiliate_bps:=v_link.affiliate_commission_bps;
        v_affiliate_expires:=v_click_at+make_interval(days=>v_link.affiliate_attribution_window_days);
      end if;
    end if;
  end if;

  insert into public.commerce_order_attributions(
    workspace_id,order_id,store_id,share_link_id,attribution_type,source,medium,campaign,content,
    affiliate_id,affiliate_commission_bps,affiliate_attribution_expires_at
  ) values (
    v_order.workspace_id,v_order.id,v_order.store_id,
    case when v_has_link then v_link.id else null end,
    case when v_has_link then 'tagged' else 'direct' end,
    case when v_has_link then v_link.source else null end,
    case when v_has_link then v_link.medium else null end,
    case when v_has_link then v_link.campaign else null end,
    case when v_has_link then v_link.content else null end,
    v_affiliate_id,v_affiliate_bps,v_affiliate_expires
  )
  on conflict(order_id) do nothing;
  return true;
end;
$fn$;
revoke all on function commerce_private.attach_commerce_order_attribution(text,text,uuid,text) from public,anon,authenticated;
grant execute on function commerce_private.attach_commerce_order_attribution(text,text,uuid,text) to service_role;

create or replace function public.attach_commerce_order_attribution(
  p_public_token text,p_share_token text,p_order_id uuid,p_visitor_hash text default null
)
returns boolean language sql security invoker set search_path=''
as $fn$ select commerce_private.attach_commerce_order_attribution(p_public_token,p_share_token,p_order_id,p_visitor_hash); $fn$;
revoke all on function public.attach_commerce_order_attribution(text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.attach_commerce_order_attribution(text,text,uuid,text) to service_role;


create or replace function commerce_private.issue_commerce_affiliate_commission(
  p_commission_id uuid,p_workspace_id uuid,p_external_reference text,p_actor_user_id uuid
)
returns boolean
language plpgsql
security definer
set search_path=''
as $fn$
declare v_commission public.commerce_affiliate_commissions%rowtype;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Commission settlement requires trusted server' using errcode='42501';
  end if;
  if p_external_reference is null or char_length(btrim(p_external_reference)) not between 3 and 180
    or p_actor_user_id is null then
    raise exception 'A payout reference and actor are required' using errcode='22023';
  end if;
  select * into v_commission from public.commerce_affiliate_commissions
  where id=p_commission_id and workspace_id=p_workspace_id
  for update;
  if not found or v_commission.status<>'payable' or v_commission.reversed_minor>0 then return false; end if;
  update public.commerce_affiliate_commissions
  set status='paid',paid_at=now(),paid_reference=btrim(p_external_reference),updated_at=now()
  where id=v_commission.id and workspace_id=p_workspace_id and status='payable';
  if not found then return false; end if;
  insert into public.commerce_affiliate_commission_ledger(
    workspace_id,affiliate_id,commission_id,order_id,entry_type,amount_minor,currency,
    idempotency_key,external_reference
  ) values(
    v_commission.workspace_id,v_commission.affiliate_id,v_commission.id,v_commission.order_id,
    'payout',-v_commission.commission_minor,v_commission.currency,
    'affiliate-payout:'||v_commission.id::text,btrim(p_external_reference)
  ) on conflict(workspace_id,idempotency_key) do nothing;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(p_workspace_id,p_actor_user_id,'affiliate.commission_issued','affiliate_commission',v_commission.id,
    jsonb_build_object('external_reference',btrim(p_external_reference),'amount_minor',v_commission.commission_minor,
      'currency',v_commission.currency,'affiliate_id',v_commission.affiliate_id));
  return true;
end;
$fn$;
revoke all on function commerce_private.issue_commerce_affiliate_commission(uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function commerce_private.issue_commerce_affiliate_commission(uuid,uuid,text,uuid) to service_role;

create or replace function public.issue_commerce_affiliate_commission(p_commission_id uuid,p_workspace_id uuid,p_external_reference text,p_actor_user_id uuid)
returns boolean language sql security invoker set search_path=''
as $fn$ select commerce_private.issue_commerce_affiliate_commission(p_commission_id,p_workspace_id,p_external_reference,p_actor_user_id); $fn$;
revoke all on function public.issue_commerce_affiliate_commission(uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.issue_commerce_affiliate_commission(uuid,uuid,text,uuid) to service_role;

create or replace function commerce_private.issue_commerce_referral_reward(
  p_reward_id uuid,p_workspace_id uuid,p_external_reference text,p_actor_user_id uuid
)
returns boolean
language plpgsql
security definer
set search_path=''
as $fn$
declare v_reward public.commerce_referral_rewards%rowtype;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Referral reward settlement requires trusted server' using errcode='42501';
  end if;
  if p_external_reference is null or char_length(btrim(p_external_reference)) not between 3 and 180
    or p_actor_user_id is null then
    raise exception 'A settlement reference and actor are required' using errcode='22023';
  end if;
  select * into v_reward from public.commerce_referral_rewards
  where id=p_reward_id and workspace_id=p_workspace_id
  for update;
  if not found or v_reward.status<>'payable' then return false; end if;
  update public.commerce_referral_rewards
  set status='issued',issued_at=now(),issued_reference=btrim(p_external_reference),updated_at=now()
  where id=v_reward.id and workspace_id=p_workspace_id and status='payable';
  if not found then return false; end if;
  insert into public.commerce_referral_reward_ledger(
    workspace_id,reward_id,order_id,entry_type,amount_minor,currency,idempotency_key,external_reference
  ) values(
    p_workspace_id,v_reward.id,v_reward.order_id,'issue',-v_reward.amount_minor,v_reward.currency,
    'referral-issue:'||v_reward.id::text,btrim(p_external_reference)
  ) on conflict(workspace_id,idempotency_key) do nothing;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(p_workspace_id,p_actor_user_id,'referral.reward_issued','referral_reward',v_reward.id,
    jsonb_build_object('external_reference',btrim(p_external_reference),'amount_minor',v_reward.amount_minor,
      'currency',v_reward.currency,'recipient_type',v_reward.recipient_type));
  return true;
end;
$fn$;
revoke all on function commerce_private.issue_commerce_referral_reward(uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function commerce_private.issue_commerce_referral_reward(uuid,uuid,text,uuid) to service_role;

create or replace function public.issue_commerce_referral_reward(p_reward_id uuid,p_workspace_id uuid,p_external_reference text,p_actor_user_id uuid)
returns boolean language sql security invoker set search_path=''
as $fn$ select commerce_private.issue_commerce_referral_reward(p_reward_id,p_workspace_id,p_external_reference,p_actor_user_id); $fn$;
revoke all on function public.issue_commerce_referral_reward(uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.issue_commerce_referral_reward(uuid,uuid,text,uuid) to service_role;

commit;
