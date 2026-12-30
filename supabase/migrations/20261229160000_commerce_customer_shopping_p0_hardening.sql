begin;


-- Merchant-controlled visibility choice for unavailable products.
alter table public.commerce_stores
  add column if not exists discovery_show_unavailable boolean not null default false;

-- Return live stock quantities for every public storefront variant. The browser
-- never derives stock from a cached quantity or a second catalogue table.
-- One authoritative public stock projection for ordinary and dropshipped
-- variants. A dropship listing is buyable only while its supplier listing,
-- supplier profile and mapped supplier stock are all active/available.
create or replace function commerce_private.get_public_variant_available_quantity(
  p_workspace_id uuid,
  p_variant_id uuid
)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $public_stock$
declare
  v_reseller_quantity integer := 0;
  v_supplier_quantity integer := 0;
  v_supplier_workspace_id uuid;
  v_supplier_variant_id uuid;
  v_supplier_location_id uuid;
  v_listing_active boolean;
  v_profile_enabled boolean;
begin
  select coalesce(sum(greatest(0,il.quantity_on_hand-il.quantity_reserved)),0)::integer
  into v_reseller_quantity
  from public.commerce_inventory_levels il
  where il.workspace_id=p_workspace_id and il.variant_id=p_variant_id;

  select d.supplier_workspace_id,d.supplier_variant_id,d.supplier_location_id,
    (l.status='active'),coalesce(dp.enabled,false)
  into v_supplier_workspace_id,v_supplier_variant_id,v_supplier_location_id,
    v_listing_active,v_profile_enabled
  from public.commerce_dropship_imports d
  left join public.commerce_dropship_listings l
    on l.id=d.listing_id and l.supplier_workspace_id=d.supplier_workspace_id
  left join public.commerce_dropship_profiles dp
    on dp.workspace_id=d.supplier_workspace_id
  where d.reseller_workspace_id=p_workspace_id
    and d.reseller_variant_id=p_variant_id
  order by d.imported_at desc,d.id
  limit 1;

  if not found then
    return v_reseller_quantity;
  end if;

  if not coalesce(v_listing_active,false) or not coalesce(v_profile_enabled,false) then
    return 0;
  end if;

  select coalesce(sum(greatest(0,il.quantity_on_hand-il.quantity_reserved)),0)::integer
  into v_supplier_quantity
  from public.commerce_inventory_levels il
  where il.workspace_id=v_supplier_workspace_id
    and il.variant_id=v_supplier_variant_id
    and il.location_id=v_supplier_location_id;

  return least(v_reseller_quantity,v_supplier_quantity);
end;
$public_stock$;

revoke all on function commerce_private.get_public_variant_available_quantity(uuid,uuid)
  from public,anon,authenticated;

