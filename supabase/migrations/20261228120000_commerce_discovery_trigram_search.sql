-- Phase 4: indexed typo-tolerant discovery, while keeping all public eligibility
-- and the explicitly configured city/state fulfilment filters in the query.
begin;

create extension if not exists pg_trgm with schema extensions;

create index if not exists commerce_products_title_trgm_idx
  on public.commerce_products using gin (lower(title) extensions.gin_trgm_ops);
create index if not exists commerce_products_description_trgm_idx
  on public.commerce_products using gin (lower(coalesce(description,'')) extensions.gin_trgm_ops);
create index if not exists commerce_products_category_trgm_idx
  on public.commerce_products using gin (lower(coalesce(category,'')) extensions.gin_trgm_ops);
create index if not exists commerce_product_categories_name_trgm_idx
  on public.commerce_product_categories using gin (lower(name) extensions.gin_trgm_ops)
  where is_active;
create index if not exists commerce_stores_name_trgm_idx
  on public.commerce_stores using gin (lower(name) extensions.gin_trgm_ops);

create or replace function commerce_private.search_commerce_discovery_by_location(
  p_query text,
  p_category text,
  p_sort text,
  p_limit integer,
  p_offset integer,
  p_city text,
  p_region text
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
set pg_trgm.similarity_threshold='0.22'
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
          case when s.name ilike '%'||qi.q||'%' then 0.50 else 0.0 end +
          case when char_length(qi.q)>=4 then
            greatest(
              extensions.similarity(lower(p.title),lower(qi.q))*3.0,
              extensions.similarity(lower(coalesce(c.name,p.category,'')),lower(qi.q))*1.5,
              extensions.similarity(lower(coalesce(p.description,'')),lower(qi.q))*0.75,
              extensions.similarity(lower(s.name),lower(qi.q))*1.0,
              coalesce((
                select max(extensions.similarity(lower(tag),lower(qi.q)))
                from unnest(coalesce(p.tags,'{}'::text[])) tag
              ),0::real)*1.5
            )
          else 0::real end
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
      and (
        nullif(btrim(coalesce(p_city,'')),'') is null
        or exists (
          select 1
          from public.commerce_shipping_origins origin
          where origin.workspace_id=s.workspace_id
            and origin.is_active
            and lower(btrim(origin.city))=lower(left(btrim(p_city),80))
            and (
              origin.store_id=s.id
              or (
                origin.store_id is null
                and not exists (
                  select 1 from public.commerce_shipping_origins store_origin
                  where store_origin.workspace_id=s.workspace_id
                    and store_origin.store_id=s.id
                    and store_origin.is_active
                )
              )
            )
        )
      )
      and (
        nullif(btrim(coalesce(p_region,'')),'') is null
        or exists (
          select 1
          from public.commerce_store_delivery_rates rate
          where rate.workspace_id=s.workspace_id
            and rate.store_id=s.id
            and rate.is_active
            and upper(btrim(rate.state))=upper(left(btrim(p_region),80))
        )
      )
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
        or s.name ilike '%'||qi.q||'%'
        or (char_length(qi.q)>=4 and (
          lower(p.title) OPERATOR(extensions.%) lower(qi.q)
          or lower(coalesce(c.name,p.category,'')) OPERATOR(extensions.%) lower(qi.q)
          or lower(coalesce(p.description,'')) OPERATOR(extensions.%) lower(qi.q)
          or lower(s.name) OPERATOR(extensions.%) lower(qi.q)
          or exists(
            select 1 from unnest(coalesce(p.tags,'{}'::text[])) tag
            where lower(tag) OPERATOR(extensions.%) lower(qi.q)
          )
        ))
      )
    group by p.id,p.public_slug,p.title,p.description,c.name,p.category,p.tags,p.media_object_path,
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
revoke all on function commerce_private.search_commerce_discovery_by_location(text,text,text,integer,integer,text,text) from public,anon,authenticated;
grant execute on function commerce_private.search_commerce_discovery_by_location(text,text,text,integer,integer,text,text) to anon,authenticated,service_role;

