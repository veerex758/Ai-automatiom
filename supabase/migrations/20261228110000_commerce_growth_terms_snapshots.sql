-- Phase 3 hardening: lock affiliate and referral return-window terms to the
-- share link / order attribution / reward that earned the commission.
begin;

alter table public.commerce_store_share_links
  add column if not exists affiliate_return_window_days smallint;

update public.commerce_store_share_links l
set affiliate_return_window_days=a.return_window_days
from public.commerce_affiliates a
where a.id=l.affiliate_id and a.workspace_id=l.workspace_id
  and l.affiliate_return_window_days is null;

alter table public.commerce_store_share_links
  drop constraint if exists commerce_share_links_affiliate_snapshot_check;
alter table public.commerce_store_share_links
  add constraint commerce_share_links_affiliate_snapshot_check
  check(
    (affiliate_id is null and affiliate_commission_bps is null
      and affiliate_attribution_window_days is null and affiliate_return_window_days is null)
    or
    (affiliate_id is not null and affiliate_commission_bps between 1 and 5000
      and affiliate_attribution_window_days between 1 and 90
      and affiliate_return_window_days between 1 and 90)
  );

alter table public.commerce_order_attributions
  add column if not exists affiliate_return_window_days smallint;

update public.commerce_order_attributions oa
set affiliate_return_window_days=coalesce(
  (select l.affiliate_return_window_days
   from public.commerce_store_share_links l
   where l.id=oa.share_link_id
     and l.affiliate_id=a.id
     and l.workspace_id=a.workspace_id),
  a.return_window_days
)
from public.commerce_affiliates a
where oa.affiliate_id=a.id and oa.workspace_id=a.workspace_id
  and oa.affiliate_return_window_days is null;

alter table public.commerce_order_attributions
  drop constraint if exists commerce_order_attributions_affiliate_return_window_check;
alter table public.commerce_order_attributions
  add constraint commerce_order_attributions_affiliate_return_window_check
  check(
    (affiliate_id is null and affiliate_return_window_days is null)
    or
    (affiliate_id is not null and affiliate_return_window_days between 1 and 90)
  );

alter table public.commerce_affiliate_commissions
  add column if not exists return_window_days smallint not null default 14;
update public.commerce_affiliate_commissions c
set return_window_days=coalesce(
  (select oa.affiliate_return_window_days from public.commerce_order_attributions oa
   where oa.id=c.attribution_id and oa.workspace_id=c.workspace_id),
  (select a.return_window_days from public.commerce_affiliates a
   where a.id=c.affiliate_id and a.workspace_id=c.workspace_id),
  c.return_window_days
);
alter table public.commerce_affiliate_commissions
  drop constraint if exists commerce_affiliate_commissions_return_window_check;
alter table public.commerce_affiliate_commissions
  add constraint commerce_affiliate_commissions_return_window_check
  check(return_window_days between 1 and 90);

alter table public.commerce_referral_rewards
  add column if not exists return_window_days smallint not null default 14;
update public.commerce_referral_rewards rw
set return_window_days=coalesce(
  (select s.referral_return_window_days from public.commerce_growth_program_settings s
   where s.workspace_id=rw.workspace_id),
  rw.return_window_days
);
alter table public.commerce_referral_rewards
  drop constraint if exists commerce_referral_rewards_return_window_check;
alter table public.commerce_referral_rewards
  add constraint commerce_referral_rewards_return_window_check
  check(return_window_days between 1 and 90);

-- New orders inherit the approved link terms, not the partner's mutable current terms.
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
  v_affiliate_return_days smallint;
  v_affiliate_expires timestamptz;
  v_click_at timestamptz;
  v_program_enabled boolean:=false;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  select * into v_order from public.commerce_orders
  where id=p_order_id and public_token=p_public_token;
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
        v_affiliate_return_days:=v_link.affiliate_return_window_days;
        v_affiliate_expires:=v_click_at+make_interval(days=>v_link.affiliate_attribution_window_days);
      end if;
    end if;
  end if;

  insert into public.commerce_order_attributions(
    workspace_id,order_id,store_id,share_link_id,attribution_type,source,medium,campaign,content,
    affiliate_id,affiliate_commission_bps,affiliate_attribution_expires_at,affiliate_return_window_days
  ) values (
    v_order.workspace_id,v_order.id,v_order.store_id,
    case when v_has_link then v_link.id else null end,
    case when v_has_link then 'tagged' else 'direct' end,
    case when v_has_link then v_link.source else null end,
    case when v_has_link then v_link.medium else null end,
    case when v_has_link then v_link.campaign else null end,
    case when v_has_link then v_link.content else null end,
    v_affiliate_id,v_affiliate_bps,v_affiliate_expires,
    case when v_affiliate_id is not null then v_affiliate_return_days else null end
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

-- Accruals persist the approved return-window snapshot on each financial record.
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
  if found and v_attribution.affiliate_id is not null
    and v_attribution.affiliate_commission_bps between 1 and 5000
    and v_attribution.affiliate_return_window_days between 1 and 90
    and (v_attribution.affiliate_attribution_expires_at is null
      or new.created_at<=v_attribution.affiliate_attribution_expires_at) then
    v_base:=greatest(0,new.subtotal_minor-coalesce(new.discount_minor,0));
    v_commission:=floor(v_base::numeric*v_attribution.affiliate_commission_bps/10000)::bigint;
    if v_commission>0 then
      insert into public.commerce_affiliate_commissions(
        workspace_id,affiliate_id,order_id,share_link_id,attribution_id,currency,base_minor,
        commission_bps,commission_minor,return_window_days,status
      ) values(
        new.workspace_id,v_attribution.affiliate_id,new.id,v_attribution.share_link_id,v_attribution.id,
        new.currency,v_base,v_attribution.affiliate_commission_bps,v_commission,
        v_attribution.affiliate_return_window_days,'pending'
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
          recipient_customer_id,amount_minor,currency,return_window_days,status
        ) values(
          new.workspace_id,v_referral.id,new.id,'referrer',
          case when v_referral.referrer_customer_id is null then 'merchant' else 'customer' end,
          v_referral.referrer_customer_id,v_settings.referral_inviter_reward_minor,new.currency,
          v_settings.referral_return_window_days,'pending'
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
          recipient_customer_id,amount_minor,currency,return_window_days,status
        ) values(
          new.workspace_id,v_referral.id,new.id,'referred','customer',
          v_referral.referred_customer_id,v_settings.referral_referred_reward_minor,new.currency,
          v_settings.referral_return_window_days,'pending'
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

-- Reconciliation always uses the snapshot captured when the commission/reward accrued.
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
    set eligible_at=coalesce(eligible_at,v_delivered_at+make_interval(days=>v_commission.return_window_days)),
        status=case
          when v_target_reversal>=v_commission.commission_minor then 'reversed'
          when v_open_case or v_target_reversal>0 then 'held'
          when v_commission.status='paid' then 'paid'
          when v_delivered_at is not null and now()>=coalesce(eligible_at,v_delivered_at+make_interval(days=>v_commission.return_window_days)) then 'payable'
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
      set eligible_at=coalesce(eligible_at,v_delivered_at+make_interval(days=>v_reward.return_window_days)),
          status=case
            when v_open_case then 'held'
            when v_reward.status='issued' then 'issued'
            when v_delivered_at is not null and now()>=coalesce(eligible_at,v_delivered_at+make_interval(days=>v_reward.return_window_days)) then 'payable'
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

commit;
