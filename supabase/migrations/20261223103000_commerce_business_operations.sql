-- Business operations maturity layer for the dedicated Commerce project.
-- No credentials are stored in this migration. All business data is tenant-scoped.
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Least-privilege role and permission model
-- ---------------------------------------------------------------------------
alter table public.commerce_workspace_members
  drop constraint if exists commerce_workspace_members_role_check;
alter table public.commerce_workspace_members
  add constraint commerce_workspace_members_role_check
  check (role in (
    'owner','admin','manager','cashier','staff','warehouse_operator',
    'inventory_clerk','purchasing_agent','purchasing_manager','finance_manager',
    'accountant','sales_agent','customer_support','analyst','custom'
  ));

create table public.commerce_permission_catalog (
  permission_key text primary key check (permission_key ~ '^[a-z][a-z0-9_.]{1,79}$'),
  category text not null,
  description text not null
);
insert into public.commerce_permission_catalog(permission_key,category,description) values
 ('staff.read','staff','View workspace membership and staff role assignments'),
 ('staff.manage','staff','Invite staff, assign operational roles and edit permission overrides'),
 ('suppliers.read','purchasing','View supplier directory and supplier performance'),
 ('suppliers.manage','purchasing','Create and update supplier records'),
 ('purchasing.read','purchasing','View purchase orders, receipts, invoices and payments'),
 ('purchasing.manage','purchasing','Create and submit purchase orders'),
 ('purchasing.approve','purchasing','Approve or reject purchase orders submitted by another user'),
 ('purchasing.receive','purchasing','Receive approved goods into warehouse inventory'),
 ('purchasing.pay','purchasing','Record supplier invoice settlement'),
 ('crm.read','crm','View customer profiles and relationship history'),
 ('crm.manage','crm','Edit customer profiles, notes, activities and segments'),
 ('finance.read','finance','View chart of accounts, posted journals and statements'),
 ('finance.manage','finance','Create expenses and manual journal entries'),
 ('finance.approve','finance','Approve and post expenses submitted by another user'),
 ('finance.reconcile','finance','Create bank reconciliations and match statement lines'),
 ('reports.read','reports','View operational and financial reports'),
 ('integrations.read','integrations','View integration configuration and delivery evidence'),
 ('integrations.manage','integrations','Configure provider metadata and environment selection'),
 ('integrations.test','integrations','Run sandbox integration verification'),
 ('automation.read','automation','View automation schedules, queue health and run history'),
 ('automation.manage','automation','Enable schedules and retry dead-letter jobs'),
 ('inventory.read','inventory','View stock levels and movements'),
 ('inventory.count','inventory','Record and reconcile physical inventory counts'),
 ('inventory.transfer','inventory','Create, dispatch and receive warehouse transfers'),
 ('inventory.adjust','inventory','Post stock adjustments'),
 ('orders.read','orders','View orders and customer order history'),
 ('orders.manage','orders','Manage order fulfilment and lifecycle')
on conflict (permission_key) do update set
  category=excluded.category, description=excluded.description;

create table public.commerce_workspace_roles (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 80),
  slug text not null check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  description text,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id,slug),
  unique (id,workspace_id)
);
alter table public.commerce_workspace_members
  add column if not exists custom_role_id uuid;
alter table public.commerce_workspace_members
  drop constraint if exists commerce_workspace_members_custom_role_fk;
alter table public.commerce_workspace_members
  add constraint commerce_workspace_members_custom_role_fk
  foreign key (custom_role_id,workspace_id)
  references public.commerce_workspace_roles(id,workspace_id)
  on delete restrict;
alter table public.commerce_workspace_members
  drop constraint if exists commerce_workspace_members_custom_role_check;
alter table public.commerce_workspace_members
  add constraint commerce_workspace_members_custom_role_check
  check ((role = 'custom' and custom_role_id is not null) or (role <> 'custom' and custom_role_id is null));

create table public.commerce_workspace_role_permissions (
  workspace_id uuid not null,
  role_id uuid not null,
  permission_key text not null references public.commerce_permission_catalog(permission_key),
  granted boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (role_id,permission_key),
  foreign key (role_id,workspace_id) references public.commerce_workspace_roles(id,workspace_id) on delete cascade
);
create table public.commerce_member_permission_overrides (
  workspace_id uuid not null,
  user_id uuid not null,
  permission_key text not null references public.commerce_permission_catalog(permission_key),
  granted boolean not null,
  changed_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (workspace_id,user_id,permission_key),
  foreign key (workspace_id,user_id) references public.commerce_workspace_members(workspace_id,user_id) on delete cascade
);

create or replace function commerce_private.has_workspace_permission(
  target_workspace_id uuid,
  target_permission text
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_custom_role_id uuid;
  v_override boolean;
  v_allowed text[];
begin
  if (select auth.uid()) is null or target_permission is null then
    return false;
  end if;

  select wm.role,wm.custom_role_id
  into v_role,v_custom_role_id
  from public.commerce_workspace_members wm
  where wm.workspace_id=target_workspace_id
    and wm.user_id=(select auth.uid())
  limit 1;
  if not found then return false; end if;

  select o.granted into v_override
  from public.commerce_member_permission_overrides o
  where o.workspace_id=target_workspace_id
    and o.user_id=(select auth.uid())
    and o.permission_key=target_permission;
  if found then return v_override; end if;

  if v_role='custom' then
    return exists (
      select 1
      from public.commerce_workspace_role_permissions rp
      join public.commerce_workspace_roles r
        on r.id=rp.role_id and r.workspace_id=rp.workspace_id
      where rp.workspace_id=target_workspace_id
        and rp.role_id=v_custom_role_id
        and rp.permission_key=target_permission
        and rp.granted
        and r.is_active
    );
  end if;

  if v_role in ('owner','admin') then return true; end if;

  v_allowed := case v_role
    when 'manager' then array[
      'suppliers.read','suppliers.manage','purchasing.read','purchasing.manage','purchasing.receive',
      'crm.read','crm.manage','inventory.read','inventory.count','inventory.transfer','inventory.adjust',
      'orders.read','orders.manage','reports.read','integrations.read','automation.read'
    ]::text[]
    when 'warehouse_operator' then array[
      'inventory.read','inventory.count','inventory.transfer','purchasing.read','purchasing.receive'
    ]::text[]
    when 'inventory_clerk' then array[
      'inventory.read','inventory.count'
    ]::text[]
    when 'purchasing_agent' then array[
      'suppliers.read','suppliers.manage','purchasing.read','purchasing.manage','purchasing.receive','reports.read'
    ]::text[]
    when 'purchasing_manager' then array[
      'suppliers.read','suppliers.manage','purchasing.read','purchasing.manage','purchasing.approve',
      'purchasing.receive','purchasing.pay','reports.read'
    ]::text[]
    when 'finance_manager' then array[
      'suppliers.read','purchasing.read','purchasing.pay','finance.read','finance.manage',
      'finance.approve','finance.reconcile','reports.read','integrations.read'
    ]::text[]
    when 'accountant' then array[
      'purchasing.read','finance.read','finance.manage','finance.reconcile','reports.read'
    ]::text[]
    when 'sales_agent' then array[
      'crm.read','crm.manage','orders.read','reports.read'
    ]::text[]
    when 'customer_support' then array[
      'crm.read','crm.manage','orders.read'
    ]::text[]
    when 'analyst' then array[
      'reports.read','finance.read','purchasing.read','inventory.read'
    ]::text[]
    when 'cashier' then array[]::text[]
    else array[]::text[]
  end;

  return target_permission=any(v_allowed);
end;
$$;
revoke all on function commerce_private.has_workspace_permission(uuid,text) from public,anon;
grant execute on function commerce_private.has_workspace_permission(uuid,text) to authenticated;

create or replace function commerce_private.require_workspace_permission(
  target_workspace_id uuid,
  target_permission text
)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not commerce_private.has_workspace_permission(target_workspace_id,target_permission) then
    raise exception 'Not permitted: %',target_permission using errcode='42501';
  end if;
end;
$$;
revoke all on function commerce_private.require_workspace_permission(uuid,text) from public,anon;
grant execute on function commerce_private.require_workspace_permission(uuid,text) to authenticated;

create or replace function public.set_commerce_workspace_member_role(
  p_workspace_id uuid,
  p_user_id uuid,
  p_role text,
  p_custom_role_id uuid default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_previous_role text;
  v_owner_count integer;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'staff.manage');
  if p_user_id=v_actor then raise exception 'You cannot change your own workspace role' using errcode='42501'; end if;
  if p_role not in (
    'manager','cashier','staff','warehouse_operator','inventory_clerk',
    'purchasing_agent','purchasing_manager','finance_manager','accountant',
    'sales_agent','customer_support','analyst','custom'
  ) then
    if p_role not in ('admin','owner') then
      raise exception 'Unsupported workspace role' using errcode='22023';
    end if;
    if not commerce_private.has_workspace_role(p_workspace_id,array['owner']) then
      raise exception 'Only an owner may grant owner or admin access' using errcode='42501';
    end if;
  end if;
  if p_role='custom' and (p_custom_role_id is null or not exists (
    select 1 from public.commerce_workspace_roles r
    where r.id=p_custom_role_id and r.workspace_id=p_workspace_id and r.is_active
  )) then
    raise exception 'Select an active custom role in this workspace' using errcode='22023';
  end if;
  if p_role<>'custom' and p_custom_role_id is not null then
    raise exception 'A custom role id is only valid for a custom role' using errcode='22023';
  end if;

  select role into v_previous_role from public.commerce_workspace_members
  where workspace_id=p_workspace_id and user_id=p_user_id for update;
  if not found then raise exception 'Workspace member not found' using errcode='23503'; end if;
  if v_previous_role='owner' and p_role<>'owner' then
    select count(*) into v_owner_count from public.commerce_workspace_members
    where workspace_id=p_workspace_id and role='owner';
    if v_owner_count<=1 then raise exception 'A workspace must retain at least one owner' using errcode='23514'; end if;
    if not commerce_private.has_workspace_role(p_workspace_id,array['owner']) then
      raise exception 'Only an owner may demote another owner' using errcode='42501';
    end if;
  end if;

  update public.commerce_workspace_members
  set role=p_role,custom_role_id=p_custom_role_id
  where workspace_id=p_workspace_id and user_id=p_user_id;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'staff.role_changed','workspace_member',null,
    jsonb_build_object('member_user_id',p_user_id,'from_role',v_previous_role,'to_role',p_role,'custom_role_id',p_custom_role_id));
  return true;
end;
$$;
revoke all on function public.set_commerce_workspace_member_role(uuid,uuid,text,uuid) from public,anon;
grant execute on function public.set_commerce_workspace_member_role(uuid,uuid,text,uuid) to authenticated;

create or replace function public.create_commerce_workspace_role(
  p_workspace_id uuid,
  p_name text,
  p_slug text,
  p_description text,
  p_permissions text[]
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_role_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'staff.manage');
  if p_name is null or char_length(btrim(p_name)) not between 2 and 80
    or p_slug is null or p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    or coalesce(cardinality(p_permissions),0)=0
    or exists (select 1 from unnest(p_permissions) k where not exists (
      select 1 from public.commerce_permission_catalog c where c.permission_key=k
    )) then
    raise exception 'Custom role details or permissions are invalid' using errcode='22023';
  end if;
  insert into public.commerce_workspace_roles(workspace_id,name,slug,description,created_by)
  values (p_workspace_id,btrim(p_name),p_slug,nullif(btrim(p_description),''),v_actor)
  returning id into v_role_id;
  insert into public.commerce_workspace_role_permissions(workspace_id,role_id,permission_key,granted)
  select p_workspace_id,v_role_id,k,true from unnest(p_permissions) k
  on conflict (role_id,permission_key) do update set granted=true;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'staff.custom_role_created','workspace_role',v_role_id,
    jsonb_build_object('slug',p_slug,'permissions',p_permissions));
  return v_role_id;
