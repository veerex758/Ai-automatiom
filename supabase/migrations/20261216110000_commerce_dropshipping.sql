-- Nigeria-first supplier-to-reseller dropshipping.
-- Apply only to the dedicated Commerce Supabase project. Local CI replays this migration.

create table public.commerce_dropship_profiles (
  workspace_id uuid primary key references public.commerce_workspaces(id) on delete cascade,
  public_name text not null check (char_length(btrim(public_name)) between 2 and 120),
  state text not null,
  city text not null check (char_length(btrim(city)) between 2 and 80),
  dispatch_days_min integer not null default 1 check (dispatch_days_min between 0 and 60),
  dispatch_days_max integer not null default 3 check (dispatch_days_max between dispatch_days_min and 90),
  public_notes text check (public_notes is null or char_length(public_notes) <= 1000),
  enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.commerce_dropship_listings (
  id uuid primary key default gen_random_uuid(),
  supplier_workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  product_id uuid not null,
  variant_id uuid not null,
  location_id uuid not null,
  wholesale_price_minor bigint not null check (wholesale_price_minor > 0),
  currency char(3) not null default 'NGN' check (currency = 'NGN'),
  status text not null default 'active' check (status in ('active','paused')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (product_id, supplier_workspace_id)
    references public.commerce_products(id, workspace_id) on delete cascade,
  foreign key (variant_id, supplier_workspace_id)
    references public.commerce_product_variants(id, workspace_id) on delete cascade,
  foreign key (location_id, supplier_workspace_id)
    references public.commerce_inventory_locations(id, workspace_id) on delete restrict,
  unique (id, supplier_workspace_id),
  unique (supplier_workspace_id, variant_id)
);

create table public.commerce_dropship_imports (
  id uuid primary key default gen_random_uuid(),
  reseller_workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  supplier_workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
  listing_id uuid not null,
  supplier_variant_id uuid not null,
  supplier_location_id uuid not null,
  reseller_product_id uuid not null,
  reseller_variant_id uuid not null,
  reseller_location_id uuid not null,
  wholesale_unit_price_minor bigint not null check (wholesale_unit_price_minor > 0),
  currency char(3) not null default 'NGN' check (currency = 'NGN'),
  imported_at timestamptz not null default now(),
  foreign key (listing_id, supplier_workspace_id)
    references public.commerce_dropship_listings(id, supplier_workspace_id) on delete restrict,
  foreign key (supplier_variant_id, supplier_workspace_id)
    references public.commerce_product_variants(id, workspace_id) on delete restrict,
  foreign key (supplier_location_id, supplier_workspace_id)
    references public.commerce_inventory_locations(id, workspace_id) on delete restrict,
  foreign key (reseller_product_id, reseller_workspace_id)
    references public.commerce_products(id, workspace_id) on delete cascade,
  foreign key (reseller_variant_id, reseller_workspace_id)
    references public.commerce_product_variants(id, workspace_id) on delete cascade,
  foreign key (reseller_location_id, reseller_workspace_id)
    references public.commerce_inventory_locations(id, workspace_id) on delete restrict,
  unique (id, reseller_workspace_id),
  unique (reseller_workspace_id, reseller_variant_id),
  unique (reseller_workspace_id, listing_id),
  check (reseller_workspace_id <> supplier_workspace_id)
);

create table public.commerce_dropship_fulfilments (
  id uuid primary key default gen_random_uuid(),
  supplier_workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
  reseller_workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
  import_id uuid not null,
  listing_id uuid not null,
  order_id uuid not null,
  order_item_id uuid not null,
  order_number text not null,
  product_title text not null,
  quantity integer not null check (quantity between 1 and 100),
  wholesale_unit_price_minor bigint not null check (wholesale_unit_price_minor > 0),
  currency char(3) not null default 'NGN' check (currency = 'NGN'),
  status text not null default 'awaiting_payment'
    check (status in ('awaiting_payment','awaiting_supplier','accepted','packed','shipped','delivered','cancelled')),
  carrier text check (carrier is null or char_length(btrim(carrier)) between 2 and 80),
  tracking_reference text check (tracking_reference is null or char_length(btrim(tracking_reference)) between 2 and 120),
  supplier_note text check (supplier_note is null or char_length(supplier_note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  accepted_at timestamptz,
  shipped_at timestamptz,
  delivered_at timestamptz,
  foreign key (import_id, reseller_workspace_id)
    references public.commerce_dropship_imports(id, reseller_workspace_id) on delete restrict,
  foreign key (listing_id, supplier_workspace_id)
    references public.commerce_dropship_listings(id, supplier_workspace_id) on delete restrict,
  foreign key (order_id, reseller_workspace_id)
    references public.commerce_orders(id, workspace_id) on delete cascade,
  foreign key (order_item_id, reseller_workspace_id)
    references public.commerce_order_items(id, workspace_id) on delete cascade,
  unique (order_item_id),
  check (supplier_workspace_id <> reseller_workspace_id)
);

create index commerce_dropship_listings_supplier_status_idx
  on public.commerce_dropship_listings(supplier_workspace_id, status, created_at desc);
create index commerce_dropship_imports_reseller_idx
  on public.commerce_dropship_imports(reseller_workspace_id, imported_at desc);
create index commerce_dropship_fulfilments_supplier_status_idx
  on public.commerce_dropship_fulfilments(supplier_workspace_id, status, created_at desc);
create index commerce_dropship_fulfilments_reseller_idx
  on public.commerce_dropship_fulfilments(reseller_workspace_id, created_at desc);

alter table public.commerce_dropship_profiles enable row level security;
alter table public.commerce_dropship_listings enable row level security;
alter table public.commerce_dropship_imports enable row level security;
alter table public.commerce_dropship_fulfilments enable row level security;

revoke all on public.commerce_dropship_profiles from public, anon, authenticated;
revoke all on public.commerce_dropship_listings from public, anon, authenticated;
revoke all on public.commerce_dropship_imports from public, anon, authenticated;
revoke all on public.commerce_dropship_fulfilments from public, anon, authenticated;
grant select on public.commerce_dropship_profiles to authenticated;
grant select on public.commerce_dropship_listings to authenticated;
grant select on public.commerce_dropship_imports to authenticated;
grant select on public.commerce_dropship_fulfilments to authenticated;

create policy "supplier operators read dropship profile"
  on public.commerce_dropship_profiles for select to authenticated
  using ((select commerce_private.has_workspace_role(workspace_id, array['owner','admin','manager']::text[])));

create policy "supplier operators read dropship listings"
  on public.commerce_dropship_listings for select to authenticated
  using ((select commerce_private.has_workspace_role(supplier_workspace_id, array['owner','admin','manager']::text[])));

create policy "reseller operators read their dropship imports"
  on public.commerce_dropship_imports for select to authenticated
  using ((select commerce_private.has_workspace_role(reseller_workspace_id, array['owner','admin','manager']::text[])));

create policy "assigned supplier and reseller operators read fulfilments"
  on public.commerce_dropship_fulfilments for select to authenticated
  using (
    (select commerce_private.has_workspace_role(supplier_workspace_id, array['owner','admin','manager']::text[]))
    or
    (select commerce_private.has_workspace_role(reseller_workspace_id, array['owner','admin','manager']::text[]))
  );

create or replace function commerce_private.save_dropship_profile_internal(
  p_workspace_id uuid,
  p_public_name text,
  p_state text,
  p_city text,
  p_dispatch_days_min integer,
  p_dispatch_days_max integer,
  p_public_notes text,
  p_enabled boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_state text := upper(btrim(coalesce(p_state,'')));
begin
  if (select auth.uid()) is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']::text[]) then
    raise exception 'Only workspace operators can manage a supplier profile' using errcode = '42501';
  end if;

  if p_public_name is null or char_length(btrim(p_public_name)) not between 2 and 120
    or p_city is null or char_length(btrim(p_city)) not between 2 and 80
    or p_dispatch_days_min is null or p_dispatch_days_min not between 0 and 60
    or p_dispatch_days_max is null or p_dispatch_days_max not between p_dispatch_days_min and 90
    or (p_public_notes is not null and char_length(p_public_notes) > 1000)
    or v_state not in (
      'ABIA','ADAMAWA','AKWA IBOM','ANAMBRA','BAUCHI','BAYELSA','BENUE','BORNO',
      'CROSS RIVER','DELTA','EBONYI','EDO','EKITI','ENUGU','GOMBE','IMO','JIGAWA',
      'KADUNA','KANO','KATSINA','KEBBI','KOGI','KWARA','LAGOS','NASARAWA','NIGER',
      'OGUN','ONDO','OSUN','OYO','PLATEAU','RIVERS','SOKOTO','TARABA','YOBE','ZAMFARA',
      'FCT','FEDERAL CAPITAL TERRITORY'
    ) then
    raise exception 'Enter a valid Nigerian state or FCT and delivery dispatch window' using errcode = '22023';
  end if;

  insert into public.commerce_dropship_profiles(
    workspace_id, public_name, state, city, dispatch_days_min, dispatch_days_max, public_notes, enabled
  )
  values (
    p_workspace_id, btrim(p_public_name),
    case when v_state = 'FEDERAL CAPITAL TERRITORY' then 'FCT' else v_state end,
    btrim(p_city), p_dispatch_days_min, p_dispatch_days_max,
    nullif(btrim(coalesce(p_public_notes,'')),''), coalesce(p_enabled,false)
  )
  on conflict (workspace_id) do update
    set public_name = excluded.public_name,
        state = excluded.state,
        city = excluded.city,
        dispatch_days_min = excluded.dispatch_days_min,
        dispatch_days_max = excluded.dispatch_days_max,
        public_notes = excluded.public_notes,
        enabled = excluded.enabled,
        updated_at = now();

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, metadata)
  values (p_workspace_id, (select auth.uid()), 'dropship.profile_saved', 'dropship_profile',
    jsonb_build_object('state', case when v_state = 'FEDERAL CAPITAL TERRITORY' then 'FCT' else v_state end, 'enabled', coalesce(p_enabled,false)));

  return true;
end;
$$;
revoke all on function commerce_private.save_dropship_profile_internal(uuid,text,text,text,integer,integer,text,boolean) from public, anon;
grant execute on function commerce_private.save_dropship_profile_internal(uuid,text,text,text,integer,integer,text,boolean) to authenticated;

create or replace function public.save_commerce_dropship_profile(
  p_workspace_id uuid,
  p_public_name text,
  p_state text,
  p_city text,
  p_dispatch_days_min integer,
  p_dispatch_days_max integer,
  p_public_notes text,
  p_enabled boolean
)
returns boolean language sql set search_path = ''
as $$
  select commerce_private.save_dropship_profile_internal(
    p_workspace_id,p_public_name,p_state,p_city,p_dispatch_days_min,p_dispatch_days_max,p_public_notes,p_enabled
  );
$$;
revoke all on function public.save_commerce_dropship_profile(uuid,text,text,text,integer,integer,text,boolean) from public, anon;
grant execute on function public.save_commerce_dropship_profile(uuid,text,text,text,integer,integer,text,boolean) to authenticated;

create or replace function commerce_private.publish_dropship_listing_internal(
  p_workspace_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_location_id uuid,
  p_wholesale_price_minor bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing_id uuid;
  v_available integer;
  v_currency char(3);
begin
  if (select auth.uid()) is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']::text[]) then
    raise exception 'Only workspace operators can publish supplier products' using errcode = '42501';
  end if;
  if p_wholesale_price_minor is null or p_wholesale_price_minor <= 0 then
    raise exception 'Wholesale price must be greater than zero' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.commerce_dropship_profiles dp
    where dp.workspace_id = p_workspace_id and dp.enabled
  ) then
    raise exception 'Enable your supplier profile before publishing products' using errcode = '23514';
  end if;

  select il.quantity_on_hand - il.quantity_reserved, pv.currency
    into v_available, v_currency
  from public.commerce_products p
  join public.commerce_product_variants pv
    on pv.product_id = p.id and pv.workspace_id = p.workspace_id
  join public.commerce_inventory_levels il
    on il.workspace_id = pv.workspace_id and il.variant_id = pv.id
  where p.id = p_product_id and p.workspace_id = p_workspace_id
    and p.status = 'active'
    and pv.id = p_variant_id
    and il.location_id = p_location_id
    and not exists (
      select 1 from public.commerce_dropship_imports imported
      where imported.reseller_workspace_id = p_workspace_id
        and imported.reseller_variant_id = pv.id
    )
  for update of il;

  if not found or v_available < 1 or v_currency <> 'NGN' then
    raise exception 'Choose an active NGN product variant with available stock' using errcode = '23514';
  end if;

  insert into public.commerce_dropship_listings(
    supplier_workspace_id, product_id, variant_id, location_id, wholesale_price_minor, currency, status
  )
  values (p_workspace_id,p_product_id,p_variant_id,p_location_id,p_wholesale_price_minor,'NGN','active')
  on conflict (supplier_workspace_id, variant_id) do update
    set product_id = excluded.product_id,
        location_id = excluded.location_id,
        wholesale_price_minor = excluded.wholesale_price_minor,
        status = 'active',
        updated_at = now()
  returning id into v_listing_id;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, (select auth.uid()), 'dropship.listing_published', 'dropship_listing', v_listing_id,
    jsonb_build_object('variant_id',p_variant_id,'wholesale_price_minor',p_wholesale_price_minor));

  return v_listing_id;
end;
$$;
revoke all on function commerce_private.publish_dropship_listing_internal(uuid,uuid,uuid,uuid,bigint) from public, anon;
grant execute on function commerce_private.publish_dropship_listing_internal(uuid,uuid,uuid,uuid,bigint) to authenticated;

create or replace function public.publish_commerce_dropship_listing(
  p_workspace_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_location_id uuid,
  p_wholesale_price_minor bigint
)
returns uuid language sql set search_path = ''
as $$
  select commerce_private.publish_dropship_listing_internal(
    p_workspace_id,p_product_id,p_variant_id,p_location_id,p_wholesale_price_minor
  );
$$;
revoke all on function public.publish_commerce_dropship_listing(uuid,uuid,uuid,uuid,bigint) from public, anon;
grant execute on function public.publish_commerce_dropship_listing(uuid,uuid,uuid,uuid,bigint) to authenticated;

create or replace function commerce_private.get_dropship_catalog_internal(
  p_search text,
  p_state text
)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'listing_id', l.id,
      'supplier_business_id', w.public_id,
      'supplier_name', dp.public_name,
      'state', dp.state,
      'city', dp.city,
      'dispatch_days_min', dp.dispatch_days_min,
      'dispatch_days_max', dp.dispatch_days_max,
      'supplier_notes', dp.public_notes,
      'product_title', p.title,
      'description', p.description,
      'variant_title', pv.title,
      'wholesale_price_minor', l.wholesale_price_minor,
      'currency', l.currency,
      'available_quantity', greatest(0, il.quantity_on_hand - il.quantity_reserved)
    ) order by dp.state, dp.city, p.title
  ), '[]'::jsonb)
  from public.commerce_dropship_listings l
  join public.commerce_dropship_profiles dp
    on dp.workspace_id = l.supplier_workspace_id and dp.enabled
  join public.commerce_workspaces w on w.id = l.supplier_workspace_id
  join public.commerce_products p
    on p.id = l.product_id and p.workspace_id = l.supplier_workspace_id and p.status = 'active'
  join public.commerce_product_variants pv
    on pv.id = l.variant_id and pv.workspace_id = l.supplier_workspace_id and pv.currency = 'NGN'
  join public.commerce_inventory_levels il
    on il.workspace_id = l.supplier_workspace_id
    and il.variant_id = l.variant_id
    and il.location_id = l.location_id
    and il.quantity_on_hand > il.quantity_reserved
  where l.status = 'active'
    and (nullif(btrim(coalesce(p_state,'')),'') is null
      or upper(btrim(p_state)) in (upper(dp.state), case when upper(btrim(p_state)) = 'FEDERAL CAPITAL TERRITORY' then 'FCT' else upper(btrim(p_state)) end))
    and (nullif(btrim(coalesce(p_search,'')),'') is null
      or p.title ilike '%' || left(btrim(p_search),80) || '%'
      or coalesce(p.description,'') ilike '%' || left(btrim(p_search),80) || '%'
      or dp.public_name ilike '%' || left(btrim(p_search),80) || '%');