create or replace function commerce_private.get_public_storefront(
  p_workspace_slug text,
  p_store_slug text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $storefront$
declare
  v_workspace_id uuid;
  v_workspace_name text;
  v_currency char(3);
  v_store_id uuid;
  v_store_name text;
  v_show_unavailable boolean;
  v_result jsonb;
begin
  if p_workspace_slug is null or p_store_slug is null
    or char_length(p_workspace_slug) > 80
    or char_length(p_store_slug) > 80 then
    return null;
  end if;

  select w.id,w.name,w.default_currency,s.id,s.name,s.discovery_show_unavailable
  into v_workspace_id,v_workspace_name,v_currency,v_store_id,v_store_name,v_show_unavailable
  from public.commerce_workspaces w
  join public.commerce_stores s on s.workspace_id=w.id
  join public.commerce_sales_channels sc on sc.workspace_id=w.id
    and sc.kind='online_store' and sc.status='active'
  where w.slug=lower(p_workspace_slug)
    and s.slug=lower(p_store_slug)
    and s.status='active'
  limit 1;

  if not found then return null; end if;

  select jsonb_build_object(
    'workspace',jsonb_build_object(
      'slug',lower(p_workspace_slug),'name',v_workspace_name,'currency',v_currency
    ),
    'store',jsonb_build_object(
      'id',v_store_id,'name',v_store_name,'slug',lower(p_store_slug)
    ),
    'products',coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id',p.id,
          'title',p.title,
          'description',p.description,
          'category_id',p.category_id,
          'category',p.category,
          'tags',p.tags,
          'variants',coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'id',pv.id,
                'title',pv.title,
                'option_values',pv.option_values,
                'price_minor',pv.price_minor,
                'currency',pv.currency,
                'available_quantity',commerce_private.get_public_variant_available_quantity(pv.workspace_id,pv.id),
                'in_stock',commerce_private.get_public_variant_available_quantity(pv.workspace_id,pv.id)>0
              )
              order by pv.created_at,pv.id
            )
            from public.commerce_product_variants pv
            where pv.workspace_id=p.workspace_id
              and pv.product_id=p.id
              and pv.currency=v_currency
          ),'[]'::jsonb)
        )
        order by p.created_at desc,p.id
      )
      from public.commerce_products p
      where p.workspace_id=v_workspace_id
        and p.status='active'
        and exists (
          select 1 from public.commerce_product_variants pv
          where pv.workspace_id=p.workspace_id
            and pv.product_id=p.id
            and pv.currency=v_currency
        )
        and (
          v_show_unavailable
          or exists (
            select 1 from public.commerce_product_variants pv
            where pv.workspace_id=p.workspace_id
              and pv.product_id=p.id
              and pv.currency=v_currency
              and commerce_private.get_public_variant_available_quantity(pv.workspace_id,pv.id)>0
          )
        )
    ),'[]'::jsonb),
    'collections',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',collection.id,
        'name',collection.name,
        'slug',collection.slug,
        'description',collection.description,
        'product_ids',coalesce((
          select jsonb_agg(membership.product_id order by membership.sort_order,product.title)
          from public.commerce_product_collection_products membership
          join public.commerce_products product
            on product.id=membership.product_id and product.workspace_id=membership.workspace_id
          where membership.workspace_id=v_workspace_id
            and membership.collection_id=collection.id
            and product.status='active'
            and (
              v_show_unavailable
              or exists (
                select 1 from public.commerce_product_variants pv
                where pv.workspace_id=product.workspace_id
                  and pv.product_id=product.id
                  and pv.currency=v_currency
                  and commerce_private.get_public_variant_available_quantity(pv.workspace_id,pv.id)>0
              )
            )
        ),'[]'::jsonb)
      ) order by collection.sort_order,collection.name)
      from public.commerce_product_collections collection
      where collection.workspace_id=v_workspace_id
        and collection.is_published
        and exists (
          select 1
          from public.commerce_product_collection_products membership
          join public.commerce_products product
            on product.id=membership.product_id and product.workspace_id=membership.workspace_id
          where membership.workspace_id=v_workspace_id
            and membership.collection_id=collection.id
            and product.status='active'
            and (
              v_show_unavailable
              or exists (
                select 1 from public.commerce_product_variants pv
                where pv.workspace_id=product.workspace_id
                  and pv.product_id=product.id
                  and pv.currency=v_currency
                  and commerce_private.get_public_variant_available_quantity(pv.workspace_id,pv.id)>0
              )
            )
        )
    ),'[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$storefront$;