end;
$$;
revoke all on function public.create_commerce_workspace_role(uuid,text,text,text,text[]) from public,anon;
grant execute on function public.create_commerce_workspace_role(uuid,text,text,text,text[]) to authenticated;

create or replace function public.set_commerce_member_permission_override(
  p_workspace_id uuid,
  p_user_id uuid,
  p_permission_key text,
  p_granted boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'staff.manage');
  if p_permission_key is null or not exists (
    select 1 from public.commerce_permission_catalog where permission_key=p_permission_key
  ) or not exists (
    select 1 from public.commerce_workspace_members
    where workspace_id=p_workspace_id and user_id=p_user_id
  ) then
    raise exception 'Permission or workspace member not found' using errcode='23503';
  end if;
  insert into public.commerce_member_permission_overrides(workspace_id,user_id,permission_key,granted,changed_by)
  values (p_workspace_id,p_user_id,p_permission_key,p_granted,v_actor)
  on conflict (workspace_id,user_id,permission_key) do update
    set granted=excluded.granted,changed_by=excluded.changed_by,updated_at=now();
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,metadata)
  values (p_workspace_id,v_actor,'staff.permission_override_changed','workspace_member',
    jsonb_build_object('member_user_id',p_user_id,'permission_key',p_permission_key,'granted',p_granted));
  return true;
end;
$$;
revoke all on function public.set_commerce_member_permission_override(uuid,uuid,text,boolean) from public,anon;
grant execute on function public.set_commerce_member_permission_override(uuid,uuid,text,boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Suppliers, purchasing, receiving, invoices and supplier payments
-- ---------------------------------------------------------------------------
create table public.commerce_suppliers (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 2 and 160),
  legal_name text,
  email text,
  phone text,
  website text,
  tax_id text,
  address jsonb not null default '{}'::jsonb check (jsonb_typeof(address)='object'),
  payment_terms_days integer not null default 30 check (payment_terms_days between 0 and 365),
  preferred_payment_method text,
  status text not null default 'active' check (status in ('active','inactive','blocked')),
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id,workspace_id),
  unique (workspace_id,display_name)
);
create index commerce_suppliers_workspace_status_idx on public.commerce_suppliers(workspace_id,status,display_name);

create table public.commerce_purchase_orders (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  supplier_id uuid not null,
  destination_location_id uuid not null,
  reference text not null,
  status text not null default 'draft' check (status in ('draft','pending_approval','approved','rejected','partially_received','received','overdue','cancelled')),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  subtotal_minor bigint not null default 0 check (subtotal_minor>=0),
  total_minor bigint not null default 0 check (total_minor>=0),
  requested_by uuid not null references auth.users(id) on delete restrict,
  approved_by uuid references auth.users(id) on delete set null,
  expected_at date,
  submitted_at timestamptz,
  approved_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (supplier_id,workspace_id) references public.commerce_suppliers(id,workspace_id),
  foreign key (destination_location_id,workspace_id) references public.commerce_inventory_locations(id,workspace_id),
  unique (workspace_id,reference),
  unique (id,workspace_id)
);
create index commerce_purchase_orders_workspace_status_idx on public.commerce_purchase_orders(workspace_id,status,created_at desc);
create index commerce_purchase_orders_expected_idx on public.commerce_purchase_orders(workspace_id,expected_at) where status in ('approved','partially_received');

create table public.commerce_purchase_order_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  purchase_order_id uuid not null,
  variant_id uuid not null,
  quantity_ordered integer not null check (quantity_ordered>0),
  quantity_received integer not null default 0 check (quantity_received>=0 and quantity_received<=quantity_ordered),
  unit_cost_minor bigint not null check (unit_cost_minor>=0),
  line_total_minor bigint generated always as (quantity_ordered::bigint*unit_cost_minor) stored,
  created_at timestamptz not null default now(),
  foreign key (purchase_order_id,workspace_id) references public.commerce_purchase_orders(id,workspace_id) on delete cascade,
  foreign key (variant_id,workspace_id) references public.commerce_product_variants(id,workspace_id),
  unique (id,workspace_id)
);
create index commerce_purchase_order_items_po_idx on public.commerce_purchase_order_items(workspace_id,purchase_order_id);

create table public.commerce_purchase_order_approvals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  purchase_order_id uuid not null,
  approver_user_id uuid not null references auth.users(id) on delete restrict,
  decision text not null check (decision in ('approved','rejected')),
  note text,
  decided_at timestamptz not null default now(),
  foreign key (purchase_order_id,workspace_id) references public.commerce_purchase_orders(id,workspace_id) on delete cascade,
  unique (purchase_order_id,approver_user_id)
);

create table public.commerce_purchase_receipts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  purchase_order_id uuid not null,
  reference text not null,
  received_by uuid not null references auth.users(id) on delete restrict,
  received_at timestamptz not null default now(),
  notes text,
  journal_entry_id uuid,
  unique (workspace_id,reference),
  unique (id,workspace_id),
  foreign key (purchase_order_id,workspace_id) references public.commerce_purchase_orders(id,workspace_id)
);
create table public.commerce_purchase_receipt_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  receipt_id uuid not null,
  purchase_order_item_id uuid not null,
  variant_id uuid not null,
  location_id uuid not null,
  quantity_received integer not null check (quantity_received>0),
  unit_cost_minor bigint not null check (unit_cost_minor>=0),
  foreign key (receipt_id,workspace_id) references public.commerce_purchase_receipts(id,workspace_id) on delete cascade,
  foreign key (purchase_order_item_id,workspace_id) references public.commerce_purchase_order_items(id,workspace_id),
  foreign key (variant_id,workspace_id) references public.commerce_product_variants(id,workspace_id),
  foreign key (location_id,workspace_id) references public.commerce_inventory_locations(id,workspace_id)
);

create table public.commerce_supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  supplier_id uuid not null,
  purchase_order_id uuid not null,
  invoice_number text not null check (char_length(btrim(invoice_number)) between 1 and 100),
  invoice_date date not null,
  due_date date,
  amount_minor bigint not null check (amount_minor>0),
  paid_minor bigint not null default 0 check (paid_minor>=0 and paid_minor<=amount_minor),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'posted' check (status in ('posted','partially_paid','paid','void')),
  journal_entry_id uuid,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id,supplier_id,invoice_number),
  unique (id,workspace_id),
  foreign key (supplier_id,workspace_id) references public.commerce_suppliers(id,workspace_id),
  foreign key (purchase_order_id,workspace_id) references public.commerce_purchase_orders(id,workspace_id)
);
create table public.commerce_supplier_payments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  supplier_invoice_id uuid not null,
  amount_minor bigint not null check (amount_minor>0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  payment_method text not null check (payment_method in ('bank_transfer','cash','card','other')),
  transaction_reference text not null check (char_length(btrim(transaction_reference)) between 1 and 180),
  cash_account_id uuid not null,
  paid_by uuid not null references auth.users(id) on delete restrict,
  paid_at timestamptz not null default now(),
  journal_entry_id uuid,
  created_at timestamptz not null default now(),
  foreign key (supplier_invoice_id,workspace_id) references public.commerce_supplier_invoices(id,workspace_id),
  unique (workspace_id,payment_method,transaction_reference)
);

-- ---------------------------------------------------------------------------
-- CRM relationship history and segments
-- ---------------------------------------------------------------------------
alter table public.commerce_customers
  add column if not exists lifecycle_stage text not null default 'customer'
    check (lifecycle_stage in ('lead','prospect','customer','vip','at_risk','inactive')),
  add column if not exists tags text[] not null default array[]::text[],
  add column if not exists source text,
  add column if not exists assigned_user_id uuid references auth.users(id) on delete set null,
  add column if not exists last_contact_at timestamptz;

create table public.commerce_customer_activities (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  customer_id uuid not null,
  activity_type text not null check (activity_type in ('note','call','email','meeting','support','follow_up','status_change')),
  subject text not null check (char_length(btrim(subject)) between 1 and 160),
  details text,
  occurred_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (customer_id,workspace_id) references public.commerce_customers(id,workspace_id) on delete cascade
);
create index commerce_customer_activities_history_idx on public.commerce_customer_activities(workspace_id,customer_id,occurred_at desc);

create table public.commerce_customer_segments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 100),
  description text,
  match_mode text not null default 'manual' check (match_mode in ('manual','tags','lifecycle_stage')),
  match_value text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (workspace_id,name),
  unique (id,workspace_id)
);
create table public.commerce_customer_segment_members (
  workspace_id uuid not null,
  segment_id uuid not null,
  customer_id uuid not null,
  added_by uuid references auth.users(id) on delete set null,
  added_at timestamptz not null default now(),
  primary key (segment_id,customer_id),
  foreign key (segment_id,workspace_id) references public.commerce_customer_segments(id,workspace_id) on delete cascade,
  foreign key (customer_id,workspace_id) references public.commerce_customers(id,workspace_id) on delete cascade
);

create or replace function public.add_commerce_customer_activity(
  p_workspace_id uuid,
  p_customer_id uuid,
  p_activity_type text,
  p_subject text,
  p_details text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid; v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'crm.manage');
  if p_activity_type not in ('note','call','email','meeting','support','follow_up','status_change')
    or p_subject is null or char_length(btrim(p_subject)) not between 1 and 160
    or (p_details is not null and char_length(p_details)>5000)
    or not exists (select 1 from public.commerce_customers c where c.id=p_customer_id and c.workspace_id=p_workspace_id) then
    raise exception 'Invalid customer activity' using errcode='22023';
  end if;
  insert into public.commerce_customer_activities(workspace_id,customer_id,activity_type,subject,details,created_by)
  values (p_workspace_id,p_customer_id,p_activity_type,btrim(p_subject),nullif(btrim(p_details),''),v_actor)
  returning id into v_id;
  update public.commerce_customers set last_contact_at=now(),updated_at=now()
  where id=p_customer_id and workspace_id=p_workspace_id;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'crm.activity_added','customer_activity',v_id,jsonb_build_object('customer_id',p_customer_id,'activity_type',p_activity_type));
  return v_id;
end;
$$;
revoke all on function public.add_commerce_customer_activity(uuid,uuid,text,text,text) from public,anon;
grant execute on function public.add_commerce_customer_activity(uuid,uuid,text,text,text) to authenticated;

create or replace function public.create_commerce_customer_segment(
  p_workspace_id uuid,p_name text,p_description text,p_match_mode text,p_match_value text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid; v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'crm.manage');
  if p_name is null or char_length(btrim(p_name)) not between 2 and 100
    or p_match_mode not in ('manual','tags','lifecycle_stage')
    or (p_match_mode<>'manual' and nullif(btrim(p_match_value),'') is null) then
    raise exception 'Invalid customer segment' using errcode='22023';
  end if;
  insert into public.commerce_customer_segments(workspace_id,name,description,match_mode,match_value,created_by)
  values (p_workspace_id,btrim(p_name),nullif(btrim(p_description),''),p_match_mode,nullif(btrim(p_match_value),''),v_actor)
  returning id into v_id;
  if p_match_mode='tags' then
    insert into public.commerce_customer_segment_members(workspace_id,segment_id,customer_id,added_by)
    select p_workspace_id,v_id,c.id,v_actor from public.commerce_customers c
    where c.workspace_id=p_workspace_id and lower(coalesce(p_match_value,''))=any(
      select lower(x) from unnest(c.tags) x
    )
    on conflict do nothing;
  elsif p_match_mode='lifecycle_stage' then
    insert into public.commerce_customer_segment_members(workspace_id,segment_id,customer_id,added_by)
    select p_workspace_id,v_id,c.id,v_actor from public.commerce_customers c
    where c.workspace_id=p_workspace_id and c.lifecycle_stage=p_match_value
    on conflict do nothing;
  end if;
  return v_id;