create or replace function public.get_commerce_discovery_by_location(
  p_query text,p_category text,p_sort text,p_limit integer,p_offset integer,p_city text,p_region text
)
returns table (
  product_id uuid,product_slug text,product_title text,product_description text,product_category text,
  product_image_url text,price_minor bigint,currency text,available boolean,store_name text,store_slug text,
  workspace_name text,workspace_slug text,updated_at timestamptz
)
language sql
stable
security invoker
set search_path=''
as $fn$
  select * from commerce_private.search_commerce_discovery_by_location(
    p_query,p_category,p_sort,p_limit,p_offset,p_city,p_region
  );
$fn$;
revoke all on function public.get_commerce_discovery_by_location(text,text,text,integer,integer,text,text) from public;
grant execute on function public.get_commerce_discovery_by_location(text,text,text,integer,integer,text,text) to anon,authenticated;

create or replace function commerce_private.search_commerce_discovery_stores_by_location(
  p_query text,p_city text,p_region text,p_limit integer
)
returns table (
  store_id uuid,store_name text,store_slug text,workspace_name text,workspace_slug text,
  product_count bigint,categories text
)
language sql
stable
security definer
set search_path=''
set pg_trgm.similarity_threshold='0.22'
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
    and (
      nullif(btrim(coalesce(p_city,'')),'') is null
      or exists (
        select 1 from public.commerce_shipping_origins origin
        where origin.workspace_id=s.workspace_id and origin.is_active
          and lower(btrim(origin.city))=lower(left(btrim(p_city),80))
          and (origin.store_id=s.id or (
            origin.store_id is null and not exists (
              select 1 from public.commerce_shipping_origins store_origin
              where store_origin.workspace_id=s.workspace_id and store_origin.store_id=s.id and store_origin.is_active
            )
          ))
      )
    )
    and (
      nullif(btrim(coalesce(p_region,'')),'') is null
      or exists (
        select 1 from public.commerce_store_delivery_rates rate
        where rate.workspace_id=s.workspace_id and rate.store_id=s.id and rate.is_active
          and upper(btrim(rate.state))=upper(left(btrim(p_region),80))
      )
    )
    and (nullif(btrim(coalesce(p_query,'')),'') is null
      or s.name ilike '%'||left(btrim(p_query),80)||'%'
      or p.title ilike '%'||left(btrim(p_query),80)||'%'
      or coalesce(c.name,p.category,'') ilike '%'||left(btrim(p_query),80)||'%'
      or (char_length(btrim(p_query))>=4 and (
        lower(s.name) OPERATOR(extensions.%) lower(left(btrim(p_query),80))
        or lower(p.title) OPERATOR(extensions.%) lower(left(btrim(p_query),80))
        or lower(coalesce(c.name,p.category,'')) OPERATOR(extensions.%) lower(left(btrim(p_query),80))
      )))
  group by s.id,s.name,s.slug,w.name,w.slug
  order by
    case when nullif(btrim(coalesce(p_query,'')),'') is not null
      then greatest(extensions.similarity(lower(s.name),lower(left(btrim(p_query),80))),
        max(extensions.similarity(lower(p.title),lower(left(btrim(p_query),80))))) end desc nulls last,
    s.name,s.id
  limit greatest(1,least(coalesce(p_limit,24),48));
$fn$;
revoke all on function commerce_private.search_commerce_discovery_stores_by_location(text,text,text,integer) from public,anon,authenticated;
grant execute on function commerce_private.search_commerce_discovery_stores_by_location(text,text,text,integer) to anon,authenticated,service_role;

create or replace function public.get_commerce_discovery_stores_by_location(
  p_query text,p_city text,p_region text,p_limit integer
)
returns table (
  store_id uuid,store_name text,store_slug text,workspace_name text,workspace_slug text,
  product_count bigint,categories text
)
language sql
stable
security invoker
set search_path=''
as $fn$
  select * from commerce_private.search_commerce_discovery_stores_by_location(
    p_query,p_city,p_region,p_limit
  );
$fn$;
revoke all on function public.get_commerce_discovery_stores_by_location(text,text,text,integer) from public;
grant execute on function public.get_commerce_discovery_stores_by_location(text,text,text,integer) to anon,authenticated;

commit;