create or replace function commerce_private.search_commerce_discovery_filtered_by_location(
  p_query text,
  p_category text,
  p_sort text,
  p_limit integer,
  p_offset integer,
  p_city text,
  p_region text,
  p_store_key text,
  p_min_price_minor bigint,
  p_max_price_minor bigint,
  p_include_unavailable boolean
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
      coalesce(min(v.price_minor) filter (where coalesce(stock.available_units,0)>0), min(v.price_minor))::bigint as price_minor,min(v.currency)::text as currency,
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
      select commerce_private.get_public_variant_available_quantity(v.workspace_id,v.id)::bigint as available_units
    ) stock on true
    cross join query_input qi
    where p.status='active'
      and (coalesce(stock.available_units,0)>0 or (coalesce(p_include_unavailable,false) and s.discovery_show_unavailable))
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
        nullif(btrim(coalesce(p_store_key,'')),'') is null
        or (w.slug || '/' || s.slug)=left(btrim(p_store_key),160)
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
        or (
          p.category_id is not null
          and exists (
            with recursive selected_categories(workspace_id,id) as (
              select root.workspace_id,root.id
              from public.commerce_product_categories root
              where root.workspace_id=p.workspace_id and root.is_active
                and (lower(root.slug)=lower(btrim(p_category)) or lower(root.name)=lower(btrim(p_category)))
              union all
              select child.workspace_id,child.id
              from public.commerce_product_categories child
              join selected_categories parent
                on parent.workspace_id=child.workspace_id and child.parent_id=parent.id
              where child.is_active
            )
            select 1 from selected_categories selected
            where selected.workspace_id=p.workspace_id and selected.id=p.category_id
          )
        )
        or (p.category_id is null and (
          lower(coalesce(p.category,''))=lower(btrim(p_category))
          or lower(trim(both '-' from regexp_replace(lower(coalesce(p.category,'')),'[^a-z0-9]+','-','g')))=lower(btrim(p_category))
        )))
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
    having (p_min_price_minor is null or coalesce(min(v.price_minor) filter (where coalesce(stock.available_units,0)>0), min(v.price_minor)) >= p_min_price_minor)
       and (p_max_price_minor is null or coalesce(min(v.price_minor) filter (where coalesce(stock.available_units,0)>0), min(v.price_minor)) <= p_max_price_minor)
  )
  select e.product_id,e.product_slug,e.product_title,e.product_description,e.product_category,
    e.product_image_url,e.price_minor,e.currency,e.available,e.store_name,e.store_slug,
    e.workspace_name,e.workspace_slug,e.updated_at
  from eligible e
  where e.available or coalesce(p_include_unavailable,false)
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
revoke all on function commerce_private.search_commerce_discovery_filtered_by_location(text,text,text,integer,integer,text,text,text,bigint,bigint,boolean) from public,anon,authenticated;
grant execute on function commerce_private.search_commerce_discovery_filtered_by_location(text,text,text,integer,integer,text,text,text,bigint,bigint,boolean) to anon,authenticated,service_role;