$$;
revoke all on function commerce_private.get_dropship_catalog_internal(text,text) from public, anon, authenticated;
grant execute on function commerce_private.get_dropship_catalog_internal(text,text) to anon, authenticated;

create or replace function public.get_commerce_dropship_catalog(
  p_search text default null,
  p_state text default null
)
returns jsonb language sql stable set search_path = ''
as $$
  select commerce_private.get_dropship_catalog_internal(p_search,p_state);
$$;
revoke all on function public.get_commerce_dropship_catalog(text,text) from public;
grant execute on function public.get_commerce_dropship_catalog(text,text) to anon, authenticated;

create or replace function commerce_private.import_dropship_listing_internal(
  p_reseller_workspace_id uuid,
  p_listing_id uuid,
  p_reseller_location_id uuid,
  p_retail_price_minor bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing record;
  v_product_id uuid;
  v_variant_id uuid;
  v_import_id uuid;
  v_local_sku text;
  v_available integer;
begin
  if (select auth.uid()) is null
    or not commerce_private.has_workspace_role(p_reseller_workspace_id, array['owner','admin','manager']::text[]) then
    raise exception 'Only reseller workspace operators can import supplier products' using errcode = '42501';
  end if;

  if p_retail_price_minor is null or p_retail_price_minor <= 0 then
    raise exception 'Enter a valid retail price in naira' using errcode = '22023';
  end if;

  select
    l.id as listing_id,
    l.supplier_workspace_id,
    l.product_id,
    l.variant_id,
    l.location_id,
    l.wholesale_price_minor,
    l.currency,
    p.title as product_title,
    p.description,
    pv.title as variant_title,
    pv.sku as supplier_sku,
    il.quantity_on_hand,
    il.quantity_reserved
  into v_listing
  from public.commerce_dropship_listings l
  join public.commerce_dropship_profiles dp
    on dp.workspace_id = l.supplier_workspace_id and dp.enabled
  join public.commerce_products p
    on p.id = l.product_id and p.workspace_id = l.supplier_workspace_id and p.status = 'active'
  join public.commerce_product_variants pv
    on pv.id = l.variant_id and pv.workspace_id = l.supplier_workspace_id
  join public.commerce_inventory_levels il
    on il.workspace_id = l.supplier_workspace_id
    and il.variant_id = l.variant_id
    and il.location_id = l.location_id
  where l.id = p_listing_id and l.status = 'active'
  for update of l, il;

  if not found then
    raise exception 'This supplier listing is no longer available' using errcode = 'P0002';
  end if;
  if v_listing.supplier_workspace_id = p_reseller_workspace_id then
    raise exception 'A business cannot dropship its own products to itself' using errcode = '22023';
  end if;
  if v_listing.currency <> 'NGN' or p_retail_price_minor <= v_listing.wholesale_price_minor then
    raise exception 'Retail price must be in NGN and higher than the supplier cost' using errcode = '22023';
  end if;

  v_available := v_listing.quantity_on_hand - v_listing.quantity_reserved;
  if v_available < 1 then
    raise exception 'The supplier is out of stock' using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.commerce_inventory_locations loc
    where loc.id = p_reseller_location_id and loc.workspace_id = p_reseller_workspace_id
  ) then
    raise exception 'Choose one of your own inventory locations' using errcode = '23503';
  end if;

  v_local_sku := 'DS-' || upper(substr(replace(gen_random_uuid()::text,'-',''),1,20));

  insert into public.commerce_products(workspace_id,title,description,status)
  values (
    p_reseller_workspace_id,
    v_listing.product_title,
    v_listing.description,
    'active'
  )
  returning id into v_product_id;

  insert into public.commerce_product_variants(
    workspace_id,product_id,sku,title,price_minor,currency
  )
  values (
    p_reseller_workspace_id,v_product_id,v_local_sku,v_listing.variant_title,p_retail_price_minor,'NGN'
  )
  returning id into v_variant_id;

  insert into public.commerce_dropship_imports(
    reseller_workspace_id,supplier_workspace_id,listing_id,
    supplier_variant_id,supplier_location_id,
    reseller_product_id,reseller_variant_id,reseller_location_id,
    wholesale_unit_price_minor,currency
  )
  values (
    p_reseller_workspace_id,v_listing.supplier_workspace_id,v_listing.listing_id,
    v_listing.variant_id,v_listing.location_id,
    v_product_id,v_variant_id,p_reseller_location_id,
    v_listing.wholesale_price_minor,'NGN'
  )
  returning id into v_import_id;

  -- Local stock is only a storefront availability mirror. The source supplier
  -- inventory row is locked again by the reservation trigger at checkout.
  insert into public.commerce_inventory_levels(
    workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved
  )
  values (
    p_reseller_workspace_id,v_variant_id,p_reseller_location_id,v_available,0
  );

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (
    p_reseller_workspace_id,(select auth.uid()),'dropship.product_imported','product',v_product_id,
    jsonb_build_object(
      'supplier_business_id',(select public_id from public.commerce_workspaces where id=v_listing.supplier_workspace_id),
      'listing_id',v_listing.listing_id,
      'import_id',v_import_id,
      'wholesale_price_minor',v_listing.wholesale_price_minor,
      'retail_price_minor',p_retail_price_minor,
      'gross_margin_minor',p_retail_price_minor-v_listing.wholesale_price_minor
    )
  );

  return v_product_id;