end;
$$;
revoke all on function public.create_commerce_customer_segment(uuid,text,text,text,text) from public,anon;
grant execute on function public.create_commerce_customer_segment(uuid,text,text,text,text) to authenticated;

-- ---------------------------------------------------------------------------
-- Accounting ledger, expenses and bank reconciliation
-- ---------------------------------------------------------------------------
create table public.commerce_chart_of_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  code text not null check (code ~ '^[0-9]{3,6}$'),
  name text not null,
  account_type text not null check (account_type in ('asset','liability','equity','revenue','expense')),
  normal_balance text not null check (normal_balance in ('debit','credit')),
  is_system boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (workspace_id,code),
  unique (id,workspace_id)
);
create index commerce_chart_of_accounts_workspace_type_idx on public.commerce_chart_of_accounts(workspace_id,account_type,code);

create table public.commerce_journal_entries (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  entry_number bigint generated always as identity,
  entry_date date not null default current_date,
  description text not null check (char_length(btrim(description)) between 2 and 240),
  reference text,
  source_type text not null default 'manual',
  source_id uuid,
  status text not null default 'posted' check (status in ('posted','reversed')),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  created_by uuid references auth.users(id) on delete set null,
  posted_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (id,workspace_id),
  unique (workspace_id,source_type,source_id)
);
create index commerce_journal_entries_workspace_date_idx on public.commerce_journal_entries(workspace_id,entry_date desc,entry_number desc);

create table public.commerce_journal_lines (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  journal_entry_id uuid not null,
  account_id uuid not null,
  description text,
  debit_minor bigint not null default 0 check (debit_minor>=0),
  credit_minor bigint not null default 0 check (credit_minor>=0),
  created_at timestamptz not null default now(),
  check ((debit_minor>0 and credit_minor=0) or (credit_minor>0 and debit_minor=0)),
  foreign key (journal_entry_id,workspace_id) references public.commerce_journal_entries(id,workspace_id) on delete restrict,
  foreign key (account_id,workspace_id) references public.commerce_chart_of_accounts(id,workspace_id) on delete restrict
);
create index commerce_journal_lines_entry_idx on public.commerce_journal_lines(workspace_id,journal_entry_id);
create index commerce_journal_lines_account_idx on public.commerce_journal_lines(workspace_id,account_id,created_at desc);
alter table public.commerce_journal_lines
  add constraint commerce_journal_lines_id_workspace_unique unique (id,workspace_id);
alter table public.commerce_supplier_payments
  add constraint commerce_supplier_payments_cash_account_fk
  foreign key (cash_account_id,workspace_id) references public.commerce_chart_of_accounts(id,workspace_id);
create or replace function commerce_private.seed_commerce_chart_of_accounts()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.commerce_chart_of_accounts(workspace_id,code,name,account_type,normal_balance,is_system)
  values
    (new.id,'1000','Cash and bank','asset','debit',true),
    (new.id,'1010','Payment processor clearing','asset','debit',true),
    (new.id,'1200','Inventory asset','asset','debit',true),
    (new.id,'2000','Accounts payable','liability','credit',true),
    (new.id,'2010','Goods received not invoiced','liability','credit',true),
    (new.id,'3000','Owner equity','equity','credit',true),
    (new.id,'4000','Sales revenue','revenue','credit',true),
    (new.id,'5000','Cost of goods sold','expense','debit',true),
    (new.id,'5100','Inventory adjustments and shrinkage','expense','debit',true),
    (new.id,'6000','Operating expenses','expense','debit',true),
    (new.id,'6100','Bank and payment fees','expense','debit',true)
  on conflict (workspace_id,code) do nothing;
  return new;
end;
$$;
drop trigger if exists commerce_seed_chart_of_accounts on public.commerce_workspaces;
create trigger commerce_seed_chart_of_accounts after insert on public.commerce_workspaces
for each row execute function commerce_private.seed_commerce_chart_of_accounts();
insert into public.commerce_chart_of_accounts(workspace_id,code,name,account_type,normal_balance,is_system)
select w.id,a.code,a.name,a.account_type,a.normal_balance,true
from public.commerce_workspaces w
cross join (values
 ('1000','Cash and bank','asset','debit'),
 ('1010','Payment processor clearing','asset','debit'),
 ('1200','Inventory asset','asset','debit'),
 ('2000','Accounts payable','liability','credit'),
 ('2010','Goods received not invoiced','liability','credit'),
 ('3000','Owner equity','equity','credit'),
 ('4000','Sales revenue','revenue','credit'),
 ('5000','Cost of goods sold','expense','debit'),
 ('5100','Inventory adjustments and shrinkage','expense','debit'),
 ('6000','Operating expenses','expense','debit'),
 ('6100','Bank and payment fees','expense','debit')
) as a(code,name,account_type,normal_balance)
on conflict (workspace_id,code) do nothing;

alter table public.commerce_product_variants
  add column if not exists cost_minor bigint not null default 0 check (cost_minor>=0);
alter table public.commerce_order_items
  add column if not exists unit_cost_minor bigint not null default 0 check (unit_cost_minor>=0);
update public.commerce_order_items oi
set unit_cost_minor=pv.cost_minor
from public.commerce_product_variants pv
where pv.id=oi.variant_id and pv.workspace_id=oi.workspace_id and oi.unit_cost_minor=0 and pv.cost_minor>0;

create or replace function commerce_private.snapshot_order_item_cost()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.unit_cost_minor=0 then
    select pv.cost_minor into new.unit_cost_minor
    from public.commerce_product_variants pv
    where pv.id=new.variant_id and pv.workspace_id=new.workspace_id;
    new.unit_cost_minor:=coalesce(new.unit_cost_minor,0);
  end if;
  return new;
end;
$$;
drop trigger if exists commerce_snapshot_order_item_cost on public.commerce_order_items;
create trigger commerce_snapshot_order_item_cost before insert on public.commerce_order_items
for each row execute function commerce_private.snapshot_order_item_cost();

create or replace function commerce_private.create_journal_entry_internal(
  p_workspace_id uuid,
  p_entry_date date,
  p_description text,
  p_reference text,
  p_source_type text,
  p_source_id uuid,
  p_currency text,
  p_lines jsonb,
  p_actor uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_entry_id uuid;
  v_debits bigint;
  v_credits bigint;
  v_count integer;
begin
  if p_lines is null or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<2 then
    raise exception 'A journal entry needs at least two lines' using errcode='22023';
  end if;
  select count(*),
    coalesce(sum((x->>'debit_minor')::bigint),0),
    coalesce(sum((x->>'credit_minor')::bigint),0)
  into v_count,v_debits,v_credits
  from jsonb_array_elements(p_lines) x;
  if v_count<2 or v_debits<=0 or v_debits<>v_credits then
    raise exception 'Journal entry is not balanced' using errcode='23514';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) x
    where coalesce((x->>'debit_minor')::bigint,0)<0
       or coalesce((x->>'credit_minor')::bigint,0)<0
       or (coalesce((x->>'debit_minor')::bigint,0)>0 and coalesce((x->>'credit_minor')::bigint,0)>0)
       or not exists (
         select 1 from public.commerce_chart_of_accounts a
         where a.id=(x->>'account_id')::uuid and a.workspace_id=p_workspace_id and a.is_active
       )
  ) then
    raise exception 'Journal line contains an invalid account or amount' using errcode='23514';
  end if;

  insert into public.commerce_journal_entries(
    workspace_id,entry_date,description,reference,source_type,source_id,currency,created_by,status
  )
  values (
    p_workspace_id,coalesce(p_entry_date,current_date),btrim(p_description),nullif(btrim(p_reference),''),
    coalesce(nullif(p_source_type,''),'manual'),p_source_id,upper(p_currency),p_actor,'posted'
  )
  on conflict (workspace_id,source_type,source_id) do nothing
  returning id into v_entry_id;

  if v_entry_id is null then
    select id into v_entry_id from public.commerce_journal_entries
    where workspace_id=p_workspace_id and source_type=coalesce(nullif(p_source_type,''),'manual')
      and source_id=p_source_id;
    if v_entry_id is not null then return v_entry_id; end if;
  end if;

  insert into public.commerce_journal_lines(workspace_id,journal_entry_id,account_id,description,debit_minor,credit_minor)
  select p_workspace_id,v_entry_id,(x->>'account_id')::uuid,nullif(x->>'description',''),
    coalesce((x->>'debit_minor')::bigint,0),coalesce((x->>'credit_minor')::bigint,0)
  from jsonb_array_elements(p_lines) x;
  return v_entry_id;
end;
$$;
revoke all on function commerce_private.create_journal_entry_internal(uuid,date,text,text,text,uuid,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function commerce_private.create_journal_entry_internal(uuid,date,text,text,text,uuid,text,jsonb,uuid) to service_role;

create or replace function public.create_commerce_journal_entry(
  p_workspace_id uuid,
  p_entry_date date,
  p_description text,
  p_reference text,
  p_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid()); v_currency text; v_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'finance.manage');
  select default_currency into v_currency from public.commerce_workspaces where id=p_workspace_id;
  v_id:=commerce_private.create_journal_entry_internal(
    p_workspace_id,p_entry_date,p_description,p_reference,'manual',gen_random_uuid(),v_currency,p_lines,v_actor
  );
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id)
  values (p_workspace_id,v_actor,'finance.journal_posted','journal_entry',v_id);
  return v_id;
end;
$$;
revoke all on function public.create_commerce_journal_entry(uuid,date,text,text,jsonb) from public,anon;
grant execute on function public.create_commerce_journal_entry(uuid,date,text,text,jsonb) to authenticated;

create or replace function commerce_private.post_order_financial_journals()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_currency text;
  v_payment_account uuid;
  v_revenue_account uuid;
  v_inventory_account uuid;
  v_cogs_account uuid;
  v_cost bigint;
  v_lines jsonb;
  v_provider text;