create or replace function public.get_commerce_discovery_filtered_by_location(
  p_query text default null,
  p_category text default null,
  p_sort text default 'relevance',
  p_limit integer default 24,
  p_offset integer default 0,
  p_city text default null,
  p_region text default null,
  p_store_key text default null,
  p_min_price_minor bigint default null,
  p_max_price_minor bigint default null,
  p_include_unavailable boolean default false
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
language sql stable security definer set search_path=''
as $fn$
  select * from commerce_private.search_commerce_discovery_filtered_by_location(
    p_query,p_category,p_sort,p_limit,p_offset,p_city,p_region,p_store_key,
    p_min_price_minor,p_max_price_minor,p_include_unavailable
  );
$fn$;
revoke all on function public.get_commerce_discovery_filtered_by_location(text,text,text,integer,integer,text,text,text,bigint,bigint,boolean) from public,anon,authenticated;
grant execute on function public.get_commerce_discovery_filtered_by_location(text,text,text,integer,integer,text,text,text,bigint,bigint,boolean) to anon,authenticated,service_role;

create or replace function commerce_private.get_commerce_discovery_category_tree(p_limit integer default 120)
returns table (
  category_key text,
  parent_key text,
  category_slug text,
  category_name text,
  depth integer,
  product_count integer
)
language sql stable security definer set search_path=''
as $fn$
  with recursive category_nodes as (
    select c.workspace_id,c.id,c.parent_id,c.slug,c.name,
      c.slug||'::'||lower(c.name) as category_key,
      null::text as parent_key,
      0::integer as depth
    from public.commerce_product_categories c
    where c.is_active and c.parent_id is null
    union all
    select child.workspace_id,child.id,child.parent_id,child.slug,child.name,
      parent.category_key||'/'||child.slug||'::'||lower(child.name),
      parent.category_key,
      parent.depth+1
    from public.commerce_product_categories child
    join category_nodes parent
      on parent.workspace_id=child.workspace_id and child.parent_id=parent.id
    where child.is_active and parent.depth<5
  ),
  category_paths(workspace_id,ancestor_id,descendant_id) as (
    select n.workspace_id,n.id,n.id from category_nodes n
    union all
    select p.workspace_id,p.ancestor_id,n.id
    from category_paths p
    join category_nodes n
      on n.workspace_id=p.workspace_id and n.parent_id=p.descendant_id
  ),
  visible_products as (
    select distinct p.workspace_id,p.id,p.category_id
    from public.commerce_products p
    join public.commerce_stores s
      on s.workspace_id=p.workspace_id and s.status='active' and s.discovery_enabled
    join public.commerce_sales_channels ch
      on ch.workspace_id=p.workspace_id and ch.kind='online_store' and ch.status='active'
    where p.status='active'
      and (s.discovery_show_unavailable or exists (
        select 1
        from public.commerce_product_variants v
        where v.workspace_id=p.workspace_id and v.product_id=p.id
          and commerce_private.get_public_variant_available_quantity(v.workspace_id,v.id)>0
      ))
  ),
  aggregate_counts as (
    select n.category_key,n.parent_key,n.slug,n.name,n.depth,count(distinct vp.id)::integer as product_count
    from category_nodes n
    left join category_paths paths
      on paths.workspace_id=n.workspace_id and paths.ancestor_id=n.id
    left join visible_products vp
      on vp.workspace_id=n.workspace_id and vp.category_id=paths.descendant_id
    group by n.category_key,n.parent_key,n.slug,n.name,n.depth
  ),
  legacy_category_counts as (
    select
      trim(both '-' from regexp_replace(lower(min(btrim(p.category))),'[^a-z0-9]+','-','g'))||'::'||lower(min(btrim(p.category))) as category_key,
      null::text as parent_key,
      trim(both '-' from regexp_replace(lower(min(btrim(p.category))),'[^a-z0-9]+','-','g')) as slug,
      min(btrim(p.category)) as name,
      0::integer as depth,
      count(distinct p.id)::integer as product_count
    from public.commerce_products p
    join public.commerce_stores s on s.workspace_id=p.workspace_id and s.status='active' and s.discovery_enabled
    join public.commerce_sales_channels ch on ch.workspace_id=p.workspace_id and ch.kind='online_store' and ch.status='active'
    where p.status='active' and p.category_id is null and nullif(btrim(p.category),'') is not null
      and (s.discovery_show_unavailable or exists (
        select 1
        from public.commerce_product_variants v
        where v.workspace_id=p.workspace_id and v.product_id=p.id
          and commerce_private.get_public_variant_available_quantity(v.workspace_id,v.id)>0
      ))
    group by lower(btrim(p.category))
  ),
  all_category_counts as (
    select category_key,parent_key,slug,name,depth,product_count from aggregate_counts
    union all
    select category_key,parent_key,slug,name,depth,product_count from legacy_category_counts
  )
  select category_key,parent_key,slug,name,depth,sum(product_count)::integer as product_count
  from all_category_counts
  group by category_key,parent_key,slug,name,depth
  having sum(product_count)>0
  order by depth,coalesce(parent_key,''),name,category_key
  limit greatest(1,least(coalesce(p_limit,120),200));
$fn$;
revoke all on function commerce_private.get_commerce_discovery_category_tree(integer) from public,anon,authenticated;
grant execute on function commerce_private.get_commerce_discovery_category_tree(integer) to anon,authenticated,service_role;

create or replace function public.get_commerce_discovery_category_tree(p_limit integer default 120)
returns table (
  category_key text,
  parent_key text,
  category_slug text,
  category_name text,
  depth integer,
  product_count integer
)
language sql stable security definer set search_path=''
as $fn$
  select * from commerce_private.get_commerce_discovery_category_tree(p_limit);
$fn$;
revoke all on function public.get_commerce_discovery_category_tree(integer) from public,anon,authenticated;
grant execute on function public.get_commerce_discovery_category_tree(integer) to anon,authenticated,service_role;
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
          select commerce_private.get_public_variant_available_quantity(v.workspace_id,v.id)::bigint as available_units
        ) stock on true
        where v.product_id=p.id and v.workspace_id=p.workspace_id
      ),'[]'::jsonb)
    ),
    'store',jsonb_build_object('name',s.name,'slug',s.slug,'discovery_enabled',s.discovery_enabled,'discovery_show_unavailable',s.discovery_show_unavailable),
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
    and (
      s.discovery_show_unavailable
      or exists (
        select 1 from public.commerce_product_variants v
        where v.product_id=p.id and v.workspace_id=p.workspace_id
          and commerce_private.get_public_variant_available_quantity(v.workspace_id,v.id)>0
      )
    )
  limit 1;
