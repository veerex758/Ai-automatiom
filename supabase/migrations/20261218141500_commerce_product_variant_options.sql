-- Structured product variant options for catalogue dimensions such as colour, size and material.
-- Existing variants remain valid and are represented by an empty option object.

create or replace function commerce_private.is_valid_product_variant_options(p_options jsonb)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case
    when p_options is null or jsonb_typeof(p_options) <> 'object' then false
    else (
      (select count(*) <= 5 from jsonb_each(p_options))
      and not exists (
        select 1
        from jsonb_each(p_options) as item(key, value)
        where item.key !~ '^[A-Za-z][A-Za-z0-9 &_-]{0,39}
$$;
revoke all on function commerce_private.is_valid_product_variant_options(jsonb) from public, anon;
grant execute on function commerce_private.is_valid_product_variant_options(jsonb) to authenticated, service_role;

alter table public.commerce_product_variants
  add column if not exists option_values jsonb not null default '{}'::jsonb;
alter table public.commerce_product_variants
  drop constraint if exists commerce_product_variants_option_values_check;
alter table public.commerce_product_variants
  add constraint commerce_product_variants_option_values_check
  check (commerce_private.is_valid_product_variant_options(option_values));

create or replace function commerce_private.create_commerce_product_variant_with_options_internal(
  p_workspace_id uuid,
  p_product_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint,
  p_location_id uuid,
  p_initial_stock integer,
  p_option_values jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_variant_id uuid;
  v_actor uuid := (select auth.uid());
  v_options jsonb := coalesce(p_option_values, '{}'::jsonb);
begin
  if v_actor is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']) then
    raise exception 'Not permitted to manage this catalogue' using errcode = '42501';
  end if;
  if not commerce_private.is_valid_product_variant_options(v_options) then
    raise exception 'Variant option values must be a JSON object with up to five safe name/value pairs' using errcode = '22023';
  end if;

  v_variant_id := commerce_private.create_commerce_product_variant_internal(
    p_workspace_id, p_product_id, p_title, p_sku, p_price_minor, p_location_id, p_initial_stock
  );

  update public.commerce_product_variants
  set option_values = v_options
  where id = v_variant_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, v_actor, 'product.variant_options_set', 'product_variant', v_variant_id,
    jsonb_build_object('option_values', v_options));

  return v_variant_id;
end;
$$;
revoke all on function commerce_private.create_commerce_product_variant_with_options_internal(uuid,uuid,text,text,bigint,uuid,integer,jsonb)
  from public, anon, service_role;
grant execute on function commerce_private.create_commerce_product_variant_with_options_internal(uuid,uuid,text,text,bigint,uuid,integer,jsonb)
  to authenticated;

create or replace function public.create_commerce_product_variant_with_options(
  p_workspace_id uuid,
  p_product_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint,
  p_location_id uuid,
  p_initial_stock integer,
  p_option_values jsonb
)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select commerce_private.create_commerce_product_variant_with_options_internal(
    p_workspace_id, p_product_id, p_title, p_sku, p_price_minor, p_location_id, p_initial_stock, p_option_values
  );
$$;
revoke all on function public.create_commerce_product_variant_with_options(uuid,uuid,text,text,bigint,uuid,integer,jsonb)
  from public, anon;
grant execute on function public.create_commerce_product_variant_with_options(uuid,uuid,text,text,bigint,uuid,integer,jsonb)
  to authenticated;

create or replace function commerce_private.update_commerce_product_variant_with_options_internal(
  p_workspace_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint,
  p_option_values jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_options jsonb := coalesce(p_option_values, '{}'::jsonb);
begin
  if v_actor is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']) then
    raise exception 'Not permitted to manage this catalogue' using errcode = '42501';
  end if;
  if not commerce_private.is_valid_product_variant_options(v_options) then
    raise exception 'Variant option values must be a JSON object with up to five safe name/value pairs' using errcode = '22023';
  end if;

  if not commerce_private.update_commerce_product_variant_internal(
    p_workspace_id, p_product_id, p_variant_id, p_title, p_sku, p_price_minor
  ) then
    return false;
  end if;

  update public.commerce_product_variants
  set option_values = v_options
  where id = p_variant_id and product_id = p_product_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, v_actor, 'product.variant_options_updated', 'product_variant', p_variant_id,
    jsonb_build_object('option_values', v_options));
  return true;
end;
$$;
revoke all on function commerce_private.update_commerce_product_variant_with_options_internal(uuid,uuid,uuid,text,text,bigint,jsonb)
  from public, anon, service_role;
grant execute on function commerce_private.update_commerce_product_variant_with_options_internal(uuid,uuid,uuid,text,text,bigint,jsonb)
  to authenticated;

create or replace function public.update_commerce_product_variant_with_options(
  p_workspace_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint,
  p_option_values jsonb
)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  select commerce_private.update_commerce_product_variant_with_options_internal(
    p_workspace_id, p_product_id, p_variant_id, p_title, p_sku, p_price_minor, p_option_values
  );
$$;
revoke all on function public.update_commerce_product_variant_with_options(uuid,uuid,uuid,text,text,bigint,jsonb)
  from public, anon;
grant execute on function public.update_commerce_product_variant_with_options(uuid,uuid,uuid,text,text,bigint,jsonb)
  to authenticated;

-- Return the structured option object to public shoppers; no extra customer data is exposed.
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
    'workspace', jsonb_build_object('slug', lower(p_workspace_slug), 'name', v_workspace_name, 'currency', v_currency),
    'store', jsonb_build_object('id', v_store_id, 'name', v_store_name, 'slug', lower(p_store_slug)),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id,
        'title', p.title,
        'description', p.description,
        'variants', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', pv.id,
            'title', pv.title,
            'option_values', pv.option_values,
            'price_minor', pv.price_minor,
            'currency', pv.currency,
            'in_stock', true
          ) order by pv.created_at)
          from public.commerce_product_variants pv
          where pv.workspace_id = p.workspace_id and pv.product_id = p.id
            and pv.currency = v_currency
            and exists (
              select 1 from public.commerce_inventory_levels il
              where il.workspace_id = pv.workspace_id and il.variant_id = pv.id
                and il.quantity_on_hand > il.quantity_reserved
            )
        ), '[]'::jsonb)
      ) order by p.created_at desc)
      from public.commerce_products p
      where p.workspace_id = v_workspace_id and p.status = 'active'
        and exists (
          select 1 from public.commerce_product_variants pv
          where pv.workspace_id = p.workspace_id and pv.product_id = p.id
            and pv.currency = v_currency
            and exists (
              select 1 from public.commerce_inventory_levels il
              where il.workspace_id = pv.workspace_id and il.variant_id = pv.id
                and il.quantity_on_hand > il.quantity_reserved
            )
        )
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function commerce_private.get_public_storefront(text,text) from public;
grant execute on function commerce_private.get_public_storefront(text,text) to anon, authenticated;

          or jsonb_typeof(item.value) <> 'string'
          or coalesce(item.value #>> '{}', '') !~ '^[A-Za-z0-9][A-Za-z0-9 .,&''()/_+-]{0,79}
$$;
revoke all on function commerce_private.is_valid_product_variant_options(jsonb) from public, anon;
grant execute on function commerce_private.is_valid_product_variant_options(jsonb) to authenticated, service_role;

alter table public.commerce_product_variants
  add column if not exists option_values jsonb not null default '{}'::jsonb;
alter table public.commerce_product_variants
  drop constraint if exists commerce_product_variants_option_values_check;
alter table public.commerce_product_variants
  add constraint commerce_product_variants_option_values_check
  check (commerce_private.is_valid_product_variant_options(option_values));

create or replace function commerce_private.create_commerce_product_variant_with_options_internal(
  p_workspace_id uuid,
  p_product_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint,
  p_location_id uuid,
  p_initial_stock integer,
  p_option_values jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_variant_id uuid;
  v_actor uuid := (select auth.uid());
  v_options jsonb := coalesce(p_option_values, '{}'::jsonb);
begin
  if v_actor is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']) then
    raise exception 'Not permitted to manage this catalogue' using errcode = '42501';
  end if;
  if not commerce_private.is_valid_product_variant_options(v_options) then
    raise exception 'Variant option values must be a JSON object with up to five safe name/value pairs' using errcode = '22023';
  end if;

  v_variant_id := commerce_private.create_commerce_product_variant_internal(
    p_workspace_id, p_product_id, p_title, p_sku, p_price_minor, p_location_id, p_initial_stock
  );

  update public.commerce_product_variants
  set option_values = v_options
  where id = v_variant_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, v_actor, 'product.variant_options_set', 'product_variant', v_variant_id,
    jsonb_build_object('option_values', v_options));

  return v_variant_id;
end;
$$;
revoke all on function commerce_private.create_commerce_product_variant_with_options_internal(uuid,uuid,text,text,bigint,uuid,integer,jsonb)
  from public, anon, service_role;
grant execute on function commerce_private.create_commerce_product_variant_with_options_internal(uuid,uuid,text,text,bigint,uuid,integer,jsonb)
  to authenticated;

create or replace function public.create_commerce_product_variant_with_options(
  p_workspace_id uuid,
  p_product_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint,
  p_location_id uuid,
  p_initial_stock integer,
  p_option_values jsonb
)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select commerce_private.create_commerce_product_variant_with_options_internal(
    p_workspace_id, p_product_id, p_title, p_sku, p_price_minor, p_location_id, p_initial_stock, p_option_values
  );
$$;
revoke all on function public.create_commerce_product_variant_with_options(uuid,uuid,text,text,bigint,uuid,integer,jsonb)
  from public, anon;
grant execute on function public.create_commerce_product_variant_with_options(uuid,uuid,text,text,bigint,uuid,integer,jsonb)
  to authenticated;

create or replace function commerce_private.update_commerce_product_variant_with_options_internal(
  p_workspace_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint,
  p_option_values jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_options jsonb := coalesce(p_option_values, '{}'::jsonb);
begin
  if v_actor is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']) then
    raise exception 'Not permitted to manage this catalogue' using errcode = '42501';
  end if;
  if not commerce_private.is_valid_product_variant_options(v_options) then
    raise exception 'Variant option values must be a JSON object with up to five safe name/value pairs' using errcode = '22023';
  end if;

  if not commerce_private.update_commerce_product_variant_internal(
    p_workspace_id, p_product_id, p_variant_id, p_title, p_sku, p_price_minor
  ) then
    return false;
  end if;

  update public.commerce_product_variants
  set option_values = v_options
  where id = p_variant_id and product_id = p_product_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, v_actor, 'product.variant_options_updated', 'product_variant', p_variant_id,
    jsonb_build_object('option_values', v_options));
  return true;
end;
$$;
revoke all on function commerce_private.update_commerce_product_variant_with_options_internal(uuid,uuid,uuid,text,text,bigint,jsonb)
  from public, anon, service_role;
grant execute on function commerce_private.update_commerce_product_variant_with_options_internal(uuid,uuid,uuid,text,text,bigint,jsonb)
  to authenticated;

create or replace function public.update_commerce_product_variant_with_options(
  p_workspace_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint,
  p_option_values jsonb
)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  select commerce_private.update_commerce_product_variant_with_options_internal(
    p_workspace_id, p_product_id, p_variant_id, p_title, p_sku, p_price_minor, p_option_values
  );
$$;
revoke all on function public.update_commerce_product_variant_with_options(uuid,uuid,uuid,text,text,bigint,jsonb)
  from public, anon;
grant execute on function public.update_commerce_product_variant_with_options(uuid,uuid,uuid,text,text,bigint,jsonb)
  to authenticated;

-- Return the structured option object to public shoppers; no extra customer data is exposed.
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
    'workspace', jsonb_build_object('slug', lower(p_workspace_slug), 'name', v_workspace_name, 'currency', v_currency),
    'store', jsonb_build_object('id', v_store_id, 'name', v_store_name, 'slug', lower(p_store_slug)),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id,
        'title', p.title,
        'description', p.description,
        'variants', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', pv.id,
            'title', pv.title,
            'option_values', pv.option_values,
            'price_minor', pv.price_minor,
            'currency', pv.currency,
            'in_stock', true
          ) order by pv.created_at)
          from public.commerce_product_variants pv
          where pv.workspace_id = p.workspace_id and pv.product_id = p.id
            and pv.currency = v_currency
            and exists (
              select 1 from public.commerce_inventory_levels il
              where il.workspace_id = pv.workspace_id and il.variant_id = pv.id
                and il.quantity_on_hand > il.quantity_reserved
            )
        ), '[]'::jsonb)
      ) order by p.created_at desc)
      from public.commerce_products p
      where p.workspace_id = v_workspace_id and p.status = 'active'
        and exists (
          select 1 from public.commerce_product_variants pv
          where pv.workspace_id = p.workspace_id and pv.product_id = p.id
            and pv.currency = v_currency
            and exists (
              select 1 from public.commerce_inventory_levels il
              where il.workspace_id = pv.workspace_id and il.variant_id = pv.id
                and il.quantity_on_hand > il.quantity_reserved
            )
        )
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function commerce_private.get_public_storefront(text,text) from public;
grant execute on function commerce_private.get_public_storefront(text,text) to anon, authenticated;

      )
      and not exists (
        select lower(item.key)
        from jsonb_each(p_options) as item(key, value)
        group by lower(item.key)
        having count(*) > 1
      )
    )
  end;