end;
$$;
revoke all on function commerce_private.import_dropship_listing_internal(uuid,uuid,uuid,bigint) from public, anon;
grant execute on function commerce_private.import_dropship_listing_internal(uuid,uuid,uuid,bigint) to authenticated;

create or replace function public.import_commerce_dropship_listing(
  p_reseller_workspace_id uuid,
  p_listing_id uuid,
  p_reseller_location_id uuid,
  p_retail_price_minor bigint
)
returns uuid language sql set search_path = ''
as $$
  select commerce_private.import_dropship_listing_internal(
    p_reseller_workspace_id,p_listing_id,p_reseller_location_id,p_retail_price_minor
  );
$$;
revoke all on function public.import_commerce_dropship_listing(uuid,uuid,uuid,bigint) from public, anon;
grant execute on function public.import_commerce_dropship_listing(uuid,uuid,uuid,bigint) to authenticated;

-- Imported variants cannot have their mirrored quantity altered through normal
-- inventory adjustments. Only order reservation/release/fulfilment deltas are valid.
create or replace function commerce_private.guard_dropship_inventory_mirror()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_import record;
  v_source_on_hand integer;
  v_source_reserved integer;
  v_hand_delta integer := new.quantity_on_hand - old.quantity_on_hand;
  v_reserved_delta integer := new.quantity_reserved - old.quantity_reserved;