$fn$;
revoke all on function commerce_private.get_commerce_public_product(text,text,text) from public, anon, authenticated;
grant execute on function commerce_private.get_commerce_public_product(text,text,text) to anon, authenticated, service_role;


-- Keep the delivery quote and order price bound to the exact catalogue prices
-- shown to the customer. Variant/product row locks remain held while the
-- existing atomic order routine reserves stock and snapshots order lines.
-- Server-only stock projection used before creating a courier quote.
-- The order transaction still locks inventory and remains the final authority.
create or replace function public.get_commerce_checkout_variant_availability(
  p_workspace_id uuid,
  p_variant_ids uuid[]
)
returns table(variant_id uuid,available_quantity integer)
language sql
stable
security definer
set search_path = ''
as $availability$
  select v.id,
    commerce_private.get_public_variant_available_quantity(v.workspace_id,v.id)
  from public.commerce_product_variants v
  join public.commerce_products p
    on p.id=v.product_id and p.workspace_id=v.workspace_id
  where v.workspace_id=p_workspace_id
    and v.id=any(coalesce(p_variant_ids,'{}'::uuid[]))
    and p.status='active';
$availability$;

revoke all on function public.get_commerce_checkout_variant_availability(uuid,uuid[])
  from public,anon,authenticated;
grant execute on function public.get_commerce_checkout_variant_availability(uuid,uuid[])
  to service_role;