begin
  select w.default_currency into v_currency from public.commerce_workspaces w where w.id=new.workspace_id;
  select id into v_revenue_account from public.commerce_chart_of_accounts where workspace_id=new.workspace_id and code='4000';
  select id into v_inventory_account from public.commerce_chart_of_accounts where workspace_id=new.workspace_id and code='1200';
  select id into v_cogs_account from public.commerce_chart_of_accounts where workspace_id=new.workspace_id and code='5000';

  if new.payment_status='paid' and old.payment_status is distinct from 'paid' and new.total_minor>0 then
    select pa.provider into v_provider
    from public.commerce_payment_attempts pa
    where pa.workspace_id=new.workspace_id and pa.order_id=new.id and pa.status='succeeded'
    order by pa.created_at desc limit 1;
    select id into v_payment_account
    from public.commerce_chart_of_accounts
    where workspace_id=new.workspace_id and code=case when v_provider='cash' then '1000' else '1010' end;
    if v_payment_account is not null and v_revenue_account is not null then
      v_lines:=jsonb_build_array(
        jsonb_build_object('account_id',v_payment_account,'debit_minor',new.total_minor,'credit_minor',0,'description','Verified order payment'),
        jsonb_build_object('account_id',v_revenue_account,'debit_minor',0,'credit_minor',new.total_minor,'description','Sales revenue')
      );
      perform commerce_private.create_journal_entry_internal(
        new.workspace_id,current_date,'Verified sales payment '||new.order_number,new.order_number,
        'order_payment',new.id,v_currency,v_lines,null
      );
    end if;
  end if;

  if new.status='fulfilled' and old.status is distinct from 'fulfilled' then
    select coalesce(sum(oi.quantity::bigint*oi.unit_cost_minor),0) into v_cost
    from public.commerce_order_items oi
    where oi.workspace_id=new.workspace_id and oi.order_id=new.id;
    if v_cost>0 and v_inventory_account is not null and v_cogs_account is not null then
      v_lines:=jsonb_build_array(
        jsonb_build_object('account_id',v_cogs_account,'debit_minor',v_cost,'credit_minor',0,'description','Cost of goods sold'),
        jsonb_build_object('account_id',v_inventory_account,'debit_minor',0,'credit_minor',v_cost,'description','Inventory relieved on fulfilment')
      );
      perform commerce_private.create_journal_entry_internal(
        new.workspace_id,current_date,'COGS for fulfilled order '||new.order_number,new.order_number,
        'order_cogs',new.id,v_currency,v_lines,null
      );
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists commerce_post_order_financial_journals on public.commerce_orders;
create trigger commerce_post_order_financial_journals
after update of payment_status,status on public.commerce_orders
for each row execute function commerce_private.post_order_financial_journals();

create or replace function commerce_private.prevent_posted_journal_mutation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_status text;
begin
  if tg_table_name='commerce_journal_entries' then
    v_status:=old.status;
  else
    select status into v_status from public.commerce_journal_entries
    where id=old.journal_entry_id and workspace_id=old.workspace_id;
  end if;
  if v_status='posted' then
    raise exception 'Posted journal entries are immutable; post a reversing entry instead' using errcode='55000';
  end if;
  return case when tg_op='DELETE' then old else new end;
end;
$$;
drop trigger if exists commerce_journal_entries_immutable on public.commerce_journal_entries;
create trigger commerce_journal_entries_immutable before update or delete on public.commerce_journal_entries
for each row execute function commerce_private.prevent_posted_journal_mutation();
drop trigger if exists commerce_journal_lines_immutable on public.commerce_journal_lines;
create trigger commerce_journal_lines_immutable before update or delete on public.commerce_journal_lines
for each row execute function commerce_private.prevent_posted_journal_mutation();

create table public.commerce_expenses (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  expense_date date not null default current_date,
  vendor text,
  description text not null check (char_length(btrim(description)) between 2 and 240),
  category_account_id uuid not null,
  payment_account_id uuid not null,
  amount_minor bigint not null check (amount_minor>0),
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  receipt_reference text,
  status text not null default 'pending_approval' check (status in ('pending_approval','paid','rejected')),
  submitted_by uuid not null references auth.users(id) on delete restrict,
  approved_by uuid references auth.users(id) on delete set null,
  journal_entry_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (category_account_id,workspace_id) references public.commerce_chart_of_accounts(id,workspace_id),
  foreign key (payment_account_id,workspace_id) references public.commerce_chart_of_accounts(id,workspace_id),
  unique (id,workspace_id)
);
create index commerce_expenses_workspace_date_idx on public.commerce_expenses(workspace_id,expense_date desc);

create or replace function public.create_commerce_expense(
  p_workspace_id uuid,p_expense_date date,p_vendor text,p_description text,
  p_category_account_id uuid,p_payment_account_id uuid,p_amount_minor bigint,p_receipt_reference text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid()); v_currency text; v_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'finance.manage');
  select default_currency into v_currency from public.commerce_workspaces where id=p_workspace_id;
  if p_amount_minor is null or p_amount_minor<=0 or p_description is null
    or char_length(btrim(p_description)) not between 2 and 240
    or not exists (select 1 from public.commerce_chart_of_accounts a where a.id=p_category_account_id and a.workspace_id=p_workspace_id and a.account_type='expense' and a.is_active)
    or not exists (select 1 from public.commerce_chart_of_accounts a where a.id=p_payment_account_id and a.workspace_id=p_workspace_id and a.account_type in ('asset','liability') and a.is_active) then
    raise exception 'Expense details or accounts are invalid' using errcode='22023';
  end if;
  insert into public.commerce_expenses(workspace_id,expense_date,vendor,description,category_account_id,payment_account_id,amount_minor,currency,receipt_reference,submitted_by)
  values (p_workspace_id,coalesce(p_expense_date,current_date),nullif(btrim(p_vendor),''),btrim(p_description),p_category_account_id,p_payment_account_id,p_amount_minor,v_currency,nullif(btrim(p_receipt_reference),''),v_actor)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.create_commerce_expense(uuid,date,text,text,uuid,uuid,bigint,text) from public,anon;
grant execute on function public.create_commerce_expense(uuid,date,text,text,uuid,uuid,bigint,text) to authenticated;

create or replace function public.approve_and_post_commerce_expense(p_workspace_id uuid,p_expense_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid()); v_expense public.commerce_expenses%rowtype; v_lines jsonb; v_journal uuid;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'finance.approve');
  select * into v_expense from public.commerce_expenses
  where id=p_expense_id and workspace_id=p_workspace_id for update;
  if not found or v_expense.status<>'pending_approval' then raise exception 'Expense is not awaiting approval' using errcode='23514'; end if;
  if v_expense.submitted_by=v_actor then raise exception 'A different authorised user must approve this expense' using errcode='42501'; end if;
  v_lines:=jsonb_build_array(
    jsonb_build_object('account_id',v_expense.category_account_id,'debit_minor',v_expense.amount_minor,'credit_minor',0,'description',v_expense.description),
    jsonb_build_object('account_id',v_expense.payment_account_id,'debit_minor',0,'credit_minor',v_expense.amount_minor,'description','Expense settlement')
  );
  v_journal:=commerce_private.create_journal_entry_internal(
    p_workspace_id,v_expense.expense_date,v_expense.description,v_expense.receipt_reference,
    'expense',v_expense.id,v_expense.currency,v_lines,v_actor
  );
  update public.commerce_expenses set status='paid',approved_by=v_actor,journal_entry_id=v_journal,updated_at=now()
  where id=p_expense_id and workspace_id=p_workspace_id;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id)
  values (p_workspace_id,v_actor,'finance.expense_posted','expense',p_expense_id);
  return v_journal;
end;
$$;
revoke all on function public.approve_and_post_commerce_expense(uuid,uuid) from public,anon;
grant execute on function public.approve_and_post_commerce_expense(uuid,uuid) to authenticated;

create table public.commerce_bank_accounts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  name text not null,
  bank_name text,
  account_last4 char(4),
  ledger_account_id uuid not null,
  currency char(3) not null check (currency ~ '^[A-Z]{3}$'),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  foreign key (ledger_account_id,workspace_id) references public.commerce_chart_of_accounts(id,workspace_id),
  unique (id,workspace_id)
);
create table public.commerce_bank_reconciliations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  bank_account_id uuid not null,
  period_start date not null,
  period_end date not null,
  statement_opening_minor bigint not null,
  statement_closing_minor bigint not null,
  status text not null default 'in_progress' check (status in ('in_progress','completed')),
  completed_by uuid references auth.users(id) on delete set null,
  completed_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (period_end>=period_start),
  foreign key (bank_account_id,workspace_id) references public.commerce_bank_accounts(id,workspace_id),
  unique (id,workspace_id)
);
create table public.commerce_bank_statement_lines (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  reconciliation_id uuid not null,
  transaction_date date not null,
  description text not null,
  amount_minor bigint not null check (amount_minor<>0),
  transaction_reference text,
  matched_journal_line_id uuid,
  matched_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (reconciliation_id,workspace_id) references public.commerce_bank_reconciliations(id,workspace_id) on delete cascade,
  unique (id,workspace_id)
);
alter table public.commerce_bank_statement_lines
  add constraint commerce_bank_statement_lines_journal_fk
  foreign key (matched_journal_line_id,workspace_id)
  references public.commerce_journal_lines(id,workspace_id);

create or replace function public.create_commerce_bank_reconciliation(
  p_workspace_id uuid,p_bank_account_id uuid,p_period_start date,p_period_end date,
  p_opening_minor bigint,p_closing_minor bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid()); v_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'finance.reconcile');
  if p_period_end<p_period_start or not exists (
    select 1 from public.commerce_bank_accounts b where b.id=p_bank_account_id and b.workspace_id=p_workspace_id and b.is_active
  ) then raise exception 'Invalid bank account or reconciliation period' using errcode='22023'; end if;
  insert into public.commerce_bank_reconciliations(workspace_id,bank_account_id,period_start,period_end,statement_opening_minor,statement_closing_minor,created_by)
  values (p_workspace_id,p_bank_account_id,p_period_start,p_period_end,p_opening_minor,p_closing_minor,v_actor)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.create_commerce_bank_reconciliation(uuid,uuid,date,date,bigint,bigint) from public,anon;
grant execute on function public.create_commerce_bank_reconciliation(uuid,uuid,date,date,bigint,bigint) to authenticated;

create or replace function public.add_commerce_bank_statement_line(
  p_workspace_id uuid,p_reconciliation_id uuid,p_transaction_date date,p_description text,
  p_amount_minor bigint,p_transaction_reference text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid()); v_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'finance.reconcile');
  if p_amount_minor=0 or p_description is null or char_length(btrim(p_description)) not between 1 and 240
    or not exists (select 1 from public.commerce_bank_reconciliations r where r.id=p_reconciliation_id and r.workspace_id=p_workspace_id and r.status='in_progress') then
    raise exception 'Invalid statement line or completed reconciliation' using errcode='22023';
  end if;
  insert into public.commerce_bank_statement_lines(workspace_id,reconciliation_id,transaction_date,description,amount_minor,transaction_reference)
  values (p_workspace_id,p_reconciliation_id,p_transaction_date,btrim(p_description),p_amount_minor,nullif(btrim(p_transaction_reference),''))
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.add_commerce_bank_statement_line(uuid,uuid,date,text,bigint,text) from public,anon;
grant execute on function public.add_commerce_bank_statement_line(uuid,uuid,date,text,bigint,text) to authenticated;

create or replace function public.match_commerce_bank_statement_line(
  p_workspace_id uuid,p_statement_line_id uuid,p_journal_line_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid()); v_recon public.commerce_bank_reconciliations%rowtype;
  v_statement public.commerce_bank_statement_lines%rowtype; v_bank_account uuid; v_expected bigint;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'finance.reconcile');
  select * into v_statement from public.commerce_bank_statement_lines
  where id=p_statement_line_id and workspace_id=p_workspace_id for update;
  if not found or v_statement.matched_journal_line_id is not null then raise exception 'Statement line is missing or already matched' using errcode='23514'; end if;
  select * into v_recon from public.commerce_bank_reconciliations
  where id=v_statement.reconciliation_id and workspace_id=p_workspace_id and status='in_progress' for update;
  if not found then raise exception 'Reconciliation is not open' using errcode='23514'; end if;
  select b.ledger_account_id into v_bank_account from public.commerce_bank_accounts b
  where b.id=v_recon.bank_account_id and b.workspace_id=p_workspace_id;
  select jl.debit_minor-jl.credit_minor into v_expected
  from public.commerce_journal_lines jl
  join public.commerce_journal_entries je on je.id=jl.journal_entry_id and je.workspace_id=jl.workspace_id
  where jl.id=p_journal_line_id and jl.workspace_id=p_workspace_id
    and jl.account_id=v_bank_account and je.status='posted'
    and je.entry_date between v_recon.period_start and v_recon.period_end;
  if not found or v_expected<>v_statement.amount_minor
    or exists (select 1 from public.commerce_bank_statement_lines x where x.matched_journal_line_id=p_journal_line_id) then
    raise exception 'Statement amount does not match an unmatched journal line for this bank account' using errcode='23514';
  end if;
  update public.commerce_bank_statement_lines
  set matched_journal_line_id=p_journal_line_id,matched_at=now()
  where id=p_statement_line_id and workspace_id=p_workspace_id;
  return true;
