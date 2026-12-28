-- Phase 4: deterministic catalogue relevance, same-store recommendations and optional feed export.
begin;

-- PostgreSQL does not consider generic anyarray text formatting immutable.
-- Process text[] items separately so index values ignore session formatting.
create or replace function commerce_private.commerce_discovery_tags_vector(p_tags text[])
returns tsvector
language plpgsql
immutable
parallel safe
set search_path=''
as $fn$
declare
  v_tag text;
  v_result tsvector;
  v_part tsvector;
begin
  foreach v_tag in array coalesce(p_tags,array[]::text[]) loop
    if v_tag is not null then
      v_part:=to_tsvector('simple'::regconfig,v_tag);
      v_result:=case when v_result is null then v_part else v_result||v_part end;
    end if;
  end loop;
  return coalesce(v_result,''::tsvector);
end;
$fn$;
revoke all on function commerce_private.commerce_discovery_tags_vector(text[]) from public,anon,authenticated;
grant execute on function commerce_private.commerce_discovery_tags_vector(text[]) to anon,authenticated,service_role;

create index if not exists commerce_products_discovery_search_idx
  on public.commerce_products using gin ((
    setweight(to_tsvector('simple',coalesce(title,'')),'A') ||
    setweight(to_tsvector('simple',coalesce(category,'')),'B') ||
    setweight(commerce_private.commerce_discovery_tags_vector(tags),'B') ||
    setweight(to_tsvector('simple',coalesce(description,'')),'D')
  ))
  where status='active';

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
set search_path=''
as $fn$
  with query_input as (
    select nullif(left(btrim(coalesce(p_query,'')),80),'') as q,
      websearch_to_tsquery('simple',left(btrim(coalesce(p_query,'')),80)) as tsq
  ),
  eligible as (
    select
      p.id as product_id,p.public_slug as product_slug,p.title as product_title,
      p.description as product_description,coalesce(c.name,p.category) as product_category,
      case when p.media_object_path is not null then '/api/storefront/media/'||w.slug||'/'||s.slug||'/'||p.id::text else null end as product_image_url,
      min(v.price_minor)::bigint as price_minor,min(v.currency)::text as currency,
      bool_or(coalesce(stock.available_units,0)>0) as available,
      s.name as store_name,s.slug as store_slug,w.name as workspace_name,w.slug as workspace_slug,
      p.updated_at,
      case
        when qi.q is null then 0::real
        else
          case when lower(p.title)=lower(qi.q) then 8.0 else 0.0 end +
          case when lower(p.title) like lower(qi.q)||'%' then 5.0 else 0.0 end +
          case when lower(coalesce(c.name,p.category,''))=lower(qi.q) then 2.5 else 0.0 end +
          ts_rank_cd(
            setweight(to_tsvector('simple',coalesce(p.title,'')),'A') ||
            setweight(to_tsvector('simple',coalesce(p.category,'')),'B') ||
            setweight(commerce_private.commerce_discovery_tags_vector(p.tags),'B') ||
            setweight(to_tsvector('simple',coalesce(p.description,'')),'D'),
            qi.tsq,32
          ) +
          case when coalesce(c.name,'') ilike '%'||qi.q||'%' then 0.75 else 0.0 end +
          case when s.name ilike '%'||qi.q||'%' then 0.50 else 0.0 end
      end as relevance,
      (select count(*)::integer from public.commerce_marketing_events me
        where me.workspace_id=p.workspace_id and me.store_id=s.id and me.product_id=p.id
          and me.event_type='product_view' and me.occurred_at>=now()-interval '30 days') as recent_views,
      (select count(*)::integer from public.commerce_order_items oi
        join public.commerce_orders o on o.id=oi.order_id and o.workspace_id=oi.workspace_id
        join public.commerce_product_variants ov on ov.id=oi.variant_id and ov.workspace_id=oi.workspace_id
        where o.workspace_id=p.workspace_id and o.store_id=s.id and ov.product_id=p.id
          and o.payment_status='paid' and o.created_at>=now()-interval '30 days') as recent_paid_lines
    from public.commerce_products p
    join public.commerce_workspaces w on w.id=p.workspace_id
    join public.commerce_stores s on s.workspace_id=w.id and s.status='active' and s.discovery_enabled
    join public.commerce_sales_channels ch on ch.workspace_id=w.id and ch.kind='online_store' and ch.status='active'
    join public.commerce_product_variants v on v.product_id=p.id and v.workspace_id=p.workspace_id
    left join public.commerce_product_categories c on c.id=p.category_id and c.workspace_id=p.workspace_id and c.is_active
    left join lateral (
      select sum(greatest(0,il.quantity_on_hand-il.quantity_reserved))::bigint as available_units
      from public.commerce_inventory_levels il where il.workspace_id=v.workspace_id and il.variant_id=v.id
    ) stock on true
    cross join query_input qi
    where p.status='active'
      and coalesce(stock.available_units,0)>0
      and (nullif(btrim(coalesce(p_category,'')),'') is null
        or lower(coalesce(c.name,p.category,''))=lower(btrim(p_category))
        or lower(coalesce(c.slug,trim(both '-' from regexp_replace(lower(coalesce(p.category,'')),'[^a-z0-9]+','-','g'))))=lower(btrim(p_category)))
      and (qi.q is null
        or (
          setweight(to_tsvector('simple',coalesce(p.title,'')),'A') ||
          setweight(to_tsvector('simple',coalesce(p.category,'')),'B') ||
          setweight(commerce_private.commerce_discovery_tags_vector(p.tags),'B') ||
          setweight(to_tsvector('simple',coalesce(p.description,'')),'D')
        ) @@ qi.tsq
        or p.title ilike '%'||qi.q||'%'
        or coalesce(c.name,p.category,'') ilike '%'||qi.q||'%'
        or exists(select 1 from unnest(coalesce(p.tags,'{}'::text[])) tag where tag ilike '%'||qi.q||'%')
        or s.name ilike '%'||qi.q||'%')
    group by p.id,p.public_slug,p.title,p.description,c.name,p.category,p.media_object_path,
      s.id,s.name,s.slug,w.name,w.slug,p.updated_at,qi.q,qi.tsq
  )
  select e.product_id,e.product_slug,e.product_title,e.product_description,e.product_category,
    e.product_image_url,e.price_minor,e.currency,e.available,e.store_name,e.store_slug,
    e.workspace_name,e.workspace_slug,e.updated_at
  from eligible e
  where e.available
  order by
    case when p_sort='price_asc' then e.price_minor end asc nulls last,
    case when p_sort='price_desc' then e.price_minor end desc nulls last,
    case when p_sort='newest' then extract(epoch from e.updated_at) end desc nulls last,
    case when p_sort='popular' then e.recent_paid_lines end desc nulls last,
    case when p_sort='popular' then e.recent_views end desc nulls last,
    case when p_sort='relevance' and nullif(btrim(coalesce(p_query,'')),'') is not null then e.relevance end desc nulls last,
    e.recent_paid_lines desc,e.updated_at desc,e.product_id
  limit greatest(1,least(coalesce(p_limit,24),48))
  offset greatest(0,least(coalesce(p_offset,0),5000));