begin
  if coalesce(current_setting('commerce.dropship.mirror_sync', true), 'off') = 'on' then
    return new;
  end if;

  select d.supplier_workspace_id, d.supplier_variant_id, d.supplier_location_id
    into v_import
  from public.commerce_dropship_imports d
  where d.reseller_workspace_id = new.workspace_id
    and d.reseller_variant_id = new.variant_id
    and d.reseller_location_id = new.location_id;

  if not found then return new; end if;

  if v_hand_delta <> 0 and not (v_hand_delta < 0 and v_hand_delta = v_reserved_delta) then
    raise exception 'Dropship inventory is controlled by the supplier; manual stock edits are disabled' using errcode = '42501';
  end if;

  if v_reserved_delta <> 0 and v_hand_delta <> 0 and v_hand_delta <> v_reserved_delta then
    raise exception 'Invalid dropship stock movement' using errcode = '23514';
  end if;

  -- A local mirror represents shared source availability plus this reseller's
  -- own reservations. Compute the new mirror value before the AFTER trigger
  -- reserves/releases the source row, avoiding a second update to this tuple.
  select il.quantity_on_hand, il.quantity_reserved
    into v_source_on_hand, v_source_reserved
  from public.commerce_inventory_levels il
  where il.workspace_id = v_import.supplier_workspace_id
    and il.variant_id = v_import.supplier_variant_id
    and il.location_id = v_import.supplier_location_id
  for update;

  if not found then
    raise exception 'The supplier stock location no longer exists' using errcode = '23503';
  end if;

  new.quantity_on_hand := greatest(
    new.quantity_reserved,
    (v_source_on_hand + v_hand_delta)
      - (v_source_reserved + v_reserved_delta)
      + new.quantity_reserved
  );

  return new;