end;
$$;
revoke all on function public.match_commerce_bank_statement_line(uuid,uuid,uuid) from public,anon;
grant execute on function public.match_commerce_bank_statement_line(uuid,uuid,uuid) to authenticated;

create or replace function public.complete_commerce_bank_reconciliation(p_workspace_id uuid,p_reconciliation_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid()); v_unmatched integer; v_total bigint; v_recon public.commerce_bank_reconciliations%rowtype;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'finance.reconcile');
  select * into v_recon from public.commerce_bank_reconciliations
  where id=p_reconciliation_id and workspace_id=p_workspace_id and status='in_progress' for update;
  if not found then raise exception 'Reconciliation not found or already completed' using errcode='23514'; end if;
  select count(*),coalesce(sum(amount_minor),0) into v_unmatched,v_total
  from public.commerce_bank_statement_lines
  where reconciliation_id=p_reconciliation_id and workspace_id=p_workspace_id
    and matched_journal_line_id is null;
  if v_unmatched>0 then raise exception 'Every statement line must be matched before completion' using errcode='23514'; end if;
  update public.commerce_bank_reconciliations set status='completed',completed_by=v_actor,completed_at=now()
  where id=p_reconciliation_id and workspace_id=p_workspace_id;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'finance.bank_reconciliation_completed','bank_reconciliation',p_reconciliation_id,
    jsonb_build_object('statement_lines',(
      select count(*) from public.commerce_bank_statement_lines where reconciliation_id=p_reconciliation_id
    )));
  return true;
end;
$$;
revoke all on function public.complete_commerce_bank_reconciliation(uuid,uuid) from public,anon;
grant execute on function public.complete_commerce_bank_reconciliation(uuid,uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Purchasing RPCs: two-person approval and controlled goods receiving
-- ---------------------------------------------------------------------------
create or replace function public.create_commerce_supplier(
  p_workspace_id uuid,p_display_name text,p_legal_name text,p_email text,p_phone text,
  p_website text,p_tax_id text,p_payment_terms_days integer,p_notes text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid()); v_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'suppliers.manage');
  if p_display_name is null or char_length(btrim(p_display_name)) not between 2 and 160
    or coalesce(p_payment_terms_days,30) not between 0 and 365 then
    raise exception 'Supplier details are invalid' using errcode='22023';
  end if;
  insert into public.commerce_suppliers(workspace_id,display_name,legal_name,email,phone,website,tax_id,payment_terms_days,notes,created_by)
  values (p_workspace_id,btrim(p_display_name),nullif(btrim(p_legal_name),''),nullif(lower(btrim(p_email)),''),nullif(btrim(p_phone),''),
    nullif(btrim(p_website),''),nullif(btrim(p_tax_id),''),coalesce(p_payment_terms_days,30),nullif(btrim(p_notes),''),v_actor)
  returning id into v_id;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id)
  values (p_workspace_id,v_actor,'supplier.created','supplier',v_id);
  return v_id;
end;
$$;
revoke all on function public.create_commerce_supplier(uuid,text,text,text,text,text,text,integer,text) from public,anon;
grant execute on function public.create_commerce_supplier(uuid,text,text,text,text,text,text,integer,text) to authenticated;

create or replace function public.create_commerce_purchase_order(
  p_workspace_id uuid,p_supplier_id uuid,p_destination_location_id uuid,
  p_expected_at date,p_notes text,p_lines jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid()); v_id uuid; v_reference text; v_currency text; v_total bigint;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'purchasing.manage');
  select default_currency into v_currency from public.commerce_workspaces where id=p_workspace_id;
  if not exists (select 1 from public.commerce_suppliers s where s.id=p_supplier_id and s.workspace_id=p_workspace_id and s.status='active')
    or not exists (select 1 from public.commerce_inventory_locations l where l.id=p_destination_location_id and l.workspace_id=p_workspace_id)
    or p_lines is null or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>100 then
    raise exception 'Purchase order supplier, destination or line items are invalid' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_lines) x
    where coalesce((x->>'quantity')::integer,0)<=0
      or coalesce((x->>'unit_cost_minor')::bigint,-1)<0
      or not exists (
        select 1 from public.commerce_product_variants v
        where v.id=(x->>'variant_id')::uuid and v.workspace_id=p_workspace_id
      )
  ) then raise exception 'Purchase order contains an invalid product, quantity or cost' using errcode='22023'; end if;
  select sum((x->>'quantity')::bigint*(x->>'unit_cost_minor')::bigint)
  into v_total from jsonb_array_elements(p_lines) x;
  if v_total is null or v_total<=0 then raise exception 'Purchase order total must be positive' using errcode='22023'; end if;

  v_reference:='PO-'||to_char(now(),'YYYYMMDD')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  insert into public.commerce_purchase_orders(workspace_id,supplier_id,destination_location_id,reference,currency,subtotal_minor,total_minor,requested_by,expected_at,notes)
  values (p_workspace_id,p_supplier_id,p_destination_location_id,v_reference,v_currency,v_total,v_total,v_actor,p_expected_at,nullif(btrim(p_notes),'')) returning id into v_id;

  insert into public.commerce_purchase_order_items(workspace_id,purchase_order_id,variant_id,quantity_ordered,unit_cost_minor)
  select p_workspace_id,v_id,(x->>'variant_id')::uuid,(x->>'quantity')::integer,(x->>'unit_cost_minor')::bigint
  from jsonb_array_elements(p_lines) x;

  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'purchasing.po_created','purchase_order',v_id,jsonb_build_object('reference',v_reference,'total_minor',v_total));
  return v_id;
end;
$$;
revoke all on function public.create_commerce_purchase_order(uuid,uuid,uuid,date,text,jsonb) from public,anon;
grant execute on function public.create_commerce_purchase_order(uuid,uuid,uuid,date,text,jsonb) to authenticated;

create or replace function public.submit_commerce_purchase_order(p_workspace_id uuid,p_purchase_order_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid()); v_status text;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'purchasing.manage');
  select status into v_status from public.commerce_purchase_orders where id=p_purchase_order_id and workspace_id=p_workspace_id for update;
  if not found or v_status<>'draft' then raise exception 'Purchase order is not a draft' using errcode='23514'; end if;
  update public.commerce_purchase_orders set status='pending_approval',submitted_at=now(),updated_at=now()
  where id=p_purchase_order_id and workspace_id=p_workspace_id;
  return true;
end;
$$;
revoke all on function public.submit_commerce_purchase_order(uuid,uuid) from public,anon;
grant execute on function public.submit_commerce_purchase_order(uuid,uuid) to authenticated;

create or replace function public.decide_commerce_purchase_order(
  p_workspace_id uuid,p_purchase_order_id uuid,p_decision text,p_note text default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid()); v_requester uuid; v_status text;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'purchasing.approve');
  if p_decision not in ('approved','rejected') then raise exception 'Decision must be approved or rejected' using errcode='22023'; end if;
  select requested_by,status into v_requester,v_status from public.commerce_purchase_orders
  where id=p_purchase_order_id and workspace_id=p_workspace_id for update;
  if not found or v_status<>'pending_approval' then raise exception 'Purchase order is not awaiting approval' using errcode='23514'; end if;
  if v_requester=v_actor then raise exception 'The requester cannot approve their own purchase order' using errcode='42501'; end if;
  insert into public.commerce_purchase_order_approvals(workspace_id,purchase_order_id,approver_user_id,decision,note)
  values (p_workspace_id,p_purchase_order_id,v_actor,p_decision,nullif(btrim(p_note),'')) ;
  update public.commerce_purchase_orders set status=case when p_decision='approved' then 'approved' else 'rejected' end,
    approved_by=case when p_decision='approved' then v_actor else null end,
    approved_at=case when p_decision='approved' then now() else null end,updated_at=now()
  where id=p_purchase_order_id and workspace_id=p_workspace_id;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'purchasing.po_'||p_decision,'purchase_order',p_purchase_order_id,jsonb_build_object('note',p_note));
  return true;
end;
$$;
revoke all on function public.decide_commerce_purchase_order(uuid,uuid,text,text) from public,anon;
grant execute on function public.decide_commerce_purchase_order(uuid,uuid,text,text) to authenticated;

create or replace function public.receive_commerce_purchase_order(
  p_workspace_id uuid,p_purchase_order_id uuid,p_lines jsonb,p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_po public.commerce_purchase_orders%rowtype;
  v_receipt uuid;
  v_reference text;
  v_line record;
  v_item_id uuid;
  v_receive_quantity integer;
  v_variant_id uuid;
  v_quantity_ordered integer;
  v_quantity_received integer;
  v_unit_cost bigint;
  v_total bigint:=0;
  v_inventory_account uuid;
  v_grni_account uuid;
  v_currency text;
  v_lines jsonb;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'purchasing.receive');
  select * into v_po from public.commerce_purchase_orders
  where id=p_purchase_order_id and workspace_id=p_workspace_id for update;
  if not found or v_po.status not in ('approved','partially_received','overdue') then
    raise exception 'Only approved purchase orders can be received' using errcode='23514';
  end if;
  if p_lines is null or jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>100 then
    raise exception 'Receipt requires one or more lines' using errcode='22023';
  end if;
  v_reference:='GRN-'||to_char(now(),'YYYYMMDD')||'-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
  insert into public.commerce_purchase_receipts(workspace_id,purchase_order_id,reference,received_by,notes)
  values (p_workspace_id,p_purchase_order_id,v_reference,v_actor,nullif(btrim(p_notes),'')) returning id into v_receipt;

  for v_line in
    select (x->>'item_id')::uuid as item_id,(x->>'quantity')::integer as quantity
    from jsonb_array_elements(p_lines) x
  loop
    v_item_id:=v_line.item_id;
    v_receive_quantity:=v_line.quantity;
    if v_receive_quantity is null or v_receive_quantity<=0 then raise exception 'Receipt quantity must be positive' using errcode='22023'; end if;
    select oi.variant_id,oi.quantity_ordered,oi.quantity_received,oi.unit_cost_minor
    into v_variant_id,v_quantity_ordered,v_quantity_received,v_unit_cost
    from public.commerce_purchase_order_items oi
    where oi.id=v_item_id and oi.purchase_order_id=p_purchase_order_id and oi.workspace_id=p_workspace_id
    for update;
    if not found or v_receive_quantity>v_quantity_ordered-v_quantity_received then
      raise exception 'Receipt exceeds the outstanding ordered quantity' using errcode='23514';
    end if;

    update public.commerce_purchase_order_items
    set quantity_received=quantity_received+v_receive_quantity
    where id=v_item_id and workspace_id=p_workspace_id;

    insert into public.commerce_inventory_levels(workspace_id,variant_id,location_id,quantity_on_hand,quantity_reserved)
    values (p_workspace_id,v_variant_id,v_po.destination_location_id,v_receive_quantity,0)
    on conflict (variant_id,location_id) do update
      set quantity_on_hand=public.commerce_inventory_levels.quantity_on_hand+excluded.quantity_on_hand,
          updated_at=now();

    insert into public.commerce_inventory_adjustments(workspace_id,variant_id,location_id,delta,reason,actor_user_id)
    values (p_workspace_id,v_variant_id,v_po.destination_location_id,v_receive_quantity,'Goods receipt '||v_reference,v_actor);

    insert into public.commerce_purchase_receipt_items(workspace_id,receipt_id,purchase_order_item_id,variant_id,location_id,quantity_received,unit_cost_minor)
    values (p_workspace_id,v_receipt,v_item_id,v_variant_id,v_po.destination_location_id,v_receive_quantity,v_unit_cost);

    v_total:=v_total+(v_receive_quantity::bigint*v_unit_cost);
  end loop;

  update public.commerce_purchase_orders po
  set status=case when not exists (
    select 1 from public.commerce_purchase_order_items oi
    where oi.purchase_order_id=po.id and oi.workspace_id=po.workspace_id and oi.quantity_received<oi.quantity_ordered
  ) then 'received' else 'partially_received' end,
  updated_at=now()
  where po.id=p_purchase_order_id and po.workspace_id=p_workspace_id;

  if v_total>0 then
    select id into v_inventory_account from public.commerce_chart_of_accounts where workspace_id=p_workspace_id and code='1200';
    select id into v_grni_account from public.commerce_chart_of_accounts where workspace_id=p_workspace_id and code='2010';
    v_lines:=jsonb_build_array(
      jsonb_build_object('account_id',v_inventory_account,'debit_minor',v_total,'credit_minor',0,'description','Inventory received'),
      jsonb_build_object('account_id',v_grni_account,'debit_minor',0,'credit_minor',v_total,'description','Goods received not invoiced')
    );
    v_currency:=v_po.currency;
    update public.commerce_purchase_receipts set journal_entry_id=commerce_private.create_journal_entry_internal(
      p_workspace_id,current_date,'Goods receipt '||v_reference,v_reference,'purchase_receipt',v_receipt,v_currency,v_lines,v_actor
    ) where id=v_receipt and workspace_id=p_workspace_id;
  end if;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'purchasing.goods_received','purchase_receipt',v_receipt,jsonb_build_object('purchase_order_id',p_purchase_order_id,'received_value_minor',v_total));
  return v_receipt;