create or replace function public.create_guest_commerce_order_with_shipping_quote(
  p_workspace_slug text,
  p_store_slug text,
  p_customer_name text,
  p_customer_email text,
  p_customer_phone text,
  p_items jsonb,
  p_idempotency_key text,
  p_rate_limit_key text,
  p_payment_provider text,
  p_payment_reference text,
  p_shipping_quote_id uuid,
  p_cart_fingerprint text,
  p_destination_fingerprint text,
  p_selected_courier_id text,
  p_selected_service_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_workspace_id uuid;
  v_existing_order boolean := false;
  v_item jsonb;
  v_expected_price numeric;
  v_current_price bigint;
begin
  select w.id
  into v_workspace_id
  from public.commerce_workspaces w
  join public.commerce_stores s on s.workspace_id = w.id
  where w.slug = lower(p_workspace_slug)
    and s.slug = lower(p_store_slug)
    and s.status = 'active'
  limit 1;

  -- An idempotent retry must return the original order even if the product's
  -- catalogue price has changed since that order was first created.
  if v_workspace_id is not null and p_idempotency_key is not null then
    -- Serialize the price check with the exact same checkout idempotency lock
    -- used by the canonical order-creation routine. This prevents two retries
    -- from both passing the pre-check before either one persists an order.
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_workspace_id::text || ':guest:' || p_idempotency_key, 0)
    );
    select exists (
      select 1
      from public.commerce_orders o
      where o.workspace_id = v_workspace_id
        and o.idempotency_key = p_idempotency_key
    ) into v_existing_order;
  end if;

  if v_workspace_id is not null and not v_existing_order then
    if p_items is null or jsonb_typeof(p_items) <> 'array'
      or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 20 then
      return jsonb_build_object('error', 'price_changed');
    end if;

    -- Lock product and variant rows in a stable order. Product publication and
    -- variant price updates then wait until the order transaction commits.
    perform pv.id
    from public.commerce_product_variants pv
    join public.commerce_products p
      on p.id = pv.product_id and p.workspace_id = pv.workspace_id
    join jsonb_array_elements(p_items) requested(value)
      on pv.id::text = requested.value->>'variant_id'
    where pv.workspace_id = v_workspace_id
    order by pv.id, p.id
    for share of pv, p;

    for v_item in
      select requested.value
      from jsonb_array_elements(p_items) requested(value)
    loop
      if jsonb_typeof(v_item) <> 'object'
        or coalesce(v_item->>'variant_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        or coalesce(v_item->>'expected_price_minor', '') !~ '^[0-9]{1,16}$' then
        return jsonb_build_object('error', 'price_changed');
      end if;

      v_expected_price := (v_item->>'expected_price_minor')::numeric;
      if v_expected_price < 0 or v_expected_price > 9007199254740991 then
        return jsonb_build_object('error', 'price_changed');
      end if;

      select pv.price_minor
      into v_current_price
      from public.commerce_product_variants pv
      join public.commerce_products p
        on p.id = pv.product_id and p.workspace_id = pv.workspace_id
      where pv.id = (v_item->>'variant_id')::uuid
        and pv.workspace_id = v_workspace_id
        and p.status = 'active';

      if not found or v_current_price::numeric <> v_expected_price then
        return jsonb_build_object('error', 'price_changed');
      end if;
    end loop;
  end if;

  return commerce_private.create_guest_commerce_order_with_shipping_quote_internal(
    p_workspace_slug,
    p_store_slug,
    p_customer_name,
    p_customer_email,
    p_customer_phone,
    p_items,
    p_idempotency_key,
    p_rate_limit_key,
    p_payment_provider,
    p_payment_reference,
    p_shipping_quote_id,
    p_cart_fingerprint,
    p_destination_fingerprint,
    p_selected_courier_id,
    p_selected_service_code
  );
end;
$fn$;

revoke all on function public.create_guest_commerce_order_with_shipping_quote(
  text,text,text,text,text,jsonb,text,text,text,text,uuid,text,text,text,text
) from public, anon, authenticated;
grant execute on function public.create_guest_commerce_order_with_shipping_quote(
  text,text,text,text,text,jsonb,text,text,text,text,uuid,text,text,text,text
) to service_role;

create or replace function commerce_private.search_commerce_discovery_stores_by_location(
  p_query text,
  p_city text,
  p_region text,
  p_limit integer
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
set pg_trgm.similarity_threshold = '0.22'
as $stores$
  select s.id,s.name,s.slug,w.name,w.slug,count(distinct p.id)::bigint,
    string_agg(distinct nullif(coalesce(c.name,p.category),''),' · ')
  from public.commerce_stores s
  join public.commerce_workspaces w on w.id=s.workspace_id
  join public.commerce_sales_channels ch on ch.workspace_id=w.id and ch.kind='online_store' and ch.status='active'
  join public.commerce_products p on p.workspace_id=w.id and p.status='active'
  join public.commerce_product_variants v on v.product_id=p.id and v.workspace_id=p.workspace_id
  left join public.commerce_product_categories c on c.id=p.category_id and c.workspace_id=p.workspace_id and c.is_active
  where s.status='active' and s.discovery_enabled
    and (
      s.discovery_show_unavailable
      or commerce_private.get_public_variant_available_quantity(v.workspace_id,v.id)>0
    )
    and (
      nullif(btrim(coalesce(p_city,'')),'') is null
      or exists (
        select 1 from public.commerce_shipping_origins origin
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
        select 1 from public.commerce_store_delivery_rates rate
        where rate.workspace_id=s.workspace_id
          and rate.store_id=s.id
          and rate.is_active
          and upper(btrim(rate.state))=upper(left(btrim(p_region),80))
      )
    )
    and (
      nullif(btrim(coalesce(p_query,'')),'') is null
      or s.name ilike '%' || left(btrim(p_query),80) || '%'
      or p.title ilike '%' || left(btrim(p_query),80) || '%'
      or coalesce(c.name,p.category,'') ilike '%' || left(btrim(p_query),80) || '%'
      or lower(s.name) OPERATOR(extensions.%) lower(left(btrim(p_query),80))
      or lower(p.title) OPERATOR(extensions.%) lower(left(btrim(p_query),80))
      or lower(coalesce(c.name,p.category,'')) OPERATOR(extensions.%) lower(left(btrim(p_query),80))
    )
  group by s.id,s.name,s.slug,w.name,w.slug
  order by
    case when nullif(btrim(coalesce(p_query,'')),'') is not null
      then greatest(
        extensions.similarity(lower(s.name),lower(left(btrim(p_query),80))),
        max(extensions.similarity(lower(p.title),lower(left(btrim(p_query),80))))
      )
    end desc nulls last,
    s.name,s.id
  limit greatest(1,least(coalesce(p_limit,24),48));
$stores$;

revoke all on function commerce_private.search_commerce_discovery_stores_by_location(text,text,text,integer)
  from public,anon,authenticated;
grant execute on function commerce_private.search_commerce_discovery_stores_by_location(text,text,text,integer)
  to anon,authenticated,service_role;

commit;