end;
$$;
revoke all on function commerce_private.guard_dropship_inventory_mirror() from public, anon, authenticated;

create trigger commerce_guard_dropship_inventory_mirror
  before update of quantity_on_hand, quantity_reserved
  on public.commerce_inventory_levels
  for each row execute function commerce_private.guard_dropship_inventory_mirror();

create or replace function commerce_private.apply_dropship_source_inventory_delta()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_import record;
  v_reserved_delta integer := new.quantity_reserved - old.quantity_reserved;
  v_hand_delta integer := new.quantity_on_hand - old.quantity_on_hand;
  v_updated integer;
  v_previous_mirror text := current_setting('commerce.dropship.current_mirror', true);
begin
  if coalesce(current_setting('commerce.dropship.mirror_sync', true), 'off') = 'on' then
    return new;
  end if;

  select d.supplier_workspace_id, d.supplier_variant_id, d.supplier_location_id, d.listing_id
  into v_import
  from public.commerce_dropship_imports d
  where d.reseller_workspace_id = new.workspace_id
    and d.reseller_variant_id = new.variant_id
    and d.reseller_location_id = new.location_id;

  if not found then return new; end if;
  if v_reserved_delta = 0 and v_hand_delta = 0 then return new; end if;

  if v_hand_delta <> 0 and not (v_hand_delta < 0 and v_hand_delta = v_reserved_delta) then
    raise exception 'Invalid dropship fulfilment stock movement' using errcode = '23514';
  end if;

  if v_reserved_delta > 0 and not exists (
    select 1
    from public.commerce_dropship_listings l
    join public.commerce_dropship_profiles dp on dp.workspace_id = l.supplier_workspace_id and dp.enabled
    where l.id = v_import.listing_id
      and l.supplier_workspace_id = v_import.supplier_workspace_id
      and l.status = 'active'
  ) then
    raise exception 'The supplier has paused this dropship listing' using errcode = '23514';
  end if;

  perform set_config(
    'commerce.dropship.current_mirror',
    new.workspace_id::text || ':' || new.variant_id::text || ':' || new.location_id::text,
    true
  );

  update public.commerce_inventory_levels il
  set quantity_on_hand = il.quantity_on_hand + v_hand_delta,
      quantity_reserved = il.quantity_reserved + v_reserved_delta,
      updated_at = now()
  where il.workspace_id = v_import.supplier_workspace_id
    and il.variant_id = v_import.supplier_variant_id
    and il.location_id = v_import.supplier_location_id
    and il.quantity_on_hand + v_hand_delta >= 0
    and il.quantity_reserved + v_reserved_delta >= 0
    and il.quantity_reserved + v_reserved_delta <= il.quantity_on_hand + v_hand_delta
    and (v_reserved_delta <= 0 or il.quantity_on_hand - il.quantity_reserved >= v_reserved_delta);

  get diagnostics v_updated = row_count;
  if v_updated <> 1 then
    perform set_config('commerce.dropship.current_mirror', coalesce(v_previous_mirror, 'off'), true);
    raise exception 'Supplier stock is no longer available for this order' using errcode = '23514';
  end if;

  perform set_config('commerce.dropship.current_mirror', coalesce(v_previous_mirror, 'off'), true);
  return new;
end;
$$;
revoke all on function commerce_private.apply_dropship_source_inventory_delta() from public, anon, authenticated;

create trigger commerce_apply_dropship_source_inventory_delta
  after update of quantity_on_hand, quantity_reserved
  on public.commerce_inventory_levels
  for each row execute function commerce_private.apply_dropship_source_inventory_delta();

create or replace function commerce_private.create_dropship_fulfilment_for_order_item()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_import record;
  v_payment_status text;
  v_order_number text;