end;
$$;
revoke all on function public.receive_commerce_purchase_order(uuid,uuid,jsonb,text) from public,anon;
grant execute on function public.receive_commerce_purchase_order(uuid,uuid,jsonb,text) to authenticated;

create or replace function public.record_commerce_supplier_invoice(
  p_workspace_id uuid,p_purchase_order_id uuid,p_invoice_number text,p_invoice_date date,p_due_date date,p_amount_minor bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid()); v_po public.commerce_purchase_orders%rowtype;
  v_received_value bigint; v_already_invoiced bigint; v_id uuid; v_grni uuid; v_ap uuid; v_lines jsonb;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'purchasing.pay');
  select * into v_po from public.commerce_purchase_orders
  where id=p_purchase_order_id and workspace_id=p_workspace_id for update;
  if not found or v_po.status not in ('partially_received','received') then
    raise exception 'Supplier invoice requires received goods' using errcode='23514';
  end if;
  if p_invoice_number is null or char_length(btrim(p_invoice_number)) not between 1 and 100 or p_amount_minor is null or p_amount_minor<=0 then
    raise exception 'Supplier invoice details are invalid' using errcode='22023';
  end if;
  select coalesce(sum(oi.quantity_received::bigint*oi.unit_cost_minor),0) into v_received_value
  from public.commerce_purchase_order_items oi where oi.purchase_order_id=p_purchase_order_id and oi.workspace_id=p_workspace_id;
  select coalesce(sum(i.amount_minor),0) into v_already_invoiced
  from public.commerce_supplier_invoices i where i.purchase_order_id=p_purchase_order_id and i.workspace_id=p_workspace_id and i.status<>'void';
  if v_already_invoiced+p_amount_minor>v_received_value then
    raise exception 'Supplier invoices cannot exceed the value of received goods' using errcode='23514';
  end if;
  insert into public.commerce_supplier_invoices(workspace_id,supplier_id,purchase_order_id,invoice_number,invoice_date,due_date,amount_minor,currency,created_by)
  values (p_workspace_id,v_po.supplier_id,v_po.id,btrim(p_invoice_number),coalesce(p_invoice_date,current_date),p_due_date,p_amount_minor,v_po.currency,v_actor)
  returning id into v_id;
  select id into v_grni from public.commerce_chart_of_accounts where workspace_id=p_workspace_id and code='2010';
  select id into v_ap from public.commerce_chart_of_accounts where workspace_id=p_workspace_id and code='2000';
  v_lines:=jsonb_build_array(
    jsonb_build_object('account_id',v_grni,'debit_minor',p_amount_minor,'credit_minor',0,'description','Clear goods received not invoiced'),
    jsonb_build_object('account_id',v_ap,'debit_minor',0,'credit_minor',p_amount_minor,'description','Supplier accounts payable')
  );
  update public.commerce_supplier_invoices set journal_entry_id=commerce_private.create_journal_entry_internal(
    p_workspace_id,coalesce(p_invoice_date,current_date),'Supplier invoice '||btrim(p_invoice_number),btrim(p_invoice_number),
    'supplier_invoice',v_id,v_po.currency,v_lines,v_actor
  ) where id=v_id and workspace_id=p_workspace_id;
  return v_id;
end;
$$;
revoke all on function public.record_commerce_supplier_invoice(uuid,uuid,text,date,date,bigint) from public,anon;
grant execute on function public.record_commerce_supplier_invoice(uuid,uuid,text,date,date,bigint) to authenticated;

create or replace function public.record_commerce_supplier_payment(
  p_workspace_id uuid,p_invoice_id uuid,p_amount_minor bigint,p_payment_method text,
  p_transaction_reference text,p_cash_account_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid()); v_invoice public.commerce_supplier_invoices%rowtype;
  v_id uuid; v_ap uuid; v_lines jsonb;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'purchasing.pay');
  select * into v_invoice from public.commerce_supplier_invoices
  where id=p_invoice_id and workspace_id=p_workspace_id for update;
  if not found or v_invoice.status not in ('posted','partially_paid') then raise exception 'Invoice is not payable' using errcode='23514'; end if;
  if p_amount_minor is null or p_amount_minor<=0 or p_amount_minor>v_invoice.amount_minor-v_invoice.paid_minor
    or p_payment_method not in ('bank_transfer','cash','card','other')
    or p_transaction_reference is null or char_length(btrim(p_transaction_reference)) not between 1 and 180
    or not exists (select 1 from public.commerce_chart_of_accounts a where a.id=p_cash_account_id and a.workspace_id=p_workspace_id and a.account_type='asset' and a.is_active) then
    raise exception 'Supplier payment amount, reference or settlement account is invalid' using errcode='22023';
  end if;
  insert into public.commerce_supplier_payments(workspace_id,supplier_invoice_id,amount_minor,currency,payment_method,transaction_reference,cash_account_id,paid_by)
  values (p_workspace_id,p_invoice_id,p_amount_minor,v_invoice.currency,p_payment_method,btrim(p_transaction_reference),p_cash_account_id,v_actor)
  returning id into v_id;
  select id into v_ap from public.commerce_chart_of_accounts where workspace_id=p_workspace_id and code='2000';
  v_lines:=jsonb_build_array(
    jsonb_build_object('account_id',v_ap,'debit_minor',p_amount_minor,'credit_minor',0,'description','Settle supplier payable'),
    jsonb_build_object('account_id',p_cash_account_id,'debit_minor',0,'credit_minor',p_amount_minor,'description','Supplier payment')
  );
  update public.commerce_supplier_payments set journal_entry_id=commerce_private.create_journal_entry_internal(
    p_workspace_id,current_date,'Supplier payment '||btrim(p_transaction_reference),btrim(p_transaction_reference),
    'supplier_payment',v_id,v_invoice.currency,v_lines,v_actor
  ) where id=v_id and workspace_id=p_workspace_id;
  update public.commerce_supplier_invoices set paid_minor=paid_minor+p_amount_minor,
    status=case when paid_minor+p_amount_minor=amount_minor then 'paid' else 'partially_paid' end
  where id=p_invoice_id and workspace_id=p_workspace_id;
  insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
  values (p_workspace_id,v_actor,'purchasing.supplier_payment_recorded','supplier_payment',v_id,jsonb_build_object('amount_minor',p_amount_minor,'invoice_id',p_invoice_id));
  return v_id;
end;
$$;
revoke all on function public.record_commerce_supplier_payment(uuid,uuid,bigint,text,text,uuid) from public,anon;
grant execute on function public.record_commerce_supplier_payment(uuid,uuid,bigint,text,text,uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Integration evidence. Provider secret material remains in deployment secrets.
-- ---------------------------------------------------------------------------
create table public.commerce_integrations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  provider text not null check (provider in ('paystack','flutterwave','whatsapp','outbound_webhooks')),
  environment text not null default 'sandbox' check (environment in ('sandbox','production')),
  status text not null default 'not_configured' check (status in ('not_configured','configured','degraded','disabled')),
  credential_reference text,
  webhook_url text,
  last_verified_at timestamptz,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (workspace_id,provider)
);
create table public.commerce_integration_test_runs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  provider text not null check (provider in ('paystack','flutterwave','whatsapp','outbound_webhooks')),
  environment text not null check (environment in ('sandbox','production')),
  status text not null check (status in ('started','initialized','webhook_received','verified','failed')),
  provider_reference text,
  transaction_id text,
  amount_minor bigint not null default 0 check (amount_minor>=0),
  payment_url text,
  request_id text,
  response_code text,
  error_code text,
  initialized_at timestamptz,
  webhook_received_at timestamptz,
  verified_at timestamptz,
  initiated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index commerce_integration_test_runs_provider_idx on public.commerce_integration_test_runs(workspace_id,provider,created_at desc);

create or replace function public.create_commerce_integration_test_run(
  p_workspace_id uuid,p_provider text,p_environment text,p_amount_minor bigint
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid()); v_id uuid;
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'integrations.test');
  if p_provider not in ('paystack','flutterwave') or p_environment<>'sandbox' or p_amount_minor<=0 or p_amount_minor>100000 then
    raise exception 'Only bounded sandbox integration tests are permitted from the merchant workspace' using errcode='22023';
  end if;
  insert into public.commerce_integration_test_runs(workspace_id,provider,environment,status,amount_minor,initiated_by)
  values (p_workspace_id,p_provider,p_environment,'started',p_amount_minor,v_actor)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.create_commerce_integration_test_run(uuid,text,text,bigint) from public,anon;
grant execute on function public.create_commerce_integration_test_run(uuid,text,text,bigint) to authenticated;

create or replace function public.finish_commerce_integration_test_run(
  p_test_run_id uuid,p_status text,p_provider_reference text,p_transaction_id text,
  p_payment_url text,p_request_id text,p_response_code text,p_error_code text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('request.jwt.claims',true)::jsonb->>'role','')<>'service_role' then
    raise exception 'Only the server integration verifier may finish test runs' using errcode='42501';
  end if;
  if p_status not in ('initialized','failed') or (p_status='initialized' and (p_provider_reference is null or p_payment_url is null)) then
    raise exception 'Invalid provider test result' using errcode='22023';
  end if;
  update public.commerce_integration_test_runs
  set status=p_status,provider_reference=p_provider_reference,transaction_id=p_transaction_id,
      payment_url=p_payment_url,request_id=p_request_id,response_code=p_response_code,error_code=p_error_code,
      initialized_at=case when p_status='initialized' then now() else initialized_at end
  where id=p_test_run_id and status='started';
  return found;