$fn$;
revoke all on function commerce_private.search_commerce_discovery(text,text,text,integer,integer) from public,anon,authenticated;
grant execute on function commerce_private.search_commerce_discovery(text,text,text,integer,integer) to anon,authenticated,service_role;

create or replace function commerce_private.get_commerce_product_recommendations(
  p_workspace_slug text,p_store_slug text,p_product_slug text,p_limit integer default 8
)
returns table (
  product_id uuid,product_slug text,product_title text,product_description text,
  product_category text,product_image_url text,price_minor bigint,currency text,
  available boolean,store_name text,store_slug text,workspace_name text,workspace_slug text,updated_at timestamptz
)
language sql
stable
security definer
set search_path=''
as $fn$
  with target as (
    select p.id,p.workspace_id,p.category,p.tags,w.slug as workspace_slug,s.id as store_id,s.slug as store_slug,
      s.name as store_name,w.name as workspace_name
    from public.commerce_products p
    join public.commerce_workspaces w on w.id=p.workspace_id
    join public.commerce_stores s on s.workspace_id=w.id and s.slug=lower(p_store_slug)
      and s.status='active' and s.discovery_enabled
    join public.commerce_sales_channels ch on ch.workspace_id=w.id and ch.kind='online_store' and ch.status='active'
    where w.slug=lower(p_workspace_slug) and p.public_slug=p_product_slug and p.status='active'
    limit 1
  ),
  candidates as (
    select p.id as product_id,p.public_slug as product_slug,p.title as product_title,p.description as product_description,
      coalesce(cat.name,p.category) as product_category,
      case when p.media_object_path is not null then '/api/storefront/media/'||t.workspace_slug||'/'||t.store_slug||'/'||p.id::text else null end as product_image_url,
      min(v.price_minor)::bigint as price_minor,min(v.currency)::text as currency,
      bool_or(coalesce(stock.available_units,0)>0) as available,
      t.store_name,t.store_slug,t.workspace_name,t.workspace_slug,p.updated_at,
      case when p.category is not null and p.category=t.category then 3 else 0 end +
      coalesce((select count(*)::integer from unnest(coalesce(p.tags,'{}'::text[])) tag
        where tag=any(coalesce(t.tags,'{}'::text[]))),0)*2 as relevance,
      (select count(*)::integer from public.commerce_marketing_events me
        where me.workspace_id=p.workspace_id and me.store_id=t.store_id and me.product_id=p.id
          and me.event_type='product_view' and me.occurred_at>=now()-interval '30 days') as views,
      (select count(*)::integer from public.commerce_order_items oi
        join public.commerce_orders o on o.id=oi.order_id and o.workspace_id=oi.workspace_id
        join public.commerce_product_variants ov on ov.id=oi.variant_id and ov.workspace_id=oi.workspace_id
        where o.workspace_id=p.workspace_id and o.store_id=t.store_id and ov.product_id=p.id
          and o.payment_status='paid' and o.created_at>=now()-interval '30 days') as orders
    from target t
    join public.commerce_products p on p.workspace_id=t.workspace_id and p.status='active' and p.id<>t.id
    join public.commerce_product_variants v on v.product_id=p.id and v.workspace_id=p.workspace_id
    left join public.commerce_product_categories cat on cat.id=p.category_id and cat.workspace_id=p.workspace_id and cat.is_active
    left join lateral (
      select sum(greatest(0,il.quantity_on_hand-il.quantity_reserved))::bigint as available_units
      from public.commerce_inventory_levels il where il.workspace_id=v.workspace_id and il.variant_id=v.id
    ) stock on true
    where coalesce(stock.available_units,0)>0
    group by p.id,p.public_slug,p.title,p.description,cat.name,p.category,p.media_object_path,
      t.store_name,t.store_slug,t.workspace_name,t.workspace_slug,t.workspace_id,t.store_id,p.updated_at,
      p.tags,t.tags,t.category
  )
  select c.product_id,c.product_slug,c.product_title,c.product_description,c.product_category,c.product_image_url,
    c.price_minor,c.currency,c.available,c.store_name,c.store_slug,c.workspace_name,c.workspace_slug,c.updated_at
  from candidates c where c.available
  order by c.relevance desc,c.orders desc,c.views desc,c.updated_at desc,c.product_id
  limit greatest(1,least(coalesce(p_limit,8),12));