begin
  select d.id, d.supplier_workspace_id, d.listing_id, d.wholesale_unit_price_minor, d.currency
  into v_import
  from public.commerce_dropship_imports d
  where d.reseller_workspace_id = new.workspace_id
    and d.reseller_variant_id = new.variant_id;

  if not found then return new; end if;

  select o.payment_status, o.order_number
    into v_payment_status, v_order_number
  from public.commerce_orders o
  where o.id = new.order_id and o.workspace_id = new.workspace_id;

  insert into public.commerce_dropship_fulfilments(
    supplier_workspace_id,reseller_workspace_id,import_id,listing_id,
    order_id,order_item_id,order_number,product_title,quantity,
    wholesale_unit_price_minor,currency,status
  )
  values (
    v_import.supplier_workspace_id,new.workspace_id,v_import.id,v_import.listing_id,
    new.order_id,new.id,v_order_number,new.title_snapshot,new.quantity,
    v_import.wholesale_unit_price_minor,v_import.currency,
    case when v_payment_status = 'paid' then 'awaiting_supplier' else 'awaiting_payment' end
  )
  on conflict (order_item_id) do nothing;

  return new;
end;
$$;
revoke all on function commerce_private.create_dropship_fulfilment_for_order_item() from public, anon, authenticated;

create trigger commerce_create_dropship_fulfilment_for_order_item
  after insert on public.commerce_order_items
  for each row execute function commerce_private.create_dropship_fulfilment_for_order_item();

create or replace function commerce_private.advance_dropship_fulfilment_after_payment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.payment_status = 'paid' and old.payment_status is distinct from new.payment_status then
    update public.commerce_dropship_fulfilments
    set status = 'awaiting_supplier', updated_at = now()
    where order_id = new.id
      and reseller_workspace_id = new.workspace_id
      and status = 'awaiting_payment';
  elsif new.status = 'cancelled' and old.status is distinct from new.status then
    update public.commerce_dropship_fulfilments
    set status = 'cancelled', updated_at = now()
    where order_id = new.id
      and reseller_workspace_id = new.workspace_id
      and status in ('awaiting_payment','awaiting_supplier');
  end if;
  return new;
end;
$$;
revoke all on function commerce_private.advance_dropship_fulfilment_after_payment() from public, anon, authenticated;

create trigger commerce_advance_dropship_fulfilment_after_order_update
  after update of payment_status, status on public.commerce_orders
  for each row execute function commerce_private.advance_dropship_fulfilment_after_payment();

create or replace function commerce_private.guard_reseller_order_fulfilment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'fulfilled' and old.status is distinct from new.status and exists (
    select 1
    from public.commerce_order_items oi
    join public.commerce_dropship_imports d
      on d.reseller_workspace_id = oi.workspace_id
      and d.reseller_variant_id = oi.variant_id
    left join public.commerce_dropship_fulfilments f
      on f.order_item_id = oi.id
    where oi.order_id = new.id and oi.workspace_id = new.workspace_id
      and (f.id is null or f.status <> 'delivered')
  ) then
    raise exception 'The supplier must mark every dropship item delivered before this order can be fulfilled' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function commerce_private.guard_reseller_order_fulfilment() from public, anon, authenticated;

create trigger commerce_guard_reseller_order_fulfilment
  before update of status on public.commerce_orders
  for each row execute function commerce_private.guard_reseller_order_fulfilment();