end;
$$;
revoke all on function public.finish_commerce_integration_test_run(uuid,text,text,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.finish_commerce_integration_test_run(uuid,text,text,text,text,text,text,text) to service_role;

create or replace function public.record_commerce_integration_webhook(
  p_provider text,p_provider_reference text,p_transaction_id text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('request.jwt.claims',true)::jsonb->>'role','')<>'service_role' then
    raise exception 'Only verified webhook processing may record integration delivery' using errcode='42501';
  end if;
  update public.commerce_integration_test_runs
  set status='webhook_received',transaction_id=coalesce(p_transaction_id,transaction_id),webhook_received_at=now()
  where provider=p_provider and provider_reference=p_provider_reference and environment='sandbox'
    and status in ('initialized','webhook_received');
  return found;
end;
$$;
revoke all on function public.record_commerce_integration_webhook(text,text,text) from public,anon,authenticated;
grant execute on function public.record_commerce_integration_webhook(text,text,text) to service_role;

-- ---------------------------------------------------------------------------
-- Durable operations queue and schedules
-- ---------------------------------------------------------------------------
create table public.commerce_automation_schedules (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  schedule_key text not null check (schedule_key in ('reservation_recovery','purchase_order_review','replenishment_scan','finance_integrity_check')),
  interval_minutes integer not null check (interval_minutes between 5 and 10080),
  is_active boolean not null default true,
  next_run_at timestamptz not null default now(),
  last_run_at timestamptz,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (workspace_id,schedule_key)
);
create table public.commerce_operations_jobs (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  job_type text not null check (job_type in ('reservation_recovery','purchase_order_review','replenishment_scan','finance_integrity_check')),
  idempotency_key text not null,
  payload jsonb not null default '{}'::jsonb check (jsonb_typeof(payload)='object'),
  status text not null default 'queued' check (status in ('queued','running','retry','succeeded','dead_letter')),
  scheduled_at timestamptz not null default now(),
  attempts integer not null default 0 check (attempts>=0),
  max_attempts integer not null default 8 check (max_attempts between 1 and 20),
  lease_owner text,
  lease_expires_at timestamptz,
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (workspace_id,idempotency_key)
);
create index commerce_operations_jobs_claim_idx on public.commerce_operations_jobs(status,scheduled_at,created_at);
create index commerce_operations_jobs_workspace_idx on public.commerce_operations_jobs(workspace_id,status,created_at desc);

create table public.commerce_operations_notifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  notification_key text not null,
  severity text not null check (severity in ('info','warning','critical')),
  title text not null,
  details text,
  created_at timestamptz not null default now(),
  acknowledged_at timestamptz,
  acknowledged_by uuid references auth.users(id) on delete set null,
  unique (workspace_id,notification_key)
);

create or replace function commerce_private.seed_commerce_automation_schedules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.commerce_automation_schedules(workspace_id,schedule_key,interval_minutes,next_run_at)
  values
    (new.id,'reservation_recovery',15,now()+interval '15 minutes'),
    (new.id,'purchase_order_review',60,now()+interval '1 hour'),
    (new.id,'replenishment_scan',60,now()+interval '1 hour'),
    (new.id,'finance_integrity_check',1440,now()+interval '1 day')
  on conflict (workspace_id,schedule_key) do nothing;
  return new;
end;
$$;
drop trigger if exists commerce_seed_automation_schedules on public.commerce_workspaces;
create trigger commerce_seed_automation_schedules after insert on public.commerce_workspaces
for each row execute function commerce_private.seed_commerce_automation_schedules();
insert into public.commerce_automation_schedules(workspace_id,schedule_key,interval_minutes,next_run_at)
select w.id,s.schedule_key,s.interval_minutes,now()+make_interval(mins=>s.interval_minutes)
from public.commerce_workspaces w
cross join (values ('reservation_recovery',15),('purchase_order_review',60),('replenishment_scan',60),('finance_integrity_check',1440)) s(schedule_key,interval_minutes)
on conflict (workspace_id,schedule_key) do nothing;

create or replace function public.enqueue_due_commerce_automation_jobs(p_batch_size integer default 100)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare v_count integer;
begin
  if coalesce(current_setting('request.jwt.claims',true)::jsonb->>'role','')<>'service_role' then
    raise exception 'Only the operations worker may enqueue scheduled jobs' using errcode='42501';
  end if;
  with due as (
    select id,workspace_id,schedule_key,interval_minutes,next_run_at
    from public.commerce_automation_schedules
    where is_active and next_run_at<=now()
    order by next_run_at
    for update skip locked
    limit greatest(1,least(coalesce(p_batch_size,100),500))
  ), inserted as (
    insert into public.commerce_operations_jobs(workspace_id,job_type,idempotency_key,payload,scheduled_at)
    select workspace_id,schedule_key,
      schedule_key||':'||to_char(next_run_at at time zone 'UTC','YYYYMMDDHH24MI'),
      jsonb_build_object('schedule_id',id),now()
    from due
    on conflict (workspace_id,idempotency_key) do nothing
    returning id
  )
  update public.commerce_automation_schedules s
  set last_run_at=now(),next_run_at=now()+make_interval(mins=>s.interval_minutes),updated_at=now()
  from due
  where s.id=due.id;
  get diagnostics v_count=row_count;
  return v_count;
end;
$$;
revoke all on function public.enqueue_due_commerce_automation_jobs(integer) from public,anon,authenticated;
grant execute on function public.enqueue_due_commerce_automation_jobs(integer) to service_role;

create or replace function public.claim_commerce_operations_jobs(p_worker_id text,p_batch_size integer default 20)
returns table(id uuid,workspace_id uuid,job_type text,payload jsonb,attempts integer)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('request.jwt.claims',true)::jsonb->>'role','')<>'service_role' then
    raise exception 'Only the operations worker may claim jobs' using errcode='42501';
  end if;
  if p_worker_id is null or p_worker_id !~ '^[a-zA-Z0-9._:-]{3,120}$' then
    raise exception 'Invalid worker identity' using errcode='22023';
  end if;
  return query
  with candidates as (
    select j.id from public.commerce_operations_jobs j
    where j.scheduled_at<=now()
      and (j.status in ('queued','retry') or (j.status='running' and j.lease_expires_at<now()))
      and j.attempts<j.max_attempts
    order by j.scheduled_at,j.created_at
    for update skip locked
    limit greatest(1,least(coalesce(p_batch_size,20),100))
  ), claimed as (
    update public.commerce_operations_jobs j
    set status='running',lease_owner=p_worker_id,lease_expires_at=now()+interval '90 seconds',
        attempts=j.attempts+1,updated_at=now()
    from candidates c where j.id=c.id
    returning j.id,j.workspace_id,j.job_type,j.payload,j.attempts
  )
  select claimed.id,claimed.workspace_id,claimed.job_type,claimed.payload,claimed.attempts from claimed;
end;
$$;
revoke all on function public.claim_commerce_operations_jobs(text,integer) from public,anon,authenticated;
grant execute on function public.claim_commerce_operations_jobs(text,integer) to service_role;

create or replace function public.complete_commerce_operations_job(p_job_id uuid,p_worker_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('request.jwt.claims',true)::jsonb->>'role','')<>'service_role' then
    raise exception 'Only the operations worker may complete jobs' using errcode='42501';
  end if;
  update public.commerce_operations_jobs set status='succeeded',lease_owner=null,lease_expires_at=null,last_error_code=null,updated_at=now()
  where id=p_job_id and status='running' and lease_owner=p_worker_id;
  return found;
end;
$$;
revoke all on function public.complete_commerce_operations_job(uuid,text) from public,anon,authenticated;
grant execute on function public.complete_commerce_operations_job(uuid,text) to service_role;

