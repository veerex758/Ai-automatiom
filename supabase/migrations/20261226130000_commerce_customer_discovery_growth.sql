-- Customer discovery and merchant-led growth.
-- Additive to the existing Commerce workspace, catalogue, order, payment and fulfilment model.
-- No duplicate products, inventory, customers, orders or payment sources are introduced.

alter table public.commerce_stores
  add column if not exists discovery_enabled boolean not null default false;

alter table public.commerce_products
  add column if not exists public_slug text;

create or replace function commerce_private.make_commerce_product_public_slug(p_title text, p_id uuid)
returns text
language sql
immutable
set search_path = ''
as $fn$
  select
    coalesce(nullif(trim(both '-' from regexp_replace(lower(coalesce(p_title,'')), '[^a-z0-9]+', '-', 'g')), ''), 'product')
    || '-' || substr(replace(p_id::text, '-', ''), 1, 8);
$fn$;
revoke all on function commerce_private.make_commerce_product_public_slug(text,uuid) from public, anon;
grant execute on function commerce_private.make_commerce_product_public_slug(text,uuid) to authenticated, service_role;

update public.commerce_products
set public_slug = commerce_private.make_commerce_product_public_slug(title,id)
where public_slug is null or btrim(public_slug) = '';

alter table public.commerce_products
  alter column public_slug set not null;

create unique index if not exists commerce_products_public_slug_unique
  on public.commerce_products(public_slug);

create or replace function commerce_private.assign_commerce_product_public_slug()
returns trigger
language plpgsql
set search_path = ''
as $fn$
begin
  if new.public_slug is null or btrim(new.public_slug) = '' then
    new.public_slug := commerce_private.make_commerce_product_public_slug(new.title,new.id);
  end if;
  return new;
end;
$fn$;
revoke all on function commerce_private.assign_commerce_product_public_slug() from public, anon, authenticated, service_role;

drop trigger if exists commerce_products_public_slug_guard on public.commerce_products;
create trigger commerce_products_public_slug_guard
before insert on public.commerce_products
for each row execute function commerce_private.assign_commerce_product_public_slug();

create index if not exists commerce_products_public_discovery_idx
  on public.commerce_products(workspace_id,status,category,updated_at desc);

create index if not exists commerce_products_public_search_idx
  on public.commerce_products using gin (
    to_tsvector('simple', coalesce(title,'') || ' ' || coalesce(description,'') || ' ' || coalesce(category,''))
  );