create or replace function commerce_private.update_dropship_fulfilment_internal(
  p_supplier_workspace_id uuid,
  p_fulfilment_id uuid,
  p_new_status text,
  p_carrier text,
  p_tracking_reference text,
  p_supplier_note text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current_status text;
  v_reseller_workspace_id uuid;
begin
  if (select auth.uid()) is null
    or not commerce_private.has_workspace_role(p_supplier_workspace_id, array['owner','admin','manager']::text[]) then
    raise exception 'Only supplier operators can update fulfilment' using errcode = '42501';
  end if;

  if p_new_status not in ('accepted','packed','shipped','delivered') then
    raise exception 'Invalid supplier fulfilment status' using errcode = '22023';
  end if;

  select f.status, f.reseller_workspace_id
    into v_current_status, v_reseller_workspace_id
  from public.commerce_dropship_fulfilments f
  where f.id = p_fulfilment_id and f.supplier_workspace_id = p_supplier_workspace_id
  for update;

  if not found then
    raise exception 'Supplier fulfilment task was not found' using errcode = 'P0002';
  end if;

  if not (
    (v_current_status = 'awaiting_supplier' and p_new_status = 'accepted')
    or (v_current_status = 'accepted' and p_new_status = 'packed')
    or (v_current_status = 'packed' and p_new_status = 'shipped')
    or (v_current_status = 'shipped' and p_new_status = 'delivered')
  ) then
    raise exception 'This fulfilment status transition is not allowed' using errcode = '22023';
  end if;

  if p_new_status = 'shipped'
    and (nullif(btrim(coalesce(p_carrier,'')),'') is null
      or nullif(btrim(coalesce(p_tracking_reference,'')),'') is null) then
    raise exception 'Carrier and tracking reference are required before dispatch' using errcode = '22023';
  end if;

  if p_carrier is not null and char_length(btrim(p_carrier)) > 80 then
    raise exception 'Carrier name is too long' using errcode = '22023';
  end if;
  if p_tracking_reference is not null and char_length(btrim(p_tracking_reference)) > 120 then
    raise exception 'Tracking reference is too long' using errcode = '22023';
  end if;
  if p_supplier_note is not null and char_length(p_supplier_note) > 1000 then
    raise exception 'Supplier note is too long' using errcode = '22023';
  end if;

  update public.commerce_dropship_fulfilments f
  set status = p_new_status,
      carrier = coalesce(nullif(btrim(coalesce(p_carrier,'')),''),f.carrier),
      tracking_reference = coalesce(nullif(btrim(coalesce(p_tracking_reference,'')),''),f.tracking_reference),
      supplier_note = coalesce(nullif(btrim(coalesce(p_supplier_note,'')),''),f.supplier_note),
      accepted_at = case when p_new_status = 'accepted' then now() else f.accepted_at end,
      shipped_at = case when p_new_status = 'shipped' then now() else f.shipped_at end,
      delivered_at = case when p_new_status = 'delivered' then now() else f.delivered_at end,
      updated_at = now()
  where f.id = p_fulfilment_id and f.supplier_workspace_id = p_supplier_workspace_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (
    p_supplier_workspace_id,(select auth.uid()),'dropship.fulfilment_' || p_new_status,
    'dropship_fulfilment',p_fulfilment_id,
    jsonb_build_object('reseller_workspace_id',v_reseller_workspace_id,'status',p_new_status)
  );

  return true;
end;
$$;
revoke all on function commerce_private.update_dropship_fulfilment_internal(uuid,uuid,text,text,text,text) from public, anon;
grant execute on function commerce_private.update_dropship_fulfilment_internal(uuid,uuid,text,text,text,text) to authenticated;

create or replace function public.update_commerce_dropship_fulfilment(
  p_supplier_workspace_id uuid,
  p_fulfilment_id uuid,
  p_new_status text,
  p_carrier text default null,
  p_tracking_reference text default null,
  p_supplier_note text default null
)
returns boolean language sql set search_path = ''
as $$
  select commerce_private.update_dropship_fulfilment_internal(
    p_supplier_workspace_id,p_fulfilment_id,p_new_status,p_carrier,p_tracking_reference,p_supplier_note
  );
$$;
revoke all on function public.update_commerce_dropship_fulfilment(uuid,uuid,text,text,text,text) from public, anon;
grant execute on function public.update_commerce_dropship_fulfilment(uuid,uuid,text,text,text,text) to authenticated;

create or replace function commerce_private.can_read_dropship_order_address(
  p_reseller_workspace_id uuid,
  p_order_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.commerce_dropship_fulfilments f
    where f.reseller_workspace_id = p_reseller_workspace_id
      and f.order_id = p_order_id
      and f.status in ('awaiting_supplier','accepted','packed','shipped','delivered')
      and commerce_private.has_workspace_role(
        f.supplier_workspace_id,
        array['owner','admin','manager']::text[]
      )
  );
$$;
revoke all on function commerce_private.can_read_dropship_order_address(uuid,uuid) from public, anon;
grant execute on function commerce_private.can_read_dropship_order_address(uuid,uuid) to authenticated;

create policy "assigned supplier operators read dropship delivery addresses"
  on public.commerce_order_addresses
  for select to authenticated
  using (commerce_private.can_read_dropship_order_address(workspace_id,order_id));

-- Extend the curated public store catalogue to use supplier stock as the authority
-- for imported reseller variants. The source-stock trigger remains the final
-- transactional guard if a catalogue response becomes stale between browse and checkout.
create or replace function commerce_private.get_public_storefront(
  p_workspace_slug text,
  p_store_slug text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_workspace_id uuid;
  v_workspace_name text;
  v_currency char(3);
  v_store_id uuid;
  v_store_name text;
  v_result jsonb;
begin
  if p_workspace_slug is null or p_store_slug is null
    or char_length(p_workspace_slug) > 80
    or char_length(p_store_slug) > 80 then
    return null;
  end if;

  select w.id, w.name, w.default_currency, s.id, s.name
  into v_workspace_id, v_workspace_name, v_currency, v_store_id, v_store_name
  from public.commerce_workspaces w
  join public.commerce_stores s on s.workspace_id = w.id
  join public.commerce_sales_channels sc on sc.workspace_id = w.id
    and sc.kind = 'online_store' and sc.status = 'active'
  where w.slug = lower(p_workspace_slug)
    and s.slug = lower(p_store_slug)
    and s.status = 'active'
  limit 1;

  if not found then return null; end if;

  select jsonb_build_object(
    'workspace', jsonb_build_object(
      'slug', lower(p_workspace_slug),
      'name', v_workspace_name,
      'currency', v_currency
    ),
    'store', jsonb_build_object(
      'id', v_store_id,
      'name', v_store_name,
      'slug', lower(p_store_slug)
    ),
    'products', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'title', p.title,
          'description', p.description,
          'variants', coalesce((
            select jsonb_agg(
              jsonb_build_object(
                'id', pv.id,
                'title', pv.title,
                'price_minor', pv.price_minor,
                'currency', pv.currency,
                'in_stock', true
              )
              order by pv.created_at
            )
            from public.commerce_product_variants pv
            where pv.workspace_id = p.workspace_id
              and pv.product_id = p.id
              and pv.currency = v_currency
              and exists (
                select 1
                from public.commerce_inventory_levels il
                where il.workspace_id = pv.workspace_id
                  and il.variant_id = pv.id
                  and il.quantity_on_hand > il.quantity_reserved
                  and (
                    not exists (
                      select 1 from public.commerce_dropship_imports d
                      where d.reseller_workspace_id = pv.workspace_id
                        and d.reseller_variant_id = pv.id
                    )
                    or exists (
                      select 1
                      from public.commerce_dropship_imports d
                      join public.commerce_dropship_listings l
                        on l.id = d.listing_id and l.supplier_workspace_id = d.supplier_workspace_id
                      join public.commerce_dropship_profiles dp
                        on dp.workspace_id = d.supplier_workspace_id and dp.enabled
                      join public.commerce_inventory_levels si
                        on si.workspace_id = d.supplier_workspace_id
                        and si.variant_id = d.supplier_variant_id
                        and si.location_id = d.supplier_location_id
                      where d.reseller_workspace_id = pv.workspace_id
                        and d.reseller_variant_id = pv.id
                        and l.status = 'active'
                        and si.quantity_on_hand > si.quantity_reserved
                    )
                  )
              )
          ), '[]'::jsonb)
        )
        order by p.created_at desc
      )
      from public.commerce_products p
      where p.workspace_id = v_workspace_id
        and p.status = 'active'
        and exists (
          select 1
          from public.commerce_product_variants pv
          where pv.workspace_id = p.workspace_id
            and pv.product_id = p.id
            and pv.currency = v_currency
            and exists (
              select 1
              from public.commerce_inventory_levels il
              where il.workspace_id = pv.workspace_id
                and il.variant_id = pv.id
                and il.quantity_on_hand > il.quantity_reserved
                and (
                  not exists (
                    select 1 from public.commerce_dropship_imports d
                    where d.reseller_workspace_id = pv.workspace_id
                      and d.reseller_variant_id = pv.id
                  )
                  or exists (
                    select 1
                    from public.commerce_dropship_imports d
                    join public.commerce_dropship_listings l
                      on l.id = d.listing_id and l.supplier_workspace_id = d.supplier_workspace_id
                    join public.commerce_dropship_profiles dp
                      on dp.workspace_id = d.supplier_workspace_id and dp.enabled
                    join public.commerce_inventory_levels si
                      on si.workspace_id = d.supplier_workspace_id
                      and si.variant_id = d.supplier_variant_id
                      and si.location_id = d.supplier_location_id
                    where d.reseller_workspace_id = pv.workspace_id
                      and d.reseller_variant_id = pv.id
                      and l.status = 'active'
                      and si.quantity_on_hand > si.quantity_reserved
                  )
                )
            )
        )
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

-- Existing public wrapper and grants remain valid because the function signature is unchanged.


-- Keep imported reseller stock mirrors aligned with the supplier's *shared*
-- unreserved quantity. This prevents one reseller's checkout from displaying
-- stock already reserved by another reseller. The source row remains authoritative.
create or replace function commerce_private.sync_dropship_reseller_stock_mirrors()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_previous_setting text := current_setting('commerce.dropship.mirror_sync', true);
begin
  if coalesce(v_previous_setting, 'off') = 'on' then
    return new;
  end if;

  perform set_config('commerce.dropship.mirror_sync', 'on', true);

  update public.commerce_inventory_levels local_stock
  set quantity_on_hand = greatest(
        local_stock.quantity_reserved,
        new.quantity_on_hand - new.quantity_reserved + local_stock.quantity_reserved
      ),
      updated_at = now()
  from public.commerce_dropship_imports imported
  where imported.supplier_workspace_id = new.workspace_id
    and imported.supplier_variant_id = new.variant_id
    and imported.supplier_location_id = new.location_id
    and local_stock.workspace_id = imported.reseller_workspace_id
    and local_stock.variant_id = imported.reseller_variant_id
    and local_stock.location_id = imported.reseller_location_id
    and (
      local_stock.workspace_id::text || ':' || local_stock.variant_id::text || ':' || local_stock.location_id::text
    ) <> coalesce(current_setting('commerce.dropship.current_mirror', true), '')
    and local_stock.quantity_on_hand is distinct from greatest(
      local_stock.quantity_reserved,
      new.quantity_on_hand - new.quantity_reserved + local_stock.quantity_reserved
    );

  perform set_config('commerce.dropship.mirror_sync', coalesce(v_previous_setting, 'off'), true);
  return new;
end;
$$;
revoke all on function commerce_private.sync_dropship_reseller_stock_mirrors() from public, anon, authenticated;

create trigger commerce_sync_dropship_reseller_stock_mirrors
  after update of quantity_on_hand, quantity_reserved
  on public.commerce_inventory_levels
  for each row execute function commerce_private.sync_dropship_reseller_stock_mirrors();


create or replace function commerce_private.set_dropship_listing_status_internal(
  p_workspace_id uuid,
  p_listing_id uuid,
  p_status text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_listing public.commerce_dropship_listings%rowtype;
begin
  if (select auth.uid()) is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']::text[]) then
    raise exception 'Only supplier operators can change listing status' using errcode = '42501';
  end if;
  if p_status not in ('active','paused') then
    raise exception 'Invalid supplier listing status' using errcode = '22023';
  end if;

  select * into v_listing
  from public.commerce_dropship_listings
  where id=p_listing_id and supplier_workspace_id=p_workspace_id
  for update;

  if not found then raise exception 'Supplier listing was not found' using errcode = 'P0002'; end if;
  if p_status = 'active' and not exists (
    select 1
    from public.commerce_dropship_profiles dp
    join public.commerce_inventory_levels il
      on il.workspace_id=dp.workspace_id
    where dp.workspace_id=p_workspace_id and dp.enabled
      and il.variant_id=v_listing.variant_id and il.location_id=v_listing.location_id
      and il.quantity_on_hand > il.quantity_reserved
  ) then
    raise exception 'Enable your supplier profile and add available stock before activating this listing' using errcode = '23514';
  end if;

  update public.commerce_dropship_listings
  set status=p_status,updated_at=now()
  where id=p_listing_id and supplier_workspace_id=p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,(select auth.uid()),'dropship.listing_' || p_status,'dropship_listing',p_listing_id,
    jsonb_build_object('status',p_status));

  return true;
end;
$$;
revoke all on function commerce_private.set_dropship_listing_status_internal(uuid,uuid,text) from public, anon;
grant execute on function commerce_private.set_dropship_listing_status_internal(uuid,uuid,text) to authenticated;

create or replace function public.set_commerce_dropship_listing_status(
  p_workspace_id uuid,
  p_listing_id uuid,
  p_status text
)
returns boolean language sql set search_path = ''
as $$
  select commerce_private.set_dropship_listing_status_internal(p_workspace_id,p_listing_id,p_status);
$$;
revoke all on function public.set_commerce_dropship_listing_status(uuid,uuid,text) from public, anon;
grant execute on function public.set_commerce_dropship_listing_status(uuid,uuid,text) to authenticated;