$fn$;
revoke all on function commerce_private.get_commerce_product_recommendations(text,text,text,integer) from public,anon,authenticated;
grant execute on function commerce_private.get_commerce_product_recommendations(text,text,text,integer) to anon,authenticated,service_role;

create or replace function public.get_commerce_product_recommendations(
  p_workspace_slug text,p_store_slug text,p_product_slug text,p_limit integer default 8
)
returns table (
  product_id uuid,product_slug text,product_title text,product_description text,
  product_category text,product_image_url text,price_minor bigint,currency text,
  available boolean,store_name text,store_slug text,workspace_name text,workspace_slug text,updated_at timestamptz
)
language sql security invoker set search_path=''
as $fn$ select * from commerce_private.get_commerce_product_recommendations(p_workspace_slug,p_store_slug,p_product_slug,p_limit); $fn$;
revoke all on function public.get_commerce_product_recommendations(text,text,text,integer) from public;
grant execute on function public.get_commerce_product_recommendations(text,text,text,integer) to anon,authenticated;

create or replace function commerce_private.get_commerce_google_feed_records(
  p_workspace_slug text,p_store_slug text
)
returns table(
  store_name text,store_slug text,workspace_name text,workspace_slug text,
  product_id uuid,variant_id uuid,product_slug text,product_title text,variant_title text,
  description text,category text,image_path text,sku text,price_minor bigint,currency text
)
language sql
stable
security definer
set search_path=''
as $fn$
  select s.name,s.slug,w.name,w.slug,p.id,v.id,p.public_slug,p.title,v.title,
    coalesce(p.description,''),coalesce(cat.name,p.category,''),p.media_object_path,v.sku,
    v.price_minor,v.currency
  from public.commerce_workspaces w
  join public.commerce_growth_program_settings gs on gs.workspace_id=w.id and gs.google_feed_enabled
  join public.commerce_stores s on s.workspace_id=w.id and s.slug=lower(p_store_slug) and s.status='active'
  join public.commerce_sales_channels ch on ch.workspace_id=w.id and ch.kind='online_store' and ch.status='active'
  join public.commerce_products p on p.workspace_id=w.id and p.status='active'
  join public.commerce_product_variants v on v.workspace_id=p.workspace_id and v.product_id=p.id
    and v.currency=gs.google_feed_currency
  left join public.commerce_product_categories cat on cat.id=p.category_id and cat.workspace_id=p.workspace_id and cat.is_active
  where w.slug=lower(p_workspace_slug)
    and exists(select 1 from public.commerce_inventory_levels il
      where il.workspace_id=v.workspace_id and il.variant_id=v.id
        and greatest(0,il.quantity_on_hand-il.quantity_reserved)>0)
  order by p.updated_at desc,p.id,v.id
  limit 5000;
$fn$;
revoke all on function commerce_private.get_commerce_google_feed_records(text,text) from public,anon,authenticated;
grant execute on function commerce_private.get_commerce_google_feed_records(text,text) to service_role;

create or replace function public.get_commerce_google_feed_records(p_workspace_slug text,p_store_slug text)
returns table(
  store_name text,store_slug text,workspace_name text,workspace_slug text,
  product_id uuid,variant_id uuid,product_slug text,product_title text,variant_title text,
  description text,category text,image_path text,sku text,price_minor bigint,currency text
)
language sql security invoker set search_path=''
as $fn$ select * from commerce_private.get_commerce_google_feed_records(p_workspace_slug,p_store_slug); $fn$;
revoke all on function public.get_commerce_google_feed_records(text,text) from public,anon,authenticated;
grant execute on function public.get_commerce_google_feed_records(text,text) to service_role;

commit;
