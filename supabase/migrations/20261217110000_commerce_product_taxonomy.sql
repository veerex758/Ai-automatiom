-- Merchant-managed product taxonomy: one optional category and bounded tags.
-- This migration is additive and preserves existing catalogue records.

create or replace function commerce_private.valid_commerce_product_tags(p_tags text[])
returns boolean
language sql
immutable
set search_path = ''
as $tag$
  select p_tags is not null
    and cardinality(p_tags) <= 20
    and (
      select
        count(*) = count(distinct lower(tag))
        and coalesce(bool_and(
          tag = btrim(tag)
          and char_length(tag) between 1 and 40
          and tag ~ '^[[:alnum:]][[:alnum:] &_-]*$'
        ), true)
      from unnest(p_tags) as entry(tag)
    );
$tag$;
revoke all on function commerce_private.valid_commerce_product_tags(text[]) from public, anon;
grant execute on function commerce_private.valid_commerce_product_tags(text[]) to authenticated, service_role;

alter table public.commerce_products
  add column if not exists category text,
  add column if not exists tags text[] not null default '{}'::text[];

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'commerce_products_category_format_check'
      and conrelid = 'public.commerce_products'::regclass
  ) then
    alter table public.commerce_products
      add constraint commerce_products_category_format_check
      check (
        category is null
        or (
          category = btrim(category)
          and char_length(category) between 1 and 80
          and category ~ '^[[:alnum:]][[:alnum:] &/_-]*$'
        )
      );
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'commerce_products_tags_format_check'
      and conrelid = 'public.commerce_products'::regclass
  ) then
    alter table public.commerce_products
      add constraint commerce_products_tags_format_check
      check (commerce_private.valid_commerce_product_tags(tags));
  end if;
end
$$;

create index if not exists commerce_products_workspace_category_idx
  on public.commerce_products (workspace_id, category)
  where category is not null;

create index if not exists commerce_products_tags_gin_idx
  on public.commerce_products using gin (tags);