-- ---------------------------------------------------------------------------
-- Public read projection: no customer, supplier, payment, inventory ledger or
-- private workspace fields are returned.
-- ---------------------------------------------------------------------------
create or replace function commerce_private.search_commerce_discovery(
  p_query text default null,
  p_category text default null,
  p_sort text default 'relevance',
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (
  product_id uuid,
  product_slug text,
  product_title text,
  product_description text,
  product_category text,
  product_image_url text,
  price_minor bigint,
  currency text,
  available boolean,
  store_name text,
  store_slug text,
  workspace_name text,
  workspace_slug text,
  updated_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $fn$
  with eligible as (
    select
      p.id as product_id,
      p.public_slug as product_slug,
      p.title as product_title,
      p.description as product_description,
      coalesce(c.name,p.category) as product_category,
      case when p.media_object_path is not null
        then '/api/storefront/media/' || w.slug || '/' || s.slug || '/' || p.id::text
        else null end as product_image_url,
      min(v.price_minor)::bigint as price_minor,
      min(v.currency)::text as currency,
      bool_or(coalesce(stock.available_units,0) > 0) as available,
      s.name as store_name,
      s.slug as store_slug,
      w.name as workspace_name,
      w.slug as workspace_slug,
      p.updated_at,
      case
        when nullif(btrim(coalesce(p_query,'')),'') is null then 0::real
        else ts_rank(
          to_tsvector('simple',coalesce(p.title,'') || ' ' || coalesce(p.description,'') || ' ' || coalesce(p.category,'') || ' ' || s.name),
          plainto_tsquery('simple',left(btrim(p_query),80))
        )
      end as relevance
    from public.commerce_products p
    join public.commerce_workspaces w on w.id=p.workspace_id
    join public.commerce_stores s on s.workspace_id=w.id and s.status='active' and s.discovery_enabled
    join public.commerce_sales_channels ch on ch.workspace_id=w.id and ch.kind='online_store' and ch.status='active'
    join public.commerce_product_variants v on v.product_id=p.id and v.workspace_id=p.workspace_id
    left join public.commerce_product_categories c on c.id=p.category_id and c.workspace_id=p.workspace_id and c.is_active
    left join lateral (
      select sum(greatest(0,il.quantity_on_hand-il.quantity_reserved))::bigint as available_units
      from public.commerce_inventory_levels il
      where il.workspace_id=v.workspace_id and il.variant_id=v.id
    ) stock on true
    where p.status='active'
      and (nullif(btrim(coalesce(p_category,'')),'') is null
        or lower(coalesce(c.name,p.category,''))=lower(btrim(p_category))
        or lower(coalesce(c.slug,trim(both '-' from regexp_replace(lower(coalesce(p.category,'')),'[^a-z0-9]+','-','g'))))=lower(btrim(p_category)))
      and (nullif(btrim(coalesce(p_query,'')),'') is null
        or to_tsvector('simple',coalesce(p.title,'') || ' ' || coalesce(p.description,'') || ' ' || coalesce(p.category,'') || ' ' || s.name)
           @@ plainto_tsquery('simple',left(btrim(p_query),80))
        or p.title ilike '%' || left(btrim(p_query),80) || '%'
        or s.name ilike '%' || left(btrim(p_query),80) || '%')
    group by p.id,p.public_slug,p.title,p.description,c.name,p.category,p.media_object_path,
      s.name,s.slug,w.name,w.slug,p.updated_at
  )
  select
    e.product_id,e.product_slug,e.product_title,e.product_description,e.product_category,
    e.product_image_url,e.price_minor,e.currency,e.available,e.store_name,e.store_slug,
    e.workspace_name,e.workspace_slug,e.updated_at
  from eligible e
  where e.available
  order by
    case when p_sort='price_asc' then e.price_minor end asc nulls last,
    case when p_sort='price_desc' then e.price_minor end desc nulls last,
    case when p_sort='newest' then extract(epoch from e.updated_at) end desc nulls last,
    case when p_sort='relevance' and nullif(btrim(coalesce(p_query,'')),'') is not null then e.relevance end desc nulls last,
    e.updated_at desc,e.product_id
  limit greatest(1,least(coalesce(p_limit,24),48))
  offset greatest(0,least(coalesce(p_offset,0),5000));
$fn$;
revoke all on function commerce_private.search_commerce_discovery(text,text,text,integer,integer) from public, anon, authenticated;
grant execute on function commerce_private.search_commerce_discovery(text,text,text,integer,integer) to anon, authenticated, service_role;

create or replace function public.get_commerce_discovery(
  p_query text default null,
  p_category text default null,
  p_sort text default 'relevance',
  p_limit integer default 24,
  p_offset integer default 0
)
returns table (
  product_id uuid,
  product_slug text,
  product_title text,
  product_description text,
  product_category text,
  product_image_url text,
  price_minor bigint,
  currency text,
  available boolean,
  store_name text,
  store_slug text,
  workspace_name text,
  workspace_slug text,
  updated_at timestamptz
)
language sql
stable
set search_path = ''
as $fn$
  select * from commerce_private.search_commerce_discovery(p_query,p_category,p_sort,p_limit,p_offset);
$fn$;
revoke all on function public.get_commerce_discovery(text,text,text,integer,integer) from public;
grant execute on function public.get_commerce_discovery(text,text,text,integer,integer) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Verified purchase reviews. Only delivered, paid order items qualify.
-- Reviews are private until moderated and approved by the merchant.
-- ---------------------------------------------------------------------------
create table public.commerce_product_reviews (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  store_id uuid not null,
  product_id uuid not null,
  order_id uuid not null,
  order_item_id uuid not null,
  customer_id uuid,
  rating smallint not null check(rating between 1 and 5),
  title text check(title is null or char_length(title)<=100),
  body text not null check(char_length(btrim(body)) between 5 and 2000),
  moderation_status text not null default 'pending' check(moderation_status in ('pending','approved','rejected')),
  created_at timestamptz not null default now(),
  moderated_at timestamptz,
  moderated_by uuid references auth.users(id) on delete set null,
  foreign key(store_id,workspace_id) references public.commerce_stores(id,workspace_id) on delete cascade,
  foreign key(product_id,workspace_id) references public.commerce_products(id,workspace_id) on delete cascade,
  foreign key(order_id,workspace_id) references public.commerce_orders(id,workspace_id) on delete cascade,
  foreign key(order_item_id,workspace_id) references public.commerce_order_items(id,workspace_id) on delete cascade,
  unique(order_item_id)
);
create index commerce_product_reviews_product_public_idx
  on public.commerce_product_reviews(product_id,created_at desc)
  where moderation_status='approved';
create index commerce_product_reviews_workspace_moderation_idx
  on public.commerce_product_reviews(workspace_id,moderation_status,created_at desc);

create or replace function commerce_private.submit_guest_commerce_product_review(
  p_public_token text,p_order_item_id uuid,p_rating integer,p_title text,p_body text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_order public.commerce_orders%rowtype; v_item public.commerce_order_items%rowtype; v_product_id uuid;
  v_review_id uuid;
begin
  if p_public_token is null or p_public_token !~ '^[a-f0-9]{32}$'
    or p_order_item_id is null or p_rating not between 1 and 5
    or p_title is not null and char_length(p_title)>100
    or p_body is null or char_length(btrim(p_body)) not between 5 and 2000 then
    return jsonb_build_object('ok',false,'error','invalid_review');
  end if;
  select * into v_order from public.commerce_orders where public_token=p_public_token and payment_status='paid';
  if not found then return jsonb_build_object('ok',false,'error','order_not_eligible'); end if;
  if not exists(
    select 1 from public.commerce_shipments sh
    where sh.order_id=v_order.id and sh.workspace_id=v_order.workspace_id and sh.status='delivered'
  ) then
    return jsonb_build_object('ok',false,'error','delivery_not_confirmed');
  end if;
  select * into v_item from public.commerce_order_items oi
  where oi.id=p_order_item_id and oi.order_id=v_order.id and oi.workspace_id=v_order.workspace_id;
  if not found then return jsonb_build_object('ok',false,'error','order_item_not_found'); end if;
  select product_id into v_product_id from public.commerce_product_variants
  where id=v_item.variant_id and workspace_id=v_item.workspace_id;
  if v_product_id is null then return jsonb_build_object('ok',false,'error','product_not_found'); end if;
  insert into public.commerce_product_reviews(
    workspace_id,store_id,product_id,order_id,order_item_id,customer_id,rating,title,body
  ) values (
    v_order.workspace_id,v_order.store_id,v_product_id,v_order.id,v_item.id,v_order.customer_id,
    p_rating,nullif(btrim(coalesce(p_title,'')),''),btrim(p_body)
  )
  on conflict(order_item_id) do nothing
  returning id into v_review_id;
  if v_review_id is null then return jsonb_build_object('ok',false,'error','review_already_submitted'); end if;
  return jsonb_build_object('ok',true,'review_id',v_review_id,'status','pending');
exception when others then
  return jsonb_build_object('ok',false,'error','review_submission_failed');
end;
$fn$;
revoke all on function commerce_private.submit_guest_commerce_product_review(text,uuid,integer,text,text) from public,anon,authenticated;
grant execute on function commerce_private.submit_guest_commerce_product_review(text,uuid,integer,text,text) to service_role;

create or replace function public.submit_guest_commerce_product_review(p_public_token text,p_order_item_id uuid,p_rating integer,p_title text,p_body text)
returns jsonb language sql security invoker set search_path='' as $fn$
  select commerce_private.submit_guest_commerce_product_review(p_public_token,p_order_item_id,p_rating,p_title,p_body);
$fn$;
revoke all on function public.submit_guest_commerce_product_review(text,uuid,integer,text,text) from public,anon,authenticated;
grant execute on function public.submit_guest_commerce_product_review(text,uuid,integer,text,text) to service_role;


create or replace function commerce_private.get_guest_commerce_review_candidates(p_public_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $fn$
  select coalesce(jsonb_agg(jsonb_build_object(
    'order_item_id',oi.id,
    'product_title',oi.title_snapshot,
    'review_submitted',exists(select 1 from public.commerce_product_reviews r where r.order_item_id=oi.id)
  ) order by oi.created_at,oi.id),'[]'::jsonb)
  from public.commerce_orders o
  join public.commerce_order_items oi on oi.order_id=o.id and oi.workspace_id=o.workspace_id
  where o.public_token=p_public_token
    and o.payment_status='paid'
    and exists(select 1 from public.commerce_shipments sh
      where sh.order_id=o.id and sh.workspace_id=o.workspace_id and sh.status='delivered');
$fn$fn$;
revoke all on function commerce_private.get_guest_commerce_review_candidates(text) from public,anon,authenticated;
grant execute on function commerce_private.get_guest_commerce_review_candidates(text) to service_role;

create or replace function public.get_guest_commerce_review_candidates(p_public_token text)
returns jsonb language sql security invoker set search_path='' as $fn$
  select commerce_private.get_guest_commerce_review_candidates(p_public_token);
$fn$fn$;
revoke all on function public.get_guest_commerce_review_candidates(text) from public,anon,authenticated;
grant execute on function public.get_guest_commerce_review_candidates(text) to service_role;

create or replace function commerce_private.get_commerce_discovery_categories(p_limit integer default 48)
returns table(category_slug text,category_name text,product_count bigint)
language sql
stable
security definer
set search_path=''
as $fn$
  select
    coalesce(c.slug,trim(both '-' from regexp_replace(lower(p.category),'[^a-z0-9]+','-','g'))) as category_slug,
    coalesce(c.name,p.category) as category_name,
    count(distinct p.id)::bigint as product_count
  from public.commerce_products p
  join public.commerce_workspaces w on w.id=p.workspace_id
  join public.commerce_stores s on s.workspace_id=w.id and s.status='active' and s.discovery_enabled
  join public.commerce_sales_channels ch on ch.workspace_id=w.id and ch.kind='online_store' and ch.status='active'
  join public.commerce_product_variants v on v.product_id=p.id and v.workspace_id=p.workspace_id
  join public.commerce_inventory_levels il on il.variant_id=v.id and il.workspace_id=v.workspace_id
  left join public.commerce_product_categories c on c.id=p.category_id and c.workspace_id=p.workspace_id and c.is_active
  where p.status='active'
    and greatest(0,il.quantity_on_hand-il.quantity_reserved)>0
    and nullif(btrim(coalesce(c.name,p.category,'')),'') is not null
  group by coalesce(c.slug,trim(both '-' from regexp_replace(lower(p.category),'[^a-z0-9]+','-','g'))),coalesce(c.name,p.category)
  order by category_name
  limit greatest(1,least(coalesce(p_limit,48),100));
$fn$fn$;
revoke all on function commerce_private.get_commerce_discovery_categories(integer) from public,anon,authenticated;
grant execute on function commerce_private.get_commerce_discovery_categories(integer) to anon,authenticated,service_role;

create or replace function public.get_commerce_discovery_categories(p_limit integer default 48)
returns table(category_slug text,category_name text,product_count bigint)
language sql
stable
security invoker
set search_path=''
as $fn$ select * from commerce_private.get_commerce_discovery_categories(p_limit); $fn$fn$;
revoke all on function public.get_commerce_discovery_categories(integer) from public;
grant execute on function public.get_commerce_discovery_categories(integer) to anon,authenticated;

create or replace function commerce_private.get_commerce_public_product(p_workspace_slug text,p_store_slug text,p_public_slug text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $fn$
  select jsonb_build_object(
    'product',jsonb_build_object(
      'id',p.id,'slug',p.public_slug,'title',p.title,'description',p.description,
      'category',coalesce(c.name,p.category),'tags',p.tags,
      'image_url',case when p.media_object_path is not null
        then '/api/storefront/media/' || w.slug || '/' || s.slug || '/' || p.id::text else null end,
      'variants',coalesce((
        select jsonb_agg(jsonb_build_object(
          'id',v.id,'title',v.title,'price_minor',v.price_minor,'currency',v.currency,
          'in_stock',coalesce(stock.available_units,0)>0,'available_quantity',coalesce(stock.available_units,0)
        ) order by v.created_at,v.id)
        from public.commerce_product_variants v
        left join lateral (
          select sum(greatest(0,il.quantity_on_hand-il.quantity_reserved))::bigint as available_units
          from public.commerce_inventory_levels il
          where il.workspace_id=v.workspace_id and il.variant_id=v.id
        ) stock on true
        where v.product_id=p.id and v.workspace_id=p.workspace_id
      ),'[]'::jsonb)
    ),
    'store',jsonb_build_object('name',s.name,'slug',s.slug,'discovery_enabled',s.discovery_enabled),
    'workspace',jsonb_build_object('name',w.name,'slug',w.slug,'currency',w.default_currency),
    'reviews',coalesce((
      select jsonb_agg(jsonb_build_object(
        'rating',r.rating,'title',r.title,'body',r.body,'created_at',r.created_at
      ) order by r.created_at desc)
      from public.commerce_product_reviews r
      where r.product_id=p.id and r.workspace_id=p.workspace_id and r.moderation_status='approved'
    ),'[]'::jsonb)
  )
  from public.commerce_products p
  join public.commerce_workspaces w on w.id=p.workspace_id
  join public.commerce_stores s on s.workspace_id=w.id and s.status='active'
    and s.slug=lower(p_store_slug) and w.slug=lower(p_workspace_slug)
  join public.commerce_sales_channels ch on ch.workspace_id=w.id and ch.kind='online_store' and ch.status='active'
  left join public.commerce_product_categories c on c.id=p.category_id and c.workspace_id=p.workspace_id and c.is_active
  where p.public_slug=p_public_slug and p.status='active'
    and exists (
      select 1 from public.commerce_product_variants v
      join public.commerce_inventory_levels il on il.variant_id=v.id and il.workspace_id=v.workspace_id
      where v.product_id=p.id and v.workspace_id=p.workspace_id
        and greatest(0,il.quantity_on_hand-il.quantity_reserved)>0
    )
  limit 1;
$fn$;
revoke all on function commerce_private.get_commerce_public_product(text,text,text) from public, anon, authenticated;
grant execute on function commerce_private.get_commerce_public_product(text,text,text) to anon, authenticated, service_role;

create or replace function public.get_commerce_public_product(p_workspace_slug text,p_store_slug text,p_public_slug text)
returns jsonb
language sql
stable
set search_path = ''
as $fn$
  select commerce_private.get_commerce_public_product(p_workspace_slug,p_store_slug,p_public_slug);
$fn$;
revoke all on function public.get_commerce_public_product(text,text,text) from public;
grant execute on function public.get_commerce_public_product(text,text,text) to anon, authenticated;

create or replace function public.set_commerce_store_discovery_opt_in(p_workspace_id uuid,p_store_id uuid,p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if (select auth.uid()) is null
    or not commerce_private.has_workspace_role(p_workspace_id,array['owner','admin']::text[]) then
    raise exception 'Only workspace owners and admins may change marketplace participation' using errcode='42501';
  end if;
  if not exists(select 1 from public.commerce_stores s where s.id=p_store_id and s.workspace_id=p_workspace_id) then
    raise exception 'Store not found in this workspace' using errcode='23503';
  end if;
  update public.commerce_stores
    set discovery_enabled=p_enabled
    where id=p_store_id and workspace_id=p_workspace_id;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values(p_workspace_id,(select auth.uid()),'marketplace.discovery_opt_in_changed','store',p_store_id,
    jsonb_build_object('enabled',p_enabled));
  return true;
end;
$fn$;
revoke all on function public.set_commerce_store_discovery_opt_in(uuid,uuid,boolean) from public,anon;
grant execute on function public.set_commerce_store_discovery_opt_in(uuid,uuid,boolean) to authenticated;

create or replace function commerce_private.search_commerce_discovery_stores(
  p_query text default null,
  p_limit integer default 24
)
returns table (
  store_id uuid,
  store_name text,
  store_slug text,
  workspace_name text,
  workspace_slug text,
  product_count bigint,
  categories text
)
language sql
stable
security definer
set search_path = ''
as $fn$
  select s.id,s.name,s.slug,w.name,w.slug,count(distinct p.id)::bigint,
    string_agg(distinct nullif(coalesce(c.name,p.category),''),' · ')
  from public.commerce_stores s
  join public.commerce_workspaces w on w.id=s.workspace_id
  join public.commerce_sales_channels ch on ch.workspace_id=w.id and ch.kind='online_store' and ch.status='active'
  join public.commerce_products p on p.workspace_id=w.id and p.status='active'
  join public.commerce_product_variants v on v.product_id=p.id and v.workspace_id=p.workspace_id
  join public.commerce_inventory_levels il on il.variant_id=v.id and il.workspace_id=v.workspace_id
  left join public.commerce_product_categories c on c.id=p.category_id and c.workspace_id=p.workspace_id and c.is_active
  where s.status='active' and s.discovery_enabled
    and greatest(0,il.quantity_on_hand-il.quantity_reserved)>0
    and (nullif(btrim(coalesce(p_query,'')),'') is null
      or s.name ilike '%' || left(btrim(p_query),80) || '%'
      or p.title ilike '%' || left(btrim(p_query),80) || '%'
      or coalesce(c.name,p.category,'') ilike '%' || left(btrim(p_query),80) || '%')
  group by s.id,s.name,s.slug,w.name,w.slug
  order by s.name,s.id
  limit greatest(1,least(coalesce(p_limit,24),48));
$fn$fn$;
revoke all on function commerce_private.search_commerce_discovery_stores(text,integer) from public,anon,authenticated;
grant execute on function commerce_private.search_commerce_discovery_stores(text,integer) to anon,authenticated,service_role;

create or replace function public.get_commerce_discovery_stores(p_query text default null,p_limit integer default 24)
returns table (
  store_id uuid,store_name text,store_slug text,workspace_name text,workspace_slug text,
  product_count bigint,categories text
)
language sql
stable
set search_path=''
as $fn$ select * from commerce_private.search_commerce_discovery_stores(p_query,p_limit); $fn$fn$;
revoke all on function public.get_commerce_discovery_stores(text,integer) from public;
grant execute on function public.get_commerce_discovery_stores(text,integer) to anon,authenticated;

-- ---------------------------------------------------------------------------
-- Share links and attribution. Tokens are random opaque identifiers generated
-- server-side. Analytics store a keyed pseudonymous visitor digest, never PII.
-- ---------------------------------------------------------------------------
create table public.commerce_store_share_links (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  store_id uuid not null,
  product_id uuid,
  token text not null unique check(token ~ '^[a-f0-9]{48}$'),
  target_type text not null check(target_type in ('store','product')),
  campaign_name text not null check(char_length(btrim(campaign_name)) between 2 and 100),
  source text not null check(source ~ '^[a-z0-9_-]{1,40}$'),
  medium text not null check(medium ~ '^[a-z0-9_-]{1,40}$'),
  campaign text not null check(char_length(campaign) between 1 and 100),
  content text check(content is null or char_length(content)<=100),
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  foreign key(store_id,workspace_id) references public.commerce_stores(id,workspace_id) on delete cascade,
  foreign key(product_id,workspace_id) references public.commerce_products(id,workspace_id) on delete cascade,
  check((target_type='store' and product_id is null) or (target_type='product' and product_id is not null)),
  unique(id,workspace_id)
);
create index commerce_share_links_workspace_created_idx
  on public.commerce_store_share_links(workspace_id,created_at desc);

create table public.commerce_marketing_events (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null default gen_random_uuid() unique,
  schema_version smallint not null default 1 check(schema_version>0),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  store_id uuid not null,
  product_id uuid,
  share_link_id uuid,
  event_type text not null check(event_type in (
    'store_view','product_view','add_to_cart','checkout_started','share_link_clicked','coupon_applied'
  )),
  visitor_hash text check(visitor_hash is null or visitor_hash ~ '^[a-f0-9]{64}$'),
  safe_metadata jsonb not null default '{}'::jsonb check(jsonb_typeof(safe_metadata)='object'),
  occurred_at timestamptz not null default now(),
  foreign key(store_id,workspace_id) references public.commerce_stores(id,workspace_id) on delete cascade,
  foreign key(product_id,workspace_id) references public.commerce_products(id,workspace_id) on delete set null (product_id),
  foreign key(share_link_id,workspace_id) references public.commerce_store_share_links(id,workspace_id) on delete set null (share_link_id)
);
create index commerce_marketing_events_workspace_time_idx
  on public.commerce_marketing_events(workspace_id,occurred_at desc);
create index commerce_marketing_events_store_time_idx
  on public.commerce_marketing_events(store_id,occurred_at desc,event_type);

create table public.commerce_order_attributions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  order_id uuid not null,
  store_id uuid not null,
  share_link_id uuid,
  attribution_type text not null default 'direct' check(attribution_type in ('direct','tagged','inferred')),
  source text,
  medium text,
  campaign text,
  content text,
  attributed_at timestamptz not null default now(),
  foreign key(order_id,workspace_id) references public.commerce_orders(id,workspace_id) on delete cascade,
  foreign key(store_id,workspace_id) references public.commerce_stores(id,workspace_id) on delete cascade,
  foreign key(share_link_id,workspace_id) references public.commerce_store_share_links(id,workspace_id) on delete set null,
  unique(order_id)
);
create index commerce_order_attributions_workspace_time_idx
  on public.commerce_order_attributions(workspace_id,attributed_at desc);

-- ---------------------------------------------------------------------------
-- Coupons. Reservations are made before order creation using the checkout's
-- idempotency key. The coupon row is locked so simultaneous checkouts cannot
-- exceed its usage limit. The reservation is attached to the created order
-- before any payment provider is contacted.
-- ---------------------------------------------------------------------------
create table public.commerce_coupons (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  store_id uuid,
  code text not null check(code=upper(btrim(code)) and code ~ '^[A-Z0-9_-]{3,32}$'),
  discount_type text not null check(discount_type in ('fixed','percentage')),
  value bigint not null check(value>0),
  minimum_subtotal_minor bigint not null default 0 check(minimum_subtotal_minor>=0),
  maximum_discount_minor bigint check(maximum_discount_minor is null or maximum_discount_minor>0),
  usage_limit integer check(usage_limit is null or usage_limit>0),
  starts_at timestamptz not null default now(),
  expires_at timestamptz,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key(store_id,workspace_id) references public.commerce_stores(id,workspace_id) on delete cascade,
  unique(workspace_id,code),
  unique(id,workspace_id),
  check(discount_type<>'percentage' or value between 1 and 10000),
  check(expires_at is null or expires_at>starts_at)
);
create index commerce_coupons_workspace_active_idx
  on public.commerce_coupons(workspace_id,is_active,starts_at,expires_at);

alter table public.commerce_orders
  add column if not exists discount_minor bigint not null default 0 check(discount_minor>=0),
  add column if not exists coupon_id uuid;

alter table public.commerce_orders
  add constraint commerce_orders_coupon_workspace_fk
  foreign key(coupon_id,workspace_id) references public.commerce_coupons(id,workspace_id) on delete set null (coupon_id);

create table public.commerce_coupon_redemptions (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  coupon_id uuid not null,
  order_id uuid,
  idempotency_key text not null check(char_length(idempotency_key) between 8 and 128),
  discount_minor bigint not null check(discount_minor>=0),
  status text not null default 'reserved' check(status in ('reserved','redeemed','released')),
  reserved_until timestamptz not null default (now()+interval '30 minutes'),
  created_at timestamptz not null default now(),
  foreign key(coupon_id,workspace_id) references public.commerce_coupons(id,workspace_id) on delete restrict,
  foreign key(order_id,workspace_id) references public.commerce_orders(id,workspace_id) on delete cascade,
  unique(workspace_id,idempotency_key),
  unique(coupon_id,order_id)
);
create index commerce_coupon_redemptions_coupon_status_idx
  on public.commerce_coupon_redemptions(coupon_id,status,reserved_until);

create or replace function commerce_private.preview_commerce_coupon(
  p_workspace_slug text,p_store_slug text,p_code text,p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_workspace_id uuid; v_store_id uuid; v_currency char(3); v_coupon public.commerce_coupons%rowtype;
  v_subtotal bigint; v_discount bigint; v_quantity_count integer;
begin
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)<1 or jsonb_array_length(p_items)>20 then
    return jsonb_build_object('valid',false,'error','invalid_cart');
  end if;
  select w.id,s.id,w.default_currency into v_workspace_id,v_store_id,v_currency
  from public.commerce_workspaces w join public.commerce_stores s on s.workspace_id=w.id
  where w.slug=lower(p_workspace_slug) and s.slug=lower(p_store_slug) and s.status='active';
  if v_workspace_id is null then return jsonb_build_object('valid',false,'error','store_unavailable'); end if;
  select * into v_coupon from public.commerce_coupons c
  where c.workspace_id=v_workspace_id and c.code=upper(btrim(coalesce(p_code,'')))
    and c.is_active and c.starts_at<=now() and (c.expires_at is null or c.expires_at>now())
    and (c.store_id is null or c.store_id=v_store_id);
  if not found then return jsonb_build_object('valid',false,'error','coupon_invalid'); end if;

  select coalesce(sum(v.price_minor * (entry.value->>'quantity')::integer),0)::bigint,
         count(*)::integer
  into v_subtotal,v_quantity_count
  from jsonb_array_elements(p_items) entry
  join public.commerce_product_variants v
    on v.id=(entry.value->>'variant_id')::uuid and v.workspace_id=v_workspace_id and v.currency=v_currency
  join public.commerce_products p on p.id=v.product_id and p.workspace_id=v.workspace_id and p.status='active'
  where (entry.value->>'quantity') ~ '^[1-9][0-9]{0,2}$'
    and (entry.value->>'variant_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  if v_quantity_count<>jsonb_array_length(p_items) or v_subtotal<v_coupon.minimum_subtotal_minor then
    return jsonb_build_object('valid',false,'error','coupon_not_eligible');
  end if;
  if v_coupon.usage_limit is not null and (
    select count(*) from public.commerce_coupon_redemptions r
    where r.coupon_id=v_coupon.id and (
      r.status='redeemed' or (r.status='reserved' and r.reserved_until>now())
    )
  )>=v_coupon.usage_limit then
    return jsonb_build_object('valid',false,'error','coupon_limit_reached');
  end if;
  v_discount := case when v_coupon.discount_type='fixed'
    then least(v_subtotal,v_coupon.value)
    else floor(v_subtotal::numeric*v_coupon.value/10000)::bigint end;
  if v_coupon.maximum_discount_minor is not null then
    v_discount:=least(v_discount,v_coupon.maximum_discount_minor);
  end if;
  v_discount:=least(v_subtotal,greatest(0,v_discount));
  return jsonb_build_object('valid',true,'discount_minor',v_discount,'subtotal_minor',v_subtotal,'currency',v_currency);
exception when others then
  return jsonb_build_object('valid',false,'error','coupon_validation_failed');
end;
$fn$;
revoke all on function commerce_private.preview_commerce_coupon(text,text,text,jsonb) from public,anon,authenticated;
grant execute on function commerce_private.preview_commerce_coupon(text,text,text,jsonb) to service_role;

create or replace function public.preview_commerce_coupon(
  p_workspace_slug text,p_store_slug text,p_code text,p_items jsonb
)
returns jsonb language sql security invoker set search_path='' as $fn$
  select commerce_private.preview_commerce_coupon(p_workspace_slug,p_store_slug,p_code,p_items);
$fn$;
revoke all on function public.preview_commerce_coupon(text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.preview_commerce_coupon(text,text,text,jsonb) to service_role;

create or replace function commerce_private.reserve_commerce_coupon(
  p_workspace_slug text,p_store_slug text,p_code text,p_items jsonb,p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_workspace_id uuid; v_store_id uuid; v_currency char(3); v_coupon public.commerce_coupons%rowtype;
  v_existing public.commerce_coupon_redemptions%rowtype;
  v_subtotal bigint; v_count integer; v_discount bigint; v_redemption_id uuid;
begin
  if p_idempotency_key is null or p_idempotency_key !~ '^[a-zA-Z0-9_-]{8,128}$' then
    return jsonb_build_object('valid',false,'error','invalid_idempotency_key');
  end if;
  select w.id,s.id,w.default_currency into v_workspace_id,v_store_id,v_currency
  from public.commerce_workspaces w join public.commerce_stores s on s.workspace_id=w.id
  where w.slug=lower(p_workspace_slug) and s.slug=lower(p_store_slug) and s.status='active';
  if v_workspace_id is null then return jsonb_build_object('valid',false,'error','store_unavailable'); end if;

  select * into v_existing from public.commerce_coupon_redemptions r
  where r.workspace_id=v_workspace_id and r.idempotency_key=p_idempotency_key;
  if found then
    if v_existing.status='reserved' and v_existing.reserved_until>now()
      and v_existing.coupon_id=(select c.id from public.commerce_coupons c where c.workspace_id=v_workspace_id and c.code=upper(btrim(p_code))) then
      return jsonb_build_object('valid',true,'redemption_id',v_existing.id,'discount_minor',v_existing.discount_minor);
    end if;
    return jsonb_build_object('valid',false,'error','checkout_coupon_conflict');
  end if;

  select * into v_coupon from public.commerce_coupons c
  where c.workspace_id=v_workspace_id and c.code=upper(btrim(coalesce(p_code,'')))
    and c.is_active and c.starts_at<=now() and (c.expires_at is null or c.expires_at>now())
    and (c.store_id is null or c.store_id=v_store_id)
  for update;
  if not found then return jsonb_build_object('valid',false,'error','coupon_invalid'); end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)<1 or jsonb_array_length(p_items)>20 then
    return jsonb_build_object('valid',false,'error','invalid_cart');
  end if;

  select coalesce(sum(v.price_minor * (entry.value->>'quantity')::integer),0)::bigint,count(*)::integer
  into v_subtotal,v_count
  from jsonb_array_elements(p_items) entry
  join public.commerce_product_variants v
    on v.id=(entry.value->>'variant_id')::uuid and v.workspace_id=v_workspace_id and v.currency=v_currency
  join public.commerce_products p on p.id=v.product_id and p.workspace_id=v.workspace_id and p.status='active'
  where (entry.value->>'quantity') ~ '^[1-9][0-9]{0,2}$'
    and (entry.value->>'variant_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  if v_count<>jsonb_array_length(p_items) or v_subtotal<v_coupon.minimum_subtotal_minor then
    return jsonb_build_object('valid',false,'error','coupon_not_eligible');
  end if;
  if v_coupon.usage_limit is not null and (
    select count(*) from public.commerce_coupon_redemptions r
    where r.coupon_id=v_coupon.id and (
      r.status='redeemed' or (r.status='reserved' and r.reserved_until>now())
    )
  )>=v_coupon.usage_limit then
    return jsonb_build_object('valid',false,'error','coupon_limit_reached');
  end if;
  v_discount:=case when v_coupon.discount_type='fixed'
    then least(v_subtotal,v_coupon.value)
    else floor(v_subtotal::numeric*v_coupon.value/10000)::bigint end;
  if v_coupon.maximum_discount_minor is not null then
    v_discount:=least(v_discount,v_coupon.maximum_discount_minor);
  end if;
  v_discount:=least(v_subtotal,greatest(0,v_discount));
  insert into public.commerce_coupon_redemptions(workspace_id,coupon_id,idempotency_key,discount_minor,reserved_until)
  values(v_workspace_id,v_coupon.id,p_idempotency_key,v_discount,now()+interval '30 minutes')
  returning id into v_redemption_id;
  return jsonb_build_object('valid',true,'redemption_id',v_redemption_id,'discount_minor',v_discount);
exception when others then
  return jsonb_build_object('valid',false,'error','coupon_reservation_failed');
end;
$fn$;
revoke all on function commerce_private.reserve_commerce_coupon(text,text,text,jsonb,text) from public,anon,authenticated;
grant execute on function commerce_private.reserve_commerce_coupon(text,text,text,jsonb,text) to service_role;

create or replace function public.reserve_commerce_coupon(
  p_workspace_slug text,p_store_slug text,p_code text,p_items jsonb,p_idempotency_key text
)
returns jsonb language sql security invoker set search_path='' as $fn$
  select commerce_private.reserve_commerce_coupon(p_workspace_slug,p_store_slug,p_code,p_items,p_idempotency_key);
$fn$;
revoke all on function public.reserve_commerce_coupon(text,text,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.reserve_commerce_coupon(text,text,text,jsonb,text) to service_role;

create or replace function commerce_private.release_commerce_coupon_reservation(p_idempotency_key text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  update public.commerce_coupon_redemptions
  set status='released'
  where idempotency_key=p_idempotency_key and status='reserved' and order_id is null;
  return true;
end;
$fn$;
revoke all on function commerce_private.release_commerce_coupon_reservation(text) from public,anon,authenticated;
grant execute on function commerce_private.release_commerce_coupon_reservation(text) to service_role;

create or replace function public.release_commerce_coupon_reservation(p_idempotency_key text)
returns boolean language sql security invoker set search_path='' as $fn$
  select commerce_private.release_commerce_coupon_reservation(p_idempotency_key);
$fn$;
revoke all on function public.release_commerce_coupon_reservation(text) from public,anon,authenticated;
grant execute on function public.release_commerce_coupon_reservation(text) to service_role;

create or replace function commerce_private.attach_commerce_coupon_to_guest_order(
  p_public_token text,p_idempotency_key text,p_order_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_order public.commerce_orders%rowtype;
  v_redemption public.commerce_coupon_redemptions%rowtype;
  v_coupon public.commerce_coupons%rowtype;
  v_discount bigint;
  v_amount bigint;
  v_updated integer;
begin
  select * into v_order from public.commerce_orders
  where id=p_order_id and public_token=p_public_token
  for update;
  if not found then return jsonb_build_object('ok',false,'error','order_not_found'); end if;

  select * into v_redemption from public.commerce_coupon_redemptions
  where workspace_id=v_order.workspace_id and idempotency_key=p_idempotency_key
  for update;
  if not found then return jsonb_build_object('ok',false,'error','coupon_reservation_not_found'); end if;

  if v_redemption.order_id=v_order.id and v_order.coupon_id=v_redemption.coupon_id then
    return jsonb_build_object('ok',true,'discount_minor',v_order.discount_minor,'amount_minor',v_order.total_minor);
  end if;

  if v_redemption.status<>'reserved' or v_redemption.reserved_until<=now()
    or (v_redemption.order_id is not null and v_redemption.order_id<>v_order.id) then
    return jsonb_build_object('ok',false,'error','coupon_reservation_expired');
  end if;
  if v_order.payment_status<>'pending' or v_order.total_minor<>v_order.subtotal_minor+v_order.delivery_fee_minor then
    return jsonb_build_object('ok',false,'error','order_not_discountable');
  end if;

  select * into v_coupon from public.commerce_coupons
  where id=v_redemption.coupon_id and workspace_id=v_order.workspace_id
    and is_active and starts_at<=now() and (expires_at is null or expires_at>now())
    and (store_id is null or store_id=v_order.store_id)
  for update;
  if not found then return jsonb_build_object('ok',false,'error','coupon_no_longer_eligible'); end if;

  -- Recalculate from the persisted order subtotal, not the earlier preview snapshot.
  v_discount:=case when v_coupon.discount_type='fixed'
    then least(v_order.subtotal_minor,v_coupon.value)
    else floor(v_order.subtotal_minor::numeric*v_coupon.value/10000)::bigint end;
  if v_coupon.maximum_discount_minor is not null then
    v_discount:=least(v_discount,v_coupon.maximum_discount_minor);
  end if;
  v_discount:=least(v_order.subtotal_minor,greatest(0,v_discount));
  v_amount:=v_order.subtotal_minor+v_order.delivery_fee_minor-v_discount;

  update public.commerce_orders
  set coupon_id=v_redemption.coupon_id,discount_minor=v_discount,total_minor=v_amount,updated_at=now()
  where id=v_order.id and workspace_id=v_order.workspace_id;

  update public.commerce_payment_attempts
  set amount_minor=v_amount
  where order_id=v_order.id and workspace_id=v_order.workspace_id
    and status='pending' and verified_at is null;
  get diagnostics v_updated=row_count;
  if v_updated<>1 then raise exception 'Pending payment attempt was not available for coupon adjustment'; end if;

  update public.commerce_coupon_redemptions
  set order_id=v_order.id,discount_minor=v_discount
  where id=v_redemption.id;

  return jsonb_build_object('ok',true,'discount_minor',v_discount,'amount_minor',v_amount);
exception when others then
  return jsonb_build_object('ok',false,'error','coupon_attach_failed');
end;
$fn$;
revoke all on function commerce_private.attach_commerce_coupon_to_guest_order(text,text,uuid) from public,anon,authenticated;
grant execute on function commerce_private.attach_commerce_coupon_to_guest_order(text,text,uuid) to service_role;

create or replace function public.attach_commerce_coupon_to_guest_order(p_public_token text,p_idempotency_key text,p_order_id uuid)
returns jsonb language sql security invoker set search_path='' as $fn$
  select commerce_private.attach_commerce_coupon_to_guest_order(p_public_token,p_idempotency_key,p_order_id);
$fn$;
revoke all on function public.attach_commerce_coupon_to_guest_order(text,text,uuid) from public,anon,authenticated;
grant execute on function public.attach_commerce_coupon_to_guest_order(text,text,uuid) to service_role;

create or replace function commerce_private.update_commerce_coupon_on_order_payment()
returns trigger language plpgsql security definer set search_path='' as $fn$
begin
  if new.payment_status='paid' and old.payment_status is distinct from new.payment_status then
    update public.commerce_coupon_redemptions set status='redeemed'
    where order_id=new.id and workspace_id=new.workspace_id and status='reserved';
  elsif new.status='cancelled' and old.status is distinct from new.status then
    update public.commerce_coupon_redemptions set status='released'
    where order_id=new.id and workspace_id=new.workspace_id and status='reserved';
  end if;
  return new;
end;
$fn$;
revoke all on function commerce_private.update_commerce_coupon_on_order_payment() from public,anon,authenticated,service_role;
drop trigger if exists commerce_orders_coupon_payment_transition on public.commerce_orders;
create trigger commerce_orders_coupon_payment_transition
after update of payment_status,status on public.commerce_orders
for each row execute function commerce_private.update_commerce_coupon_on_order_payment();


create or replace function commerce_private.resolve_commerce_share_link(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_link public.commerce_store_share_links%rowtype;
  v_store public.commerce_stores%rowtype;
  v_workspace public.commerce_workspaces%rowtype;
  v_product public.commerce_products%rowtype;
begin
  if p_token is null or p_token !~ '^[a-f0-9]{48} Application server routes and
-- server actions first authenticate the user and scope every query to the
-- active workspace. Direct browser writes are deliberately prohibited.
-- ---------------------------------------------------------------------------
alter table public.commerce_store_share_links enable row level security;
alter table public.commerce_marketing_events enable row level security;
alter table public.commerce_order_attributions enable row level security;
alter table public.commerce_coupons enable row level security;
alter table public.commerce_coupon_redemptions enable row level security;
alter table public.commerce_product_reviews enable row level security;

revoke all on public.commerce_store_share_links,public.commerce_marketing_events,
  public.commerce_order_attributions,public.commerce_coupons,public.commerce_coupon_redemptions,
  public.commerce_product_reviews from public,anon,authenticated;
grant all on public.commerce_store_share_links,public.commerce_marketing_events,
  public.commerce_order_attributions,public.commerce_coupons,public.commerce_coupon_redemptions,
  public.commerce_product_reviews to service_role;

create or replace function commerce_private.get_commerce_marketing_summary(
  p_workspace_id uuid,p_since timestamptz,p_until timestamptz default now()
)
returns jsonb
language plpgsql
stable
security definer
set search_path=''
as $fn$
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Marketing summary is available only to the authenticated server service'
      using errcode='42501';
  end if;
  if p_workspace_id is null or p_since is null or p_until is null or p_until<=p_since then
    raise exception 'Invalid marketing reporting period' using errcode='22023';
  end if;
  return jsonb_build_object(
    'store_views',(select count(*) from public.commerce_marketing_events e
      where e.workspace_id=p_workspace_id and e.event_type='store_view'
        and e.occurred_at>=p_since and e.occurred_at<p_until),
    'product_views',(select count(*) from public.commerce_marketing_events e
      where e.workspace_id=p_workspace_id and e.event_type='product_view'
        and e.occurred_at>=p_since and e.occurred_at<p_until),
    'add_to_cart',(select count(*) from public.commerce_marketing_events e
      where e.workspace_id=p_workspace_id and e.event_type='add_to_cart'
        and e.occurred_at>=p_since and e.occurred_at<p_until),
    'checkout_started',(select count(*) from public.commerce_marketing_events e
      where e.workspace_id=p_workspace_id and e.event_type='checkout_started'
        and e.occurred_at>=p_since and e.occurred_at<p_until),
    'paid_orders',(select count(*) from public.commerce_orders o
      where o.workspace_id=p_workspace_id and o.payment_status='paid'
        and o.created_at>=p_since and o.created_at<p_until),
    'paid_revenue_minor',(select coalesce(sum(o.total_minor),0) from public.commerce_orders o
      where o.workspace_id=p_workspace_id and o.payment_status='paid'
        and o.created_at>=p_since and o.created_at<p_until),
    'tagged_paid_orders',(select count(*) from public.commerce_orders o
      join public.commerce_order_attributions a on a.order_id=o.id and a.workspace_id=o.workspace_id
      where o.workspace_id=p_workspace_id and o.payment_status='paid'
        and o.created_at>=p_since and o.created_at<p_until and a.attribution_type='tagged'),
    'tagged_paid_revenue_minor',(select coalesce(sum(o.total_minor),0) from public.commerce_orders o
      join public.commerce_order_attributions a on a.order_id=o.id and a.workspace_id=o.workspace_id
      where o.workspace_id=p_workspace_id and o.payment_status='paid'
        and o.created_at>=p_since and o.created_at<p_until and a.attribution_type='tagged'),
    'attribution_model','last_touched_valid_share_link_v1',
    'financial_source','commerce_orders.payment_status=paid'
  );
end;
$fn$fn$;
revoke all on function commerce_private.get_commerce_marketing_summary(uuid,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function commerce_private.get_commerce_marketing_summary(uuid,timestamptz,timestamptz) to service_role;

create or replace function public.get_commerce_marketing_summary(
  p_workspace_id uuid,p_since timestamptz,p_until timestamptz default now()
)
returns jsonb
language sql
stable
security invoker
set search_path=''
as $fn$ select commerce_private.get_commerce_marketing_summary(p_workspace_id,p_since,p_until); $fn$fn$;
revoke all on function public.get_commerce_marketing_summary(uuid,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.get_commerce_marketing_summary(uuid,timestamptz,timestamptz) to service_role;

-- Prevent public execution of private helper routines. The narrow public wrappers above
-- expose only explicitly approved fields and operations.
 then
    return jsonb_build_object('ok',false,'error','link_not_found');
  end if;
  select * into v_link from public.commerce_store_share_links
  where token=p_token and is_active and revoked_at is null;
  if not found then return jsonb_build_object('ok',false,'error','link_not_found'); end if;
  select * into v_store from public.commerce_stores
  where id=v_link.store_id and workspace_id=v_link.workspace_id and status='active';
  if not found then return jsonb_build_object('ok',false,'error','store_unavailable'); end if;
  select * into v_workspace from public.commerce_workspaces where id=v_link.workspace_id;
  if not found then return jsonb_build_object('ok',false,'error','store_unavailable'); end if;
  if v_link.target_type='product' then
    select * into v_product from public.commerce_products
    where id=v_link.product_id and workspace_id=v_link.workspace_id and status='active';
    if not found then return jsonb_build_object('ok',false,'error','product_unavailable'); end if;
  end if;
  insert into public.commerce_marketing_events(workspace_id,store_id,product_id,share_link_id,event_type)
  values(v_link.workspace_id,v_link.store_id,v_link.product_id,v_link.id,'share_link_clicked');
  return jsonb_build_object(
    'ok',true,
    'workspace_slug',v_workspace.slug,
    'store_slug',v_store.slug,
    'target_type',v_link.target_type,
    'product_slug',case when v_link.target_type='product' then v_product.public_slug else null end,
    'source',v_link.source,'medium',v_link.medium,'campaign',v_link.campaign,'content',v_link.content
  );
end;
$fn$fn$;
revoke all on function commerce_private.resolve_commerce_share_link(text) from public,anon,authenticated;
grant execute on function commerce_private.resolve_commerce_share_link(text) to service_role;

create or replace function public.resolve_commerce_share_link(p_token text)
returns jsonb language sql security invoker set search_path='' as $fn$
  select commerce_private.resolve_commerce_share_link(p_token);
$fn$fn$;
revoke all on function public.resolve_commerce_share_link(text) from public,anon,authenticated;
grant execute on function public.resolve_commerce_share_link(text) to service_role;

create or replace function commerce_private.attach_commerce_order_attribution(
  p_public_token text,p_share_token text,p_order_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_order public.commerce_orders%rowtype;
  v_link public.commerce_store_share_links%rowtype;
  v_has_link boolean := false;
begin
  select * into v_order from public.commerce_orders
  where id=p_order_id and public_token=p_public_token;
  if not found or v_order.store_id is null then return false; end if;

  if p_share_token is not null and p_share_token ~ '^[a-f0-9]{48} Application server routes and
-- server actions first authenticate the user and scope every query to the
-- active workspace. Direct browser writes are deliberately prohibited.
-- ---------------------------------------------------------------------------
alter table public.commerce_store_share_links enable row level security;
alter table public.commerce_marketing_events enable row level security;
alter table public.commerce_order_attributions enable row level security;
alter table public.commerce_coupons enable row level security;
alter table public.commerce_coupon_redemptions enable row level security;
alter table public.commerce_product_reviews enable row level security;

revoke all on public.commerce_store_share_links,public.commerce_marketing_events,
  public.commerce_order_attributions,public.commerce_coupons,public.commerce_coupon_redemptions,
  public.commerce_product_reviews from public,anon,authenticated;
grant all on public.commerce_store_share_links,public.commerce_marketing_events,
  public.commerce_order_attributions,public.commerce_coupons,public.commerce_coupon_redemptions,
  public.commerce_product_reviews to service_role;

-- Prevent public execution of private helper routines. The narrow public wrappers above
-- expose only explicitly approved fields and operations.
 then
    select * into v_link from public.commerce_store_share_links
    where token=p_share_token and workspace_id=v_order.workspace_id and store_id=v_order.store_id;
    v_has_link := found;
  end if;

  insert into public.commerce_order_attributions(
    workspace_id,order_id,store_id,share_link_id,attribution_type,source,medium,campaign,content
  ) values (
    v_order.workspace_id,v_order.id,v_order.store_id,
    case when v_has_link then v_link.id else null end,
    case when v_has_link then 'tagged' else 'direct' end,
    case when v_has_link then v_link.source else null end,
    case when v_has_link then v_link.medium else null end,
    case when v_has_link then v_link.campaign else null end,
    case when v_has_link then v_link.content else null end
  )
  on conflict(order_id) do nothing;
  return true;
end;
$fn$fn$;
revoke all on function commerce_private.attach_commerce_order_attribution(text,text,uuid) from public,anon,authenticated;
grant execute on function commerce_private.attach_commerce_order_attribution(text,text,uuid) to service_role;

create or replace function public.attach_commerce_order_attribution(p_public_token text,p_share_token text,p_order_id uuid)
returns boolean language sql security invoker set search_path='' as $fn$
  select commerce_private.attach_commerce_order_attribution(p_public_token,p_share_token,p_order_id);
$fn$fn$;
revoke all on function public.attach_commerce_order_attribution(text,text,uuid) from public,anon,authenticated;
grant execute on function public.attach_commerce_order_attribution(text,text,uuid) to service_role;

create table commerce_private.commerce_coupon_preview_rate_limits (
  rate_key text primary key check(rate_key ~ '^[a-f0-9]{64} Application server routes and
-- server actions first authenticate the user and scope every query to the
-- active workspace. Direct browser writes are deliberately prohibited.
-- ---------------------------------------------------------------------------
alter table public.commerce_store_share_links enable row level security;
alter table public.commerce_marketing_events enable row level security;
alter table public.commerce_order_attributions enable row level security;
alter table public.commerce_coupons enable row level security;
alter table public.commerce_coupon_redemptions enable row level security;
alter table public.commerce_product_reviews enable row level security;

revoke all on public.commerce_store_share_links,public.commerce_marketing_events,
  public.commerce_order_attributions,public.commerce_coupons,public.commerce_coupon_redemptions,
  public.commerce_product_reviews from public,anon,authenticated;
grant all on public.commerce_store_share_links,public.commerce_marketing_events,
  public.commerce_order_attributions,public.commerce_coupons,public.commerce_coupon_redemptions,
  public.commerce_product_reviews to service_role;

-- Prevent public execution of private helper routines. The narrow public wrappers above
-- expose only explicitly approved fields and operations.
),
  window_started_at timestamptz not null default now(),
  attempt_count integer not null default 0 check(attempt_count>=0),
  updated_at timestamptz not null default now()
);
revoke all on commerce_private.commerce_coupon_preview_rate_limits from public,anon,authenticated,service_role;

create or replace function commerce_private.consume_commerce_coupon_preview_rate_limit(
  p_rate_key text,p_max_requests integer default 20
)
returns boolean
language plpgsql
security definer
set search_path=''
as $fn$
declare v_count integer;
begin
  if coalesce(auth.role(),'')<>'service_role' then
    raise exception 'Only the trusted server may consume public coupon rate limits' using errcode='42501';
  end if;
  if p_rate_key is null or p_rate_key !~ '^[a-f0-9]{64} Application server routes and
-- server actions first authenticate the user and scope every query to the
-- active workspace. Direct browser writes are deliberately prohibited.
-- ---------------------------------------------------------------------------
alter table public.commerce_store_share_links enable row level security;
alter table public.commerce_marketing_events enable row level security;
alter table public.commerce_order_attributions enable row level security;
alter table public.commerce_coupons enable row level security;
alter table public.commerce_coupon_redemptions enable row level security;
alter table public.commerce_product_reviews enable row level security;

revoke all on public.commerce_store_share_links,public.commerce_marketing_events,
  public.commerce_order_attributions,public.commerce_coupons,public.commerce_coupon_redemptions,
  public.commerce_product_reviews from public,anon,authenticated;
grant all on public.commerce_store_share_links,public.commerce_marketing_events,
  public.commerce_order_attributions,public.commerce_coupons,public.commerce_coupon_redemptions,
  public.commerce_product_reviews to service_role;

-- Prevent public execution of private helper routines. The narrow public wrappers above
-- expose only explicitly approved fields and operations.

    or p_max_requests is null or p_max_requests<1 or p_max_requests>100 then
    raise exception 'Invalid coupon rate-limit input' using errcode='22023';
  end if;

  delete from commerce_private.commerce_coupon_preview_rate_limits
  where updated_at<now()-interval '1 day'
    and rate_key in (
      select rate_key from commerce_private.commerce_coupon_preview_rate_limits
      where updated_at<now()-interval '1 day'
      order by updated_at limit 100
    );

  insert into commerce_private.commerce_coupon_preview_rate_limits(rate_key,window_started_at,attempt_count,updated_at)
  values(p_rate_key,now(),1,now())
  on conflict(rate_key) do update set
    attempt_count=case
      when commerce_private.commerce_coupon_preview_rate_limits.window_started_at<now()-interval '1 minute' then 1
      else commerce_private.commerce_coupon_preview_rate_limits.attempt_count+1
    end,
    window_started_at=case
      when commerce_private.commerce_coupon_preview_rate_limits.window_started_at<now()-interval '1 minute' then now()
      else commerce_private.commerce_coupon_preview_rate_limits.window_started_at
    end,
    updated_at=now()
  returning attempt_count into v_count;
  return v_count<=p_max_requests;
end;
$fn$fn$;
revoke all on function commerce_private.consume_commerce_coupon_preview_rate_limit(text,integer) from public,anon,authenticated;
grant execute on function commerce_private.consume_commerce_coupon_preview_rate_limit(text,integer) to service_role;

create or replace function public.consume_commerce_coupon_preview_rate_limit(p_rate_key text,p_max_requests integer default 20)
returns boolean language sql security invoker set search_path='' as $fn$
  select commerce_private.consume_commerce_coupon_preview_rate_limit(p_rate_key,p_max_requests);
$fn$fn$;
revoke all on function public.consume_commerce_coupon_preview_rate_limit(text,integer) from public,anon,authenticated;
grant execute on function public.consume_commerce_coupon_preview_rate_limit(text,integer) to service_role;

-- ---------------------------------------------------------------------------
-- All new growth tables are service-role-only. Application server routes and
-- server actions first authenticate the user and scope every query to the
-- active workspace. Direct browser writes are deliberately prohibited.
-- ---------------------------------------------------------------------------
alter table public.commerce_store_share_links enable row level security;
alter table public.commerce_marketing_events enable row level security;
alter table public.commerce_order_attributions enable row level security;
alter table public.commerce_coupons enable row level security;
alter table public.commerce_coupon_redemptions enable row level security;
alter table public.commerce_product_reviews enable row level security;

revoke all on public.commerce_store_share_links,public.commerce_marketing_events,
  public.commerce_order_attributions,public.commerce_coupons,public.commerce_coupon_redemptions,
  public.commerce_product_reviews from public,anon,authenticated;
grant all on public.commerce_store_share_links,public.commerce_marketing_events,
  public.commerce_order_attributions,public.commerce_coupons,public.commerce_coupon_redemptions,
  public.commerce_product_reviews to service_role;

-- Prevent public execution of private helper routines. The narrow public wrappers above
-- expose only explicitly approved fields and operations.