$$;
revoke all on function commerce_private.is_valid_product_variant_options(jsonb) from public, anon;
grant execute on function commerce_private.is_valid_product_variant_options(jsonb) to authenticated, service_role;

alter table public.commerce_product_variants
  add column if not exists option_values jsonb not null default '{}'::jsonb;
alter table public.commerce_product_variants
  drop constraint if exists commerce_product_variants_option_values_check;
alter table public.commerce_product_variants
  add constraint commerce_product_variants_option_values_check
  check (commerce_private.is_valid_product_variant_options(option_values));

create or replace function commerce_private.create_commerce_product_variant_with_options_internal(
  p_workspace_id uuid,
  p_product_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint,
  p_location_id uuid,
  p_initial_stock integer,
  p_option_values jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_variant_id uuid;
  v_actor uuid := (select auth.uid());
  v_options jsonb := coalesce(p_option_values, '{}'::jsonb);
begin
  if v_actor is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']) then
    raise exception 'Not permitted to manage this catalogue' using errcode = '42501';
  end if;
  if not commerce_private.is_valid_product_variant_options(v_options) then
    raise exception 'Variant option values must be a JSON object with up to five safe name/value pairs' using errcode = '22023';
  end if;

  v_variant_id := commerce_private.create_commerce_product_variant_internal(
    p_workspace_id, p_product_id, p_title, p_sku, p_price_minor, p_location_id, p_initial_stock
  );

  update public.commerce_product_variants
  set option_values = v_options
  where id = v_variant_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, v_actor, 'product.variant_options_set', 'product_variant', v_variant_id,
    jsonb_build_object('option_values', v_options));

  return v_variant_id;