create or replace function public.fail_commerce_operations_job(p_job_id uuid,p_worker_id text,p_error_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare v_job public.commerce_operations_jobs%rowtype; v_new_status text;
begin
  if coalesce(current_setting('request.jwt.claims',true)::jsonb->>'role','')<>'service_role' then
    raise exception 'Only the operations worker may fail jobs' using errcode='42501';
  end if;
  if p_error_code is null or p_error_code !~ '^[a-z0-9_:-]{1,80}$' then
    raise exception 'Invalid job failure code' using errcode='22023';
  end if;
  select * into v_job from public.commerce_operations_jobs where id=p_job_id and status='running' and lease_owner=p_worker_id for update;
  if not found then raise exception 'Job lease is no longer owned by this worker' using errcode='55000'; end if;
  v_new_status:=case when v_job.attempts>=v_job.max_attempts then 'dead_letter' else 'retry' end;
  update public.commerce_operations_jobs
  set status=v_new_status,scheduled_at=case when v_new_status='retry'
      then now()+make_interval(secs=>least(3600,30*power(2,greatest(0,v_job.attempts-1))::integer))
      else scheduled_at end,
      lease_owner=null,lease_expires_at=null,last_error_code=p_error_code,updated_at=now()
  where id=p_job_id;
  if v_new_status='dead_letter' then
    insert into public.commerce_operations_notifications(workspace_id,notification_key,severity,title,details)
    values (v_job.workspace_id,'dead-letter:'||p_job_id::text,'critical','An operations job entered the dead-letter queue',p_error_code)
    on conflict (workspace_id,notification_key) do nothing;
  end if;
  return v_new_status;
end;
$$;
revoke all on function public.fail_commerce_operations_job(uuid,text,text) from public,anon,authenticated;
grant execute on function public.fail_commerce_operations_job(uuid,text,text) to service_role;

create or replace function public.retry_commerce_operations_job(p_workspace_id uuid,p_job_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform commerce_private.require_workspace_permission(p_workspace_id,'automation.manage');
  update public.commerce_operations_jobs
  set status='queued',attempts=0,scheduled_at=now(),lease_owner=null,lease_expires_at=null,last_error_code=null,updated_at=now()
  where id=p_job_id and workspace_id=p_workspace_id and status='dead_letter';
  return found;
end;
$$;
revoke all on function public.retry_commerce_operations_job(uuid,uuid) from public,anon;
grant execute on function public.retry_commerce_operations_job(uuid,uuid) to authenticated;

create or replace function public.set_commerce_automation_schedule(
  p_workspace_id uuid,p_schedule_key text,p_is_active boolean
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare v_actor uuid := (select auth.uid());
begin
  if v_actor is null then raise exception 'Authentication required' using errcode='42501'; end if;
  perform commerce_private.require_workspace_permission(p_workspace_id,'automation.manage');
  update public.commerce_automation_schedules
  set is_active=p_is_active,next_run_at=case when p_is_active then least(next_run_at,now()) else next_run_at end,
      updated_by=v_actor,updated_at=now()
  where workspace_id=p_workspace_id and schedule_key=p_schedule_key;
  return found;
end;
$$;
revoke all on function public.set_commerce_automation_schedule(uuid,text,boolean) from public,anon;
grant execute on function public.set_commerce_automation_schedule(uuid,text,boolean) to authenticated;

create or replace function public.scan_commerce_replenishment_notifications(p_workspace_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare v_count integer;
begin
  if coalesce(current_setting('request.jwt.claims',true)::jsonb->>'role','')<>'service_role' then
    raise exception 'Only the operations worker may run replenishment scans' using errcode='42501';
  end if;
  insert into public.commerce_operations_notifications(workspace_id,notification_key,severity,title,details)
  select p_workspace_id,'reorder:'||s.rule_id::text||':'||to_char(current_date,'YYYYMMDD'),
    'warning','Stock has reached its replenishment threshold',
    s.product_title||' at '||s.location_name||': available '||s.available_quantity||', suggested order '||s.recommended_quantity
  from public.get_commerce_inventory_replenishment(p_workspace_id) s
  where s.recommended_quantity>0
  on conflict (workspace_id,notification_key) do nothing;
  get diagnostics v_count=row_count;
  return v_count;
end;
$$;
revoke all on function public.scan_commerce_replenishment_notifications(uuid) from public,anon,authenticated;
grant execute on function public.scan_commerce_replenishment_notifications(uuid) to service_role;

create or replace function public.check_commerce_financial_integrity(p_workspace_id uuid)
returns table(unbalanced_entries bigint,orphaned_posted_entries bigint)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('request.jwt.claims',true)::jsonb->>'role','')<>'service_role' then
    perform commerce_private.require_workspace_permission(p_workspace_id,'finance.read');
  end if;
  return query
  select
    count(*) filter (where totals.debits<>totals.credits) as unbalanced_entries,
    count(*) filter (where totals.line_count<2) as orphaned_posted_entries
  from (
    select je.id,coalesce(sum(jl.debit_minor),0) as debits,
      coalesce(sum(jl.credit_minor),0) as credits,count(jl.id) as line_count
    from public.commerce_journal_entries je
    left join public.commerce_journal_lines jl on jl.journal_entry_id=je.id and jl.workspace_id=je.workspace_id
    where je.workspace_id=p_workspace_id and je.status='posted'
    group by je.id
  ) totals;
end;
$$;
revoke all on function public.check_commerce_financial_integrity(uuid) from public,anon;
grant execute on function public.check_commerce_financial_integrity(uuid) to authenticated,service_role;

-- ---------------------------------------------------------------------------
-- Operational report views (all are security invoker and rely on base-table RLS)
-- ---------------------------------------------------------------------------
create or replace view public.commerce_trial_balance
with (security_invoker=true)
as
select a.workspace_id,a.id as account_id,a.code,a.name,a.account_type,a.normal_balance,
  coalesce(sum(l.debit_minor) filter (where e.id is not null),0)::bigint as debit_total_minor,
  coalesce(sum(l.credit_minor) filter (where e.id is not null),0)::bigint as credit_total_minor,
  (coalesce(sum(l.debit_minor) filter (where e.id is not null),0)-coalesce(sum(l.credit_minor) filter (where e.id is not null),0))::bigint as net_debit_minor
from public.commerce_chart_of_accounts a
left join public.commerce_journal_lines l on l.account_id=a.id and l.workspace_id=a.workspace_id
left join public.commerce_journal_entries e on e.id=l.journal_entry_id and e.workspace_id=l.workspace_id and e.status='posted'
group by a.workspace_id,a.id,a.code,a.name,a.account_type,a.normal_balance;

create or replace view public.commerce_profit_and_loss
with (security_invoker=true)
as
select a.workspace_id,a.account_type,a.code,a.name,
  coalesce(sum(l.credit_minor-l.debit_minor) filter (where e.id is not null),0)::bigint as net_amount_minor
from public.commerce_chart_of_accounts a
left join public.commerce_journal_lines l on l.account_id=a.id and l.workspace_id=a.workspace_id
left join public.commerce_journal_entries e on e.id=l.journal_entry_id and e.workspace_id=l.workspace_id and e.status='posted'
where a.account_type in ('revenue','expense')
group by a.workspace_id,a.account_type,a.code,a.name;

create or replace view public.commerce_balance_sheet
with (security_invoker=true)
as
select a.workspace_id,a.account_type,a.code,a.name,
  case when a.normal_balance='debit' then coalesce(sum(l.debit_minor-l.credit_minor) filter (where e.id is not null),0)
       else coalesce(sum(l.credit_minor-l.debit_minor) filter (where e.id is not null),0) end::bigint as balance_minor
from public.commerce_chart_of_accounts a
left join public.commerce_journal_lines l on l.account_id=a.id and l.workspace_id=a.workspace_id
left join public.commerce_journal_entries e on e.id=l.journal_entry_id and e.workspace_id=l.workspace_id and e.status='posted'
where a.account_type in ('asset','liability','equity')
group by a.workspace_id,a.account_type,a.code,a.name,a.normal_balance;

create or replace view public.commerce_general_ledger
with (security_invoker=true)
as
select l.workspace_id,e.id as journal_entry_id,e.entry_number,e.entry_date,e.description,e.reference,
  a.id as account_id,a.code,a.name,l.debit_minor,l.credit_minor,l.description as line_description
from public.commerce_journal_lines l
join public.commerce_journal_entries e on e.id=l.journal_entry_id and e.workspace_id=l.workspace_id
join public.commerce_chart_of_accounts a on a.id=l.account_id and a.workspace_id=l.workspace_id
where e.status='posted';

-- ---------------------------------------------------------------------------
-- RLS and table privileges. Writes occur through the permission-checked RPCs.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'commerce_permission_catalog','commerce_workspace_roles','commerce_workspace_role_permissions','commerce_member_permission_overrides',
    'commerce_suppliers','commerce_purchase_orders','commerce_purchase_order_items','commerce_purchase_order_approvals',
    'commerce_purchase_receipts','commerce_purchase_receipt_items','commerce_supplier_invoices','commerce_supplier_payments',
    'commerce_customer_activities','commerce_customer_segments','commerce_customer_segment_members',
    'commerce_chart_of_accounts','commerce_journal_entries','commerce_journal_lines','commerce_expenses',
    'commerce_bank_accounts','commerce_bank_reconciliations','commerce_bank_statement_lines',
    'commerce_integrations','commerce_integration_test_runs','commerce_automation_schedules',
    'commerce_operations_jobs','commerce_operations_notifications'
  ] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('grant select,insert,update,delete on public.%I to authenticated',t);
  end loop;
end;
$$;

create policy "commerce permission catalogue is readable by authenticated users"
on public.commerce_permission_catalog for select to authenticated using (true);

create policy "workspace roles visible to staff managers"
on public.commerce_workspace_roles for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'staff.read')));
create policy "workspace role permissions visible to staff managers"
on public.commerce_workspace_role_permissions for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'staff.read')));
create policy "member permission overrides visible to staff managers"
on public.commerce_member_permission_overrides for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'staff.read')));

create policy "suppliers visible to purchasing roles"
on public.commerce_suppliers for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'suppliers.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'suppliers.manage')));
create policy "suppliers managers create"
on public.commerce_suppliers for insert to authenticated
with check ((select commerce_private.has_workspace_permission(workspace_id,'suppliers.manage')));
create policy "suppliers managers update"
on public.commerce_suppliers for update to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'suppliers.manage')))
with check ((select commerce_private.has_workspace_permission(workspace_id,'suppliers.manage')));

create policy "purchase orders visible to purchasing roles"
on public.commerce_purchase_orders for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'purchasing.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'purchasing.manage'))
   or (select commerce_private.has_workspace_permission(workspace_id,'purchasing.approve')));
create policy "purchase items visible to purchasing roles"
on public.commerce_purchase_order_items for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'purchasing.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'purchasing.manage'))
   or (select commerce_private.has_workspace_permission(workspace_id,'purchasing.approve')));
create policy "purchase approvals visible to purchasing roles"
on public.commerce_purchase_order_approvals for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'purchasing.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'purchasing.approve')));
create policy "purchase receipts visible to purchasing roles"
on public.commerce_purchase_receipts for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'purchasing.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'purchasing.receive')));
create policy "purchase receipt lines visible to purchasing roles"
on public.commerce_purchase_receipt_items for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'purchasing.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'purchasing.receive')));
create policy "supplier invoices visible to finance roles"
on public.commerce_supplier_invoices for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'purchasing.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'finance.read')));
create policy "supplier payments visible to finance roles"
on public.commerce_supplier_payments for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'purchasing.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'finance.read')));

create policy "CRM activities visible to CRM roles"
on public.commerce_customer_activities for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'crm.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'crm.manage')));
create policy "CRM segments visible to CRM roles"
on public.commerce_customer_segments for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'crm.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'crm.manage')));
create policy "CRM segment memberships visible to CRM roles"
on public.commerce_customer_segment_members for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'crm.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'crm.manage')));

create policy "chart of accounts visible to finance roles"
on public.commerce_chart_of_accounts for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'finance.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'finance.manage')));
create policy "journal entries visible to finance roles"
on public.commerce_journal_entries for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'finance.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'finance.manage')));
create policy "journal lines visible to finance roles"
on public.commerce_journal_lines for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'finance.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'finance.manage')));
create policy "expenses visible to finance roles"
on public.commerce_expenses for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'finance.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'finance.manage')));
create policy "bank accounts visible to finance roles"
on public.commerce_bank_accounts for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'finance.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'finance.reconcile')));
create policy "bank reconciliations visible to finance roles"
on public.commerce_bank_reconciliations for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'finance.reconcile')));
create policy "bank statement lines visible to finance roles"
on public.commerce_bank_statement_lines for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'finance.reconcile')));

create policy "integrations visible to integration readers"
on public.commerce_integrations for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'integrations.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'integrations.manage')));
create policy "integration test results visible to integration readers"
on public.commerce_integration_test_runs for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'integrations.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'integrations.test')));

create policy "automation schedules visible to automation readers"
on public.commerce_automation_schedules for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'automation.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'automation.manage')));
create policy "automation jobs visible to automation readers"
on public.commerce_operations_jobs for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'automation.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'automation.manage')));
create policy "operations notifications visible to automation readers"
on public.commerce_operations_notifications for select to authenticated
using ((select commerce_private.has_workspace_permission(workspace_id,'automation.read'))
   or (select commerce_private.has_workspace_permission(workspace_id,'automation.manage')));

revoke insert,update,delete on
  public.commerce_permission_catalog,public.commerce_workspace_roles,public.commerce_workspace_role_permissions,
  public.commerce_member_permission_overrides,public.commerce_purchase_orders,public.commerce_purchase_order_items,
  public.commerce_purchase_order_approvals,public.commerce_purchase_receipts,public.commerce_purchase_receipt_items,
  public.commerce_supplier_invoices,public.commerce_supplier_payments,public.commerce_customer_activities,
  public.commerce_customer_segments,public.commerce_customer_segment_members,public.commerce_chart_of_accounts,
  public.commerce_journal_entries,public.commerce_journal_lines,public.commerce_expenses,
  public.commerce_bank_accounts,public.commerce_bank_reconciliations,public.commerce_bank_statement_lines,
  public.commerce_integrations,public.commerce_integration_test_runs,public.commerce_automation_schedules,
  public.commerce_operations_jobs,public.commerce_operations_notifications
from anon,authenticated;

grant all on
  public.commerce_permission_catalog,public.commerce_workspace_roles,public.commerce_workspace_role_permissions,
  public.commerce_member_permission_overrides,public.commerce_suppliers,public.commerce_purchase_orders,
  public.commerce_purchase_order_items,public.commerce_purchase_order_approvals,public.commerce_purchase_receipts,
  public.commerce_purchase_receipt_items,public.commerce_supplier_invoices,public.commerce_supplier_payments,
  public.commerce_customer_activities,public.commerce_customer_segments,public.commerce_customer_segment_members,
  public.commerce_chart_of_accounts,public.commerce_journal_entries,public.commerce_journal_lines,public.commerce_expenses,
  public.commerce_bank_accounts,public.commerce_bank_reconciliations,public.commerce_bank_statement_lines,
  public.commerce_integrations,public.commerce_integration_test_runs,public.commerce_automation_schedules,
  public.commerce_operations_jobs,public.commerce_operations_notifications
to service_role;

grant select on public.commerce_trial_balance,public.commerce_profit_and_loss,public.commerce_balance_sheet,public.commerce_general_ledger to authenticated;
