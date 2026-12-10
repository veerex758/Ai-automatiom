-- Multi-tenant commerce baseline. Apply only to a dedicated commerce Supabase project.
create extension if not exists pgcrypto;
create table public.workspaces (
 id uuid primary key default gen_random_uuid(),
 name text not null check(char_length(name) between 1 and 120),
 slug text not null unique check(slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
 default_currency char(3) not null default 'NGN',
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create table public.workspace_members (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.workspaces(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 role text not null default 'owner' check(role in ('owner','admin','manager','staff')),
 created_at timestamptz not null default now(),
 unique(workspace_id,user_id)
);
create table public.stores (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.workspaces(id) on delete cascade,
 name text not null, slug text not null,
 status text not null default 'draft' check(status in ('draft','active','paused')),
 created_at timestamptz not null default now(),
 unique(workspace_id,slug), unique(id,workspace_id)
);
create table public.sales_channels (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.workspaces(id) on delete cascade,
 kind text not null check(kind in ('online_store','social','whatsapp','pos','marketplace')),
 display_name text not null,
 status text not null default 'draft' check(status in ('draft','active','disconnected')),
 settings jsonb not null default '{}'::jsonb, created_at timestamptz not null default now(),
 unique(id,workspace_id)
);
create table public.products (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.workspaces(id) on delete cascade,
 title text not null check(char_length(title) between 1 and 200), description text,
 status text not null default 'draft' check(status in ('draft','active','archived')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(id,workspace_id)
);
create table public.product_variants (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.workspaces(id) on delete cascade,
 product_id uuid not null, sku text, title text not null default 'Default',
 price_minor bigint not null default 0 check(price_minor>=0), currency char(3) not null default 'NGN',
 created_at timestamptz not null default now(),
 foreign key(product_id,workspace_id) references public.products(id,workspace_id) on delete cascade,
 unique(id,workspace_id), unique(workspace_id,sku)
);
create table public.inventory_locations (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
 name text not null, created_at timestamptz not null default now(), unique(id,workspace_id)
);
create table public.inventory_levels (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
 variant_id uuid not null, location_id uuid not null,
 quantity_on_hand integer not null default 0 check(quantity_on_hand>=0),
 quantity_reserved integer not null default 0 check(quantity_reserved>=0 and quantity_reserved<=quantity_on_hand),
 updated_at timestamptz not null default now(),
 foreign key(variant_id,workspace_id) references public.product_variants(id,workspace_id) on delete cascade,
 foreign key(location_id,workspace_id) references public.inventory_locations(id,workspace_id) on delete cascade,
 unique(variant_id,location_id)
);
create table public.customers (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
 full_name text, email text, phone text, created_at timestamptz not null default now(), unique(id,workspace_id)
);
create table public.orders (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
 customer_id uuid, channel_id uuid, order_number text not null,
 status text not null default 'pending' check(status in ('pending','confirmed','processing','fulfilled','cancelled','refunded')),
 currency char(3) not null default 'NGN', subtotal_minor bigint not null default 0 check(subtotal_minor>=0),
 total_minor bigint not null default 0 check(total_minor>=0), created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 foreign key(customer_id,workspace_id) references public.customers(id,workspace_id),
 foreign key(channel_id,workspace_id) references public.sales_channels(id,workspace_id),
 unique(workspace_id,order_number), unique(id,workspace_id)
);
create table public.order_items (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
 order_id uuid not null, variant_id uuid, title_snapshot text not null,
 quantity integer not null check(quantity>0), unit_price_minor bigint not null check(unit_price_minor>=0),
 foreign key(order_id,workspace_id) references public.orders(id,workspace_id) on delete cascade,
 foreign key(variant_id,workspace_id) references public.product_variants(id,workspace_id), unique(id,workspace_id)
);
create table public.payment_attempts (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces(id) on delete cascade,
 order_id uuid not null, provider text not null check(provider in ('paystack','flutterwave','cash','bank_transfer','other')),
 provider_reference text, amount_minor bigint not null check(amount_minor>=0), currency char(3) not null default 'NGN',
 status text not null default 'pending' check(status in ('pending','succeeded','failed','reversed')),
 verified_at timestamptz, created_at timestamptz not null default now(),
 foreign key(order_id,workspace_id) references public.orders(id,workspace_id) on delete cascade,
 unique(provider,provider_reference)
);
create table public.audit_logs (
 id bigint generated always as identity primary key, workspace_id uuid not null references public.workspaces(id) on delete cascade,
 actor_user_id uuid references auth.users(id) on delete set null, action text not null, entity_type text not null,
 entity_id uuid, metadata jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
create index workspace_members_user_idx on public.workspace_members(user_id);
create index products_workspace_status_idx on public.products(workspace_id,status);
create index orders_workspace_created_idx on public.orders(workspace_id,created_at desc);
create index orders_workspace_status_idx on public.orders(workspace_id,status);
create index inventory_workspace_location_idx on public.inventory_levels(workspace_id,location_id);
create or replace function public.is_workspace_member(target_workspace_id uuid)
returns boolean language sql stable security definer set search_path=''
as $$ select exists(select 1 from public.workspace_members wm where wm.workspace_id=target_workspace_id and wm.user_id=(select auth.uid())); $$;
revoke all on function public.is_workspace_member(uuid) from public;
grant execute on function public.is_workspace_member(uuid) to authenticated;
alter table public.workspaces enable row level security;
alter table public.workspace_members enable row level security;
alter table public.stores enable row level security;
alter table public.sales_channels enable row level security;
alter table public.products enable row level security;
alter table public.product_variants enable row level security;
alter table public.inventory_locations enable row level security;
alter table public.inventory_levels enable row level security;
alter table public.customers enable row level security;
alter table public.orders enable row level security;
alter table public.order_items enable row level security;
alter table public.payment_attempts enable row level security;
alter table public.audit_logs enable row level security;
create policy "members read workspaces" on public.workspaces for select to authenticated using(public.is_workspace_member(id));
create policy "members read memberships" on public.workspace_members for select to authenticated using(public.is_workspace_member(workspace_id));
create policy "members manage stores" on public.stores for all to authenticated using(public.is_workspace_member(workspace_id)) with check(public.is_workspace_member(workspace_id));
create policy "members manage channels" on public.sales_channels for all to authenticated using(public.is_workspace_member(workspace_id)) with check(public.is_workspace_member(workspace_id));
create policy "members manage products" on public.products for all to authenticated using(public.is_workspace_member(workspace_id)) with check(public.is_workspace_member(workspace_id));
create policy "members manage variants" on public.product_variants for all to authenticated using(public.is_workspace_member(workspace_id)) with check(public.is_workspace_member(workspace_id));
create policy "members manage locations" on public.inventory_locations for all to authenticated using(public.is_workspace_member(workspace_id)) with check(public.is_workspace_member(workspace_id));
create policy "members manage inventory" on public.inventory_levels for all to authenticated using(public.is_workspace_member(workspace_id)) with check(public.is_workspace_member(workspace_id));
create policy "members manage customers" on public.customers for all to authenticated using(public.is_workspace_member(workspace_id)) with check(public.is_workspace_member(workspace_id));
create policy "members manage orders" on public.orders for all to authenticated using(public.is_workspace_member(workspace_id)) with check(public.is_workspace_member(workspace_id));
create policy "members manage order items" on public.order_items for all to authenticated using(public.is_workspace_member(workspace_id)) with check(public.is_workspace_member(workspace_id));
create policy "members read payments" on public.payment_attempts for select to authenticated using(public.is_workspace_member(workspace_id));
create policy "members read audit logs" on public.audit_logs for select to authenticated using(public.is_workspace_member(workspace_id));
-- Payment attempts and audit logs have no client write policy; trusted server code owns them.