end;
$$;
revoke all on function commerce_private.create_commerce_product_variant_with_options_internal(uuid,uuid,text,text,bigint,uuid,integer,jsonb)
  from public, anon, service_role;
grant execute on function commerce_private.create_commerce_product_variant_with_options_internal(uuid,uuid,text,text,bigint,uuid,integer,jsonb)
  to authenticated;

create or replace function public.create_commerce_product_variant_with_options(
  p_workspace_id uuid,
  p_product_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint,
  p_location_id uuid,
  p_initial_stock integer,
  p_option_values jsonb
)
returns uuid
language sql
security invoker
set search_path = ''
as $$
  select commerce_private.create_commerce_product_variant_with_options_internal(
    p_workspace_id, p_product_id, p_title, p_sku, p_price_minor, p_location_id, p_initial_stock, p_option_values
  );
$$;
revoke all on function public.create_commerce_product_variant_with_options(uuid,uuid,text,text,bigint,uuid,integer,jsonb)
  from public, anon;
grant execute on function public.create_commerce_product_variant_with_options(uuid,uuid,text,text,bigint,uuid,integer,jsonb)
  to authenticated;

create or replace function commerce_private.update_commerce_product_variant_with_options_internal(
  p_workspace_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint,
  p_option_values jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_options jsonb := coalesce(p_option_values, '{}'::jsonb);
begin
  if v_actor is null
    or not commerce_private.has_workspace_role(p_workspace_id, array['owner','admin','manager']) then
    raise exception 'Not permitted to manage this catalogue' using errcode = '42501';
  end if;
  if not commerce_private.is_valid_product_variant_options(v_options) then
    raise exception 'Variant option values must be a JSON object with up to five safe name/value pairs' using errcode = '22023';
  end if;

  if not commerce_private.update_commerce_product_variant_internal(
    p_workspace_id, p_product_id, p_variant_id, p_title, p_sku, p_price_minor
  ) then
    return false;
  end if;

  update public.commerce_product_variants
  set option_values = v_options
  where id = p_variant_id and product_id = p_product_id and workspace_id = p_workspace_id;

  insert into public.commerce_audit_logs(workspace_id, actor_user_id, action, entity_type, entity_id, metadata)
  values (p_workspace_id, v_actor, 'product.variant_options_updated', 'product_variant', p_variant_id,
    jsonb_build_object('option_values', v_options));
  return true;
end;
$$;
revoke all on function commerce_private.update_commerce_product_variant_with_options_internal(uuid,uuid,uuid,text,text,bigint,jsonb)
  from public, anon, service_role;
grant execute on function commerce_private.update_commerce_product_variant_with_options_internal(uuid,uuid,uuid,text,text,bigint,jsonb)
  to authenticated;

create or replace function public.update_commerce_product_variant_with_options(
  p_workspace_id uuid,
  p_product_id uuid,
  p_variant_id uuid,
  p_title text,
  p_sku text,
  p_price_minor bigint,
  p_option_values jsonb
)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  select commerce_private.update_commerce_product_variant_with_options_internal(
    p_workspace_id, p_product_id, p_variant_id, p_title, p_sku, p_price_minor, p_option_values
  );
$$;
revoke all on function public.update_commerce_product_variant_with_options(uuid,uuid,uuid,text,text,bigint,jsonb)
  from public, anon;
grant execute on function public.update_commerce_product_variant_with_options(uuid,uuid,uuid,text,text,bigint,jsonb)
  to authenticated;

-- Return the structured option object to public shoppers; no extra customer data is exposed.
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
    'workspace', jsonb_build_object('slug', lower(p_workspace_slug), 'name', v_workspace_name, 'currency', v_currency),
    'store', jsonb_build_object('id', v_store_id, 'name', v_store_name, 'slug', lower(p_store_slug)),
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id,
        'title', p.title,
        'description', p.description,
        'variants', coalesce((
          select jsonb_agg(jsonb_build_object(
            'id', pv.id,
            'title', pv.title,
            'option_values', pv.option_values,
            'price_minor', pv.price_minor,
            'currency', pv.currency,
            'in_stock', true
          ) order by pv.created_at)
          from public.commerce_product_variants pv
          where pv.workspace_id = p.workspace_id and pv.product_id = p.id
            and pv.currency = v_currency
            and exists (
              select 1 from public.commerce_inventory_levels il
              where il.workspace_id = pv.workspace_id and il.variant_id = pv.id
                and il.quantity_on_hand > il.quantity_reserved
            )
        ), '[]'::jsonb)
      ) order by p.created_at desc)
      from public.commerce_products p
      where p.workspace_id = v_workspace_id and p.status = 'active'
        and exists (
          select 1 from public.commerce_product_variants pv
          where pv.workspace_id = p.workspace_id and pv.product_id = p.id
            and pv.currency = v_currency
            and exists (
              select 1 from public.commerce_inventory_levels il
              where il.workspace_id = pv.workspace_id and il.variant_id = pv.id
                and il.quantity_on_hand > il.quantity_reserved
            )
        )
    ), '[]'::jsonb)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function commerce_private.get_public_storefront(text,text) from public;
grant execute on function commerce_private.get_public_storefront(text,text) to anon, authenticated;
