-- Tenant-scoped partner shipping, quotes, shipments and delivery history.
-- Provider requests are always made server-side. Orders create a shipment record in
-- awaiting_payment; only the verified payment transition can activate booking.

alter table public.commerce_product_variants add column if not exists shipping_weight_kg numeric(10,3);
do $$ begin
 if not exists(select 1 from pg_constraint where conname='commerce_product_variants_shipping_weight_check') then
  alter table public.commerce_product_variants add constraint commerce_product_variants_shipping_weight_check
   check(shipping_weight_kg is null or shipping_weight_kg between 0.001 and 1000) not valid;
 end if;
end $$;

create table public.commerce_shipping_origins (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
 store_id uuid,
 contact_name text not null check(char_length(btrim(contact_name)) between 2 and 120),
 phone text not null check(char_length(btrim(phone)) between 7 and 40),
 email text not null check(char_length(btrim(email)) between 5 and 254),
 address_line1 text not null check(char_length(btrim(address_line1)) between 5 and 180),
 address_line2 text check(address_line2 is null or char_length(address_line2)<=120),
 city text not null check(char_length(btrim(city)) between 2 and 80),
 region text not null check(char_length(btrim(region)) between 2 and 80),
 postal_code text check(postal_code is null or char_length(postal_code)<=16),
 country_code char(2) not null default 'NG' check(country_code='NG'),
 package_category_id integer not null check(package_category_id>0),
 package_length_cm numeric(10,2) not null check(package_length_cm between 1 and 300),
 package_width_cm numeric(10,2) not null check(package_width_cm between 1 and 300),
 package_height_cm numeric(10,2) not null check(package_height_cm between 1 and 300),
 provider_address_code bigint,
 provider_address_validated_at timestamptz,
 is_active boolean not null default true,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 foreign key(store_id,workspace_id) references public.commerce_stores(id,workspace_id) on delete cascade,
 unique(id,workspace_id),
 check((provider_address_code is null)=(provider_address_validated_at is null))
);
create unique index commerce_shipping_origins_store_unique on public.commerce_shipping_origins(store_id) where store_id is not null;
create unique index commerce_shipping_origins_workspace_default_unique on public.commerce_shipping_origins(workspace_id) where store_id is null;
create index commerce_shipping_origins_workspace_idx on public.commerce_shipping_origins(workspace_id,store_id);

create table public.commerce_shipping_quotes (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
 store_id uuid not null,
 origin_workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
 origin_id uuid not null,
 provider text not null default 'shipbubble' check(provider='shipbubble'),
 provider_request_token text not null check(char_length(provider_request_token) between 4 and 512),
 sender_address_code bigint not null check(sender_address_code>0),
 receiver_address_code bigint not null check(receiver_address_code>0),
 courier_options jsonb not null check(jsonb_typeof(courier_options)='array' and jsonb_array_length(courier_options)>0),
 package_snapshot jsonb not null check(jsonb_typeof(package_snapshot)='object'),
 cart_fingerprint text not null check(cart_fingerprint ~ '^[0-9a-f]{64}$'),
 destination_fingerprint text not null check(destination_fingerprint ~ '^[0-9a-f]{64}$'),
 expires_at timestamptz not null,
 provider_token_expires_at timestamptz not null,
 status text not null default 'quoted' check(status in ('quoted','consumed','expired','cancelled')),
 selected_courier_id text,
 selected_service_code text,
 selected_courier_name text,
 selected_service_type text,
 customer_fee_minor bigint check(customer_fee_minor is null or customer_fee_minor>=0),
 provider_cost_minor bigint check(provider_cost_minor is null or provider_cost_minor>=0),
 order_id uuid references public.commerce_orders(id) on delete set null,
 created_at timestamptz not null default now(),
 consumed_at timestamptz,
 foreign key(store_id,workspace_id) references public.commerce_stores(id,workspace_id) on delete cascade,
 foreign key(origin_id,origin_workspace_id) references public.commerce_shipping_origins(id,workspace_id) on delete restrict,
 unique(id,workspace_id)
);
create index commerce_shipping_quotes_workspace_created_idx on public.commerce_shipping_quotes(workspace_id,created_at desc);
create index commerce_shipping_quotes_expiry_idx on public.commerce_shipping_quotes(status,expires_at);

create table public.commerce_shipments (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
 origin_workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
 store_id uuid not null,
 order_id uuid not null,
 shipping_quote_id uuid not null,
 provider text not null default 'shipbubble' check(provider='shipbubble'),
 idempotency_key text not null check(char_length(idempotency_key) between 12 and 200),
 provider_shipment_id text,
 courier_id text not null,
 courier_name text not null,
 service_code text not null,
 service_type text not null check(service_type in ('pickup','dropoff')),
 currency char(3) not null default 'NGN' check(currency='NGN'),
 customer_fee_minor bigint not null check(customer_fee_minor>=0),
 provider_cost_minor bigint not null check(provider_cost_minor>=0),
 status text not null default 'awaiting_payment'
  check(status in ('awaiting_payment','awaiting_supplier','booking_pending','booking','retry_scheduled','booked','picked_up','in_transit','out_for_delivery','delivered','delivery_failed','cancel_pending','cancelled','exception','failed')),
 tracking_reference text,
 tracking_url text,
 booking_attempts integer not null default 0 check(booking_attempts>=0),
 next_attempt_at timestamptz,
 last_error text,
 booked_at timestamptz,
 last_synced_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 foreign key(store_id,workspace_id) references public.commerce_stores(id,workspace_id) on delete cascade,
 foreign key(order_id,workspace_id) references public.commerce_orders(id,workspace_id) on delete cascade,
 foreign key(shipping_quote_id,workspace_id) references public.commerce_shipping_quotes(id,workspace_id) on delete restrict,
 unique(workspace_id,idempotency_key),
 unique(shipping_quote_id),
 unique(id,workspace_id)
);
create unique index commerce_shipments_provider_id_unique on public.commerce_shipments(provider,provider_shipment_id) where provider_shipment_id is not null;
create index commerce_shipments_workspace_status_idx on public.commerce_shipments(workspace_id,status,created_at desc);
create index commerce_shipments_origin_status_idx on public.commerce_shipments(origin_workspace_id,status,created_at desc);
create index commerce_shipments_order_idx on public.commerce_shipments(order_id);

create table public.commerce_shipment_events (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
 origin_workspace_id uuid not null references public.commerce_workspaces(id) on delete restrict,
 shipment_id uuid not null,
 provider text not null default 'shipbubble' check(provider='shipbubble'),
 event_fingerprint text not null check(event_fingerprint ~ '^[0-9a-f]{64}$'),
 provider_event_id text,
 provider_status text not null,
 normalized_status text not null,
 location text,
 message text,
 happened_at timestamptz,
 received_at timestamptz not null default now(),
 foreign key(shipment_id,workspace_id) references public.commerce_shipments(id,workspace_id) on delete cascade,
 unique(shipment_id,event_fingerprint)
);
create index commerce_shipment_events_timeline_idx on public.commerce_shipment_events(shipment_id,happened_at desc,received_at desc);

alter table public.commerce_dropship_fulfilments add column if not exists shipment_id uuid references public.commerce_shipments(id) on delete set null;
create index if not exists commerce_dropship_fulfilments_shipment_idx on public.commerce_dropship_fulfilments(shipment_id) where shipment_id is not null;

alter table public.commerce_shipping_origins enable row level security;
alter table public.commerce_shipping_quotes enable row level security;
alter table public.commerce_shipments enable row level security;
alter table public.commerce_shipment_events enable row level security;
revoke all on public.commerce_shipping_origins,public.commerce_shipping_quotes,public.commerce_shipments,public.commerce_shipment_events from public,anon,authenticated;
grant select on public.commerce_shipping_origins,public.commerce_shipping_quotes,public.commerce_shipments,public.commerce_shipment_events to authenticated;
grant all on public.commerce_shipping_origins,public.commerce_shipping_quotes,public.commerce_shipments,public.commerce_shipment_events to service_role;
create policy "workspace operators read shipping origins" on public.commerce_shipping_origins for select to authenticated
 using((select commerce_private.has_workspace_role(workspace_id,array['owner','admin','manager']::text[])));
create policy "workspace operators read shipping quotes" on public.commerce_shipping_quotes for select to authenticated
 using((select commerce_private.has_workspace_role(workspace_id,array['owner','admin','manager']::text[])));
create policy "merchant and source operators read shipments" on public.commerce_shipments for select to authenticated
 using((select commerce_private.has_workspace_role(workspace_id,array['owner','admin','manager']::text[]))
    or (select commerce_private.has_workspace_role(origin_workspace_id,array['owner','admin','manager']::text[])));
create policy "merchant and source operators read shipment events" on public.commerce_shipment_events for select to authenticated
 using((select commerce_private.has_workspace_role(workspace_id,array['owner','admin','manager']::text[]))
    or (select commerce_private.has_workspace_role(origin_workspace_id,array['owner','admin','manager']::text[])));

create or replace function commerce_private.save_shipping_origin_internal(
 p_workspace_id uuid,p_store_id uuid,p_contact_name text,p_phone text,p_email text,p_address_line1 text,p_address_line2 text,
 p_city text,p_region text,p_postal_code text,p_package_category_id integer,p_package_length_cm numeric,p_package_width_cm numeric,p_package_height_cm numeric
) returns uuid language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_region text:=upper(btrim(coalesce(p_region,'')));
begin
 if (select auth.uid()) is null or not commerce_private.has_workspace_role(p_workspace_id,array['owner','admin','manager']::text[]) then
  raise exception 'Only workspace operators can manage shipping settings' using errcode='42501';
 end if;
 if p_store_id is not null and not exists(select 1 from public.commerce_stores s where s.id=p_store_id and s.workspace_id=p_workspace_id) then
  raise exception 'Choose a store in your workspace' using errcode='23503';
 end if;
 if p_contact_name is null or char_length(btrim(p_contact_name)) not between 2 and 120
  or p_phone is null or char_length(btrim(p_phone)) not between 7 and 40
  or p_email is null or char_length(btrim(p_email)) not between 5 and 254
  or p_email !~* '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  or p_address_line1 is null or char_length(btrim(p_address_line1)) not between 5 and 180
  or (p_address_line2 is not null and char_length(p_address_line2)>120)
  or p_city is null or char_length(btrim(p_city)) not between 2 and 80
  or v_region not in('ABIA','ADAMAWA','AKWA IBOM','ANAMBRA','BAUCHI','BAYELSA','BENUE','BORNO','CROSS RIVER','DELTA','EBONYI','EDO','EKITI','ENUGU','GOMBE','IMO','JIGAWA','KADUNA','KANO','KATSINA','KEBBI','KOGI','KWARA','LAGOS','NASARAWA','NIGER','OGUN','ONDO','OSUN','OYO','PLATEAU','RIVERS','SOKOTO','TARABA','YOBE','ZAMFARA','FCT','FEDERAL CAPITAL TERRITORY')
  or p_package_category_id is null or p_package_category_id<=0
  or p_package_length_cm is null or p_package_length_cm not between 1 and 300
  or p_package_width_cm is null or p_package_width_cm not between 1 and 300
  or p_package_height_cm is null or p_package_height_cm not between 1 and 300 then
  raise exception 'Enter a valid Nigerian dispatch address and package defaults' using errcode='22023';
 end if;
 select id into v_id from public.commerce_shipping_origins where workspace_id=p_workspace_id and store_id is not distinct from p_store_id for update;
 if v_id is null then
  insert into public.commerce_shipping_origins(workspace_id,store_id,contact_name,phone,email,address_line1,address_line2,city,region,postal_code,package_category_id,package_length_cm,package_width_cm,package_height_cm)
  values(p_workspace_id,p_store_id,btrim(p_contact_name),btrim(p_phone),lower(btrim(p_email)),btrim(p_address_line1),
   nullif(btrim(coalesce(p_address_line2,'')),''),btrim(p_city),case when v_region='FEDERAL CAPITAL TERRITORY' then 'FCT' else v_region end,
   nullif(btrim(coalesce(p_postal_code,'')),''),p_package_category_id,p_package_length_cm,p_package_width_cm,p_package_height_cm) returning id into v_id;
 else
  update public.commerce_shipping_origins set contact_name=btrim(p_contact_name),phone=btrim(p_phone),email=lower(btrim(p_email)),
   address_line1=btrim(p_address_line1),address_line2=nullif(btrim(coalesce(p_address_line2,'')),''),
   city=btrim(p_city),region=case when v_region='FEDERAL CAPITAL TERRITORY' then 'FCT' else v_region end,
   postal_code=nullif(btrim(coalesce(p_postal_code,'')),''),package_category_id=p_package_category_id,
   package_length_cm=p_package_length_cm,package_width_cm=p_package_width_cm,package_height_cm=p_package_height_cm,
   provider_address_code=null,provider_address_validated_at=null,is_active=true,updated_at=now() where id=v_id;
 end if;
 insert into public.commerce_audit_logs(workspace_id,actor_user_id,action,entity_type,entity_id,metadata)
 values(p_workspace_id,(select auth.uid()),'shipping.origin_saved','shipping_origin',v_id,jsonb_build_object('store_id',p_store_id,'region',case when v_region='FEDERAL CAPITAL TERRITORY' then 'FCT' else v_region end));
 return v_id;
end; $$;
revoke all on function commerce_private.save_shipping_origin_internal(uuid,uuid,text,text,text,text,text,text,text,text,integer,numeric,numeric,numeric) from public,anon,authenticated;
grant execute on function commerce_private.save_shipping_origin_internal(uuid,uuid,text,text,text,text,text,text,text,text,integer,numeric,numeric,numeric) to authenticated;
create or replace function public.save_commerce_shipping_origin(
 p_workspace_id uuid,p_store_id uuid,p_contact_name text,p_phone text,p_email text,p_address_line1 text,p_address_line2 text,
 p_city text,p_region text,p_postal_code text,p_package_category_id integer,p_package_length_cm numeric,p_package_width_cm numeric,p_package_height_cm numeric
) returns uuid language sql security definer set search_path='' as $$
 select commerce_private.save_shipping_origin_internal(p_workspace_id,p_store_id,p_contact_name,p_phone,p_email,p_address_line1,p_address_line2,
  p_city,p_region,p_postal_code,p_package_category_id,p_package_length_cm,p_package_width_cm,p_package_height_cm);
$$;
revoke all on function public.save_commerce_shipping_origin(uuid,uuid,text,text,text,text,text,text,text,text,integer,numeric,numeric,numeric) from public,anon;
grant execute on function public.save_commerce_shipping_origin(uuid,uuid,text,text,text,text,text,text,text,text,integer,numeric,numeric,numeric) to authenticated;

create or replace function commerce_private.create_guest_commerce_order_with_shipping_quote_internal(
 p_workspace_slug text,p_store_slug text,p_customer_name text,p_customer_email text,p_customer_phone text,p_items jsonb,
 p_idempotency_key text,p_rate_limit_key text,p_payment_provider text,p_payment_reference text,p_shipping_quote_id uuid,
 p_cart_fingerprint text,p_destination_fingerprint text,p_selected_courier_id text,p_selected_service_code text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_quote public.commerce_shipping_quotes%rowtype; v_workspace_id uuid; v_store_id uuid; v_order jsonb;
 v_order_id uuid; v_payment_attempt_id uuid; v_subtotal bigint; v_customer_fee bigint; v_provider_cost bigint;
 v_option jsonb; v_existing public.commerce_orders%rowtype; v_attempt public.commerce_payment_attempts%rowtype;
begin
 if p_shipping_quote_id is null or p_cart_fingerprint !~ '^[0-9a-f]{64}$' or p_destination_fingerprint !~ '^[0-9a-f]{64}$'
  or p_selected_courier_id is null or char_length(p_selected_courier_id)>100
  or p_selected_service_code is null or char_length(p_selected_service_code)>100 then
  raise exception 'A valid live courier quote is required' using errcode='22023';
 end if;
 select w.id,s.id into v_workspace_id,v_store_id from public.commerce_workspaces w join public.commerce_stores s on s.workspace_id=w.id
 where w.slug=lower(p_workspace_slug) and s.slug=lower(p_store_slug) and s.status='active' limit 1;
 if v_workspace_id is null then raise exception 'Store is not available' using errcode='P0002'; end if;
 select * into v_quote from public.commerce_shipping_quotes where id=p_shipping_quote_id and workspace_id=v_workspace_id and store_id=v_store_id for update;
 if not found then return jsonb_build_object('error','shipping_quote_unavailable'); end if;
 if v_quote.status='consumed' and v_quote.order_id is not null then
  select * into v_existing from public.commerce_orders where id=v_quote.order_id and workspace_id=v_workspace_id and idempotency_key=p_idempotency_key;
  if not found then return jsonb_build_object('error','shipping_quote_already_used'); end if;
  select * into v_attempt from public.commerce_payment_attempts where order_id=v_existing.id and workspace_id=v_workspace_id and provider=p_payment_provider order by created_at desc limit 1;
  return jsonb_build_object('existing',true,'order_id',v_existing.id,'order_number',v_existing.order_number,'public_token',v_existing.public_token,
   'payment_attempt_id',v_attempt.id,'provider_reference',v_attempt.provider_reference,'amount_minor',v_attempt.amount_minor,'currency',v_attempt.currency,
   'subtotal_minor',v_existing.subtotal_minor,'delivery_fee_minor',v_existing.delivery_fee_minor,'total_minor',v_existing.total_minor);
 end if;
 if v_quote.status<>'quoted' or v_quote.expires_at<=now() or v_quote.provider_token_expires_at<=now()
  or v_quote.cart_fingerprint<>p_cart_fingerprint or v_quote.destination_fingerprint<>p_destination_fingerprint then
  return jsonb_build_object('error','shipping_quote_expired_or_changed');
 end if;
 select option into v_option from jsonb_array_elements(v_quote.courier_options) option
 where option->>'courier_id'=p_selected_courier_id and option->>'service_code'=p_selected_service_code limit 1;
 if v_option is null then return jsonb_build_object('error','shipping_courier_invalid'); end if;
 v_customer_fee := (v_option->>'customer_price_minor')::bigint;
 v_provider_cost := (v_option->>'provider_cost_minor')::bigint;
 if v_customer_fee<0 or v_provider_cost<0 or coalesce(v_option->>'currency','')<>'NGN' then raise exception 'Courier quote amount is invalid' using errcode='22023'; end if;
 v_order := commerce_private.create_guest_commerce_order(p_workspace_slug,p_store_slug,p_customer_name,p_customer_email,p_customer_phone,p_items,
  p_idempotency_key,p_rate_limit_key,p_payment_provider,p_payment_reference);
 if v_order is null or v_order ? 'error' then return coalesce(v_order,jsonb_build_object('error','order_unavailable')); end if;
 if coalesce((v_order->>'existing')::boolean,false) then return jsonb_build_object('error','shipping_quote_mismatch'); end if;
 v_order_id := nullif(v_order->>'order_id','')::uuid; v_payment_attempt_id := nullif(v_order->>'payment_attempt_id','')::uuid;
 if v_order_id is null or v_payment_attempt_id is null then raise exception 'Created order could not be resolved' using errcode='55000'; end if;
 select subtotal_minor into v_subtotal from public.commerce_orders where id=v_order_id and workspace_id=v_workspace_id;
 if not found then raise exception 'Created order could not be loaded' using errcode='55000'; end if;
 update public.commerce_orders set delivery_fee_minor=v_customer_fee,total_minor=v_subtotal+v_customer_fee,updated_at=now() where id=v_order_id and workspace_id=v_workspace_id;
 update public.commerce_payment_attempts set amount_minor=v_subtotal+v_customer_fee where id=v_payment_attempt_id and order_id=v_order_id and status='pending';
 if not found then raise exception 'Pending payment attempt could not be updated with courier fee' using errcode='55000'; end if;
 insert into public.commerce_shipments(workspace_id,origin_workspace_id,store_id,order_id,shipping_quote_id,idempotency_key,courier_id,courier_name,service_code,service_type,customer_fee_minor,provider_cost_minor,status)
 values(v_workspace_id,v_quote.origin_workspace_id,v_store_id,v_order_id,v_quote.id,v_order_id::text||':'||v_quote.id::text,p_selected_courier_id,
  coalesce(v_option->>'courier_name','Courier'),p_selected_service_code,coalesce(v_option->>'service_type','pickup'),v_customer_fee,v_provider_cost,'awaiting_payment');
 update public.commerce_shipping_quotes set status='consumed',selected_courier_id=p_selected_courier_id,selected_service_code=p_selected_service_code,
  selected_courier_name=coalesce(v_option->>'courier_name','Courier'),selected_service_type=coalesce(v_option->>'service_type','pickup'),
  customer_fee_minor=v_customer_fee,provider_cost_minor=v_provider_cost,order_id=v_order_id,consumed_at=now() where id=v_quote.id;
 return v_order||jsonb_build_object('subtotal_minor',v_subtotal,'delivery_fee_minor',v_customer_fee,'total_minor',v_subtotal+v_customer_fee,
  'amount_minor',v_subtotal+v_customer_fee,'shipping_quote_id',v_quote.id,'shipping_courier',coalesce(v_option->>'courier_name','Courier'));
end; $$;
revoke all on function commerce_private.create_guest_commerce_order_with_shipping_quote_internal(text,text,text,text,text,jsonb,text,text,text,text,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function commerce_private.create_guest_commerce_order_with_shipping_quote_internal(text,text,text,text,text,jsonb,text,text,text,text,uuid,text,text,text,text) to service_role;
create or replace function public.create_guest_commerce_order_with_shipping_quote(
 p_workspace_slug text,p_store_slug text,p_customer_name text,p_customer_email text,p_customer_phone text,p_items jsonb,
 p_idempotency_key text,p_rate_limit_key text,p_payment_provider text,p_payment_reference text,p_shipping_quote_id uuid,
 p_cart_fingerprint text,p_destination_fingerprint text,p_selected_courier_id text,p_selected_service_code text
) returns jsonb language sql security definer set search_path='' as $$
 select commerce_private.create_guest_commerce_order_with_shipping_quote_internal(p_workspace_slug,p_store_slug,p_customer_name,p_customer_email,p_customer_phone,p_items,
  p_idempotency_key,p_rate_limit_key,p_payment_provider,p_payment_reference,p_shipping_quote_id,p_cart_fingerprint,p_destination_fingerprint,p_selected_courier_id,p_selected_service_code);
$$;
revoke all on function public.create_guest_commerce_order_with_shipping_quote(text,text,text,text,text,jsonb,text,text,text,text,uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.create_guest_commerce_order_with_shipping_quote(text,text,text,text,text,jsonb,text,text,text,text,uuid,text,text,text,text) to service_role;

create or replace function commerce_private.activate_paid_commerce_shipments()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.payment_status='paid' and old.payment_status is distinct from 'paid' then
  update public.commerce_shipments set status=case when origin_workspace_id=workspace_id then 'booking_pending' else 'awaiting_supplier' end,
   next_attempt_at=case when origin_workspace_id=workspace_id then now() else null end,updated_at=now()
  where order_id=new.id and status='awaiting_payment';
 end if;
 return new;
end; $$;
drop trigger if exists zz_commerce_activate_paid_shipments on public.commerce_orders;
create trigger zz_commerce_activate_paid_shipments after update of payment_status on public.commerce_orders
for each row execute function commerce_private.activate_paid_commerce_shipments();

create or replace function commerce_private.request_dropship_shipment_booking_internal(p_supplier_workspace_id uuid,p_fulfilment_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare v_f public.commerce_dropship_fulfilments%rowtype; v_payment_status text;
begin
 if (select auth.uid()) is null or not commerce_private.has_workspace_role(p_supplier_workspace_id,array['owner','admin','manager']::text[]) then
  raise exception 'Only supplier operators can request shipment booking' using errcode='42501';
 end if;
 select * into v_f from public.commerce_dropship_fulfilments where id=p_fulfilment_id and supplier_workspace_id=p_supplier_workspace_id for update;
 if not found or v_f.status<>'packed' then raise exception 'Pack the supplier fulfilment before booking delivery' using errcode='22023'; end if;
 select payment_status into v_payment_status from public.commerce_orders where id=v_f.order_id and workspace_id=v_f.reseller_workspace_id;
 if v_payment_status is distinct from 'paid' then raise exception 'Shipment can only be booked after verified payment' using errcode='42501'; end if;
 if exists(select 1 from public.commerce_dropship_fulfilments f where f.order_id=v_f.order_id and f.supplier_workspace_id=p_supplier_workspace_id and f.status not in ('packed','shipped','delivered')) then return false; end if;
 update public.commerce_shipments set status='booking_pending',next_attempt_at=now(),updated_at=now()
 where order_id=v_f.order_id and workspace_id=v_f.reseller_workspace_id and origin_workspace_id=p_supplier_workspace_id and status='awaiting_supplier';
 return found;
end; $$;
revoke all on function commerce_private.request_dropship_shipment_booking_internal(uuid,uuid) from public,anon,authenticated;
grant execute on function commerce_private.request_dropship_shipment_booking_internal(uuid,uuid) to authenticated;
create or replace function public.request_commerce_dropship_shipment_booking(p_supplier_workspace_id uuid,p_fulfilment_id uuid)
returns boolean language sql security definer set search_path='' as $$ select commerce_private.request_dropship_shipment_booking_internal(p_supplier_workspace_id,p_fulfilment_id); $$;
revoke all on function public.request_commerce_dropship_shipment_booking(uuid,uuid) from public,anon;
grant execute on function public.request_commerce_dropship_shipment_booking(uuid,uuid) to authenticated;

create or replace function commerce_private.claim_commerce_shipments_for_booking(p_batch_size integer default 5)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_row public.commerce_shipments%rowtype; v_result jsonb:='[]'::jsonb;
begin
 if p_batch_size is null or p_batch_size not between 1 and 20 then raise exception 'Invalid shipment batch size' using errcode='22023'; end if;
 for v_row in select s.* from public.commerce_shipments s
  where s.status in ('booking_pending','retry_scheduled') and coalesce(s.next_attempt_at,now())<=now() and s.booking_attempts<8
  order by s.created_at,s.id for update skip locked limit p_batch_size
 loop
  update public.commerce_shipments set status='booking',booking_attempts=booking_attempts+1,updated_at=now() where id=v_row.id returning * into v_row;
  v_result:=v_result||jsonb_build_array(jsonb_build_object('id',v_row.id,'workspace_id',v_row.workspace_id,'origin_workspace_id',v_row.origin_workspace_id,
   'order_id',v_row.order_id,'shipping_quote_id',v_row.shipping_quote_id,'provider',v_row.provider,'courier_id',v_row.courier_id,
   'courier_name',v_row.courier_name,'service_code',v_row.service_code,'service_type',v_row.service_type,'booking_attempts',v_row.booking_attempts));
 end loop;
 return v_result;
end; $$;
revoke all on function commerce_private.claim_commerce_shipments_for_booking(integer) from public,anon,authenticated;
grant execute on function commerce_private.claim_commerce_shipments_for_booking(integer) to service_role;
create or replace function public.claim_commerce_shipments_for_booking(p_batch_size integer default 5)
returns jsonb language sql security definer set search_path='' as $$ select commerce_private.claim_commerce_shipments_for_booking(p_batch_size); $$;
revoke all on function public.claim_commerce_shipments_for_booking(integer) from public,anon,authenticated;
grant execute on function public.claim_commerce_shipments_for_booking(integer) to service_role;

create or replace function commerce_private.complete_commerce_shipment_booking(
 p_shipment_id uuid,p_provider_shipment_id text,p_tracking_reference text,p_tracking_url text,p_courier_name text,p_provider_status text
) returns boolean language plpgsql security definer set search_path='' as $$
declare v_s public.commerce_shipments%rowtype; v_status text;
begin
 select * into v_s from public.commerce_shipments where id=p_shipment_id for update;
 if not found or v_s.status<>'booking' or v_s.provider_shipment_id is not null then return false; end if;
 v_status:=case lower(coalesce(p_provider_status,'')) when 'pending' then 'booked' when 'confirmed' then 'booked' when 'picked_up' then 'picked_up'
  when 'in_transit' then 'in_transit' when 'completed' then 'delivered' when 'cancelled' then 'cancelled' else 'exception' end;
 if p_provider_shipment_id is null or char_length(p_provider_shipment_id) not between 3 and 120 or (p_tracking_url is not null and p_tracking_url !~ '^https://') then
  raise exception 'Provider shipment confirmation was incomplete' using errcode='22023';
 end if;
 update public.commerce_shipments set provider_shipment_id=p_provider_shipment_id,tracking_reference=nullif(btrim(coalesce(p_tracking_reference,'')),''),
  tracking_url=p_tracking_url,courier_name=coalesce(nullif(btrim(coalesce(p_courier_name,'')),''),courier_name),status=v_status,
  booked_at=now(),next_attempt_at=null,last_error=null,updated_at=now() where id=p_shipment_id;
 insert into public.commerce_shipment_events(workspace_id,origin_workspace_id,shipment_id,event_fingerprint,provider_event_id,provider_status,normalized_status,message,happened_at)
 values(v_s.workspace_id,v_s.origin_workspace_id,p_shipment_id,encode(extensions.digest(v_s.id::text||':booked:'||p_provider_shipment_id,'sha256'),'hex'),
  p_provider_shipment_id,p_provider_status,v_status,'Shipment booked with courier',now()) on conflict(shipment_id,event_fingerprint) do nothing;
 update public.commerce_dropship_fulfilments set shipment_id=p_shipment_id,status='shipped',
  carrier=coalesce(nullif(btrim(coalesce(p_courier_name,'')),''),carrier),tracking_reference=nullif(btrim(coalesce(p_tracking_reference,'')),''),
  shipped_at=coalesce(shipped_at,now()),updated_at=now()
 where order_id=v_s.order_id and reseller_workspace_id=v_s.workspace_id and supplier_workspace_id=v_s.origin_workspace_id and status='packed';
 return true;
end; $$;
revoke all on function commerce_private.complete_commerce_shipment_booking(uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function commerce_private.complete_commerce_shipment_booking(uuid,text,text,text,text,text) to service_role;
create or replace function public.complete_commerce_shipment_booking(p_shipment_id uuid,p_provider_shipment_id text,p_tracking_reference text,p_tracking_url text,p_courier_name text,p_provider_status text)
returns boolean language sql security definer set search_path='' as $$ select commerce_private.complete_commerce_shipment_booking(p_shipment_id,p_provider_shipment_id,p_tracking_reference,p_tracking_url,p_courier_name,p_provider_status); $$;
revoke all on function public.complete_commerce_shipment_booking(uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.complete_commerce_shipment_booking(uuid,text,text,text,text,text) to service_role;

create or replace function commerce_private.record_commerce_shipment_event(
 p_shipment_id uuid,p_event_fingerprint text,p_provider_event_id text,p_provider_status text,p_normalized_status text,p_location text,p_message text,
 p_happened_at timestamptz,p_tracking_reference text,p_tracking_url text,p_courier_name text
) returns boolean language plpgsql security definer set search_path='' as $$
declare v_s public.commerce_shipments%rowtype; v_current_rank integer; v_next_rank integer;
begin
 if p_event_fingerprint is null or p_event_fingerprint !~ '^[0-9a-f]{64}$' or p_normalized_status not in
  ('booked','picked_up','in_transit','out_for_delivery','delivered','delivery_failed','cancelled','exception') then
  raise exception 'Invalid shipment event' using errcode='22023';
 end if;
 select * into v_s from public.commerce_shipments where id=p_shipment_id for update;
 if not found or v_s.provider_shipment_id is null then return false; end if;
 insert into public.commerce_shipment_events(workspace_id,origin_workspace_id,shipment_id,event_fingerprint,provider_event_id,provider_status,normalized_status,location,message,happened_at)
 values(v_s.workspace_id,v_s.origin_workspace_id,p_shipment_id,p_event_fingerprint,p_provider_event_id,p_provider_status,p_normalized_status,left(p_location,180),left(p_message,500),p_happened_at)
 on conflict(shipment_id,event_fingerprint) do nothing;
 if not found then return true; end if;
 v_current_rank:=case v_s.status when 'awaiting_payment' then 0 when 'awaiting_supplier' then 0 when 'booking_pending' then 0 when 'booking' then 0
  when 'retry_scheduled' then 0 when 'booked' then 1 when 'picked_up' then 2 when 'in_transit' then 3 when 'out_for_delivery' then 4 when 'delivered' then 5 else -1 end;
 v_next_rank:=case p_normalized_status when 'booked' then 1 when 'picked_up' then 2 when 'in_transit' then 3 when 'out_for_delivery' then 4 when 'delivered' then 5 else -1 end;
 if v_next_rank>=v_current_rank or p_normalized_status in ('delivery_failed','cancelled','exception') then
  update public.commerce_shipments set status=p_normalized_status,
   tracking_reference=coalesce(nullif(btrim(coalesce(p_tracking_reference,'')),''),tracking_reference),
   tracking_url=coalesce(p_tracking_url,tracking_url),courier_name=coalesce(nullif(btrim(coalesce(p_courier_name,'')),''),courier_name),
   last_synced_at=now(),updated_at=now() where id=p_shipment_id;
 end if;
 if p_normalized_status='delivered' then
  update public.commerce_dropship_fulfilments set status='delivered',delivered_at=coalesce(delivered_at,now()),updated_at=now()
  where shipment_id=p_shipment_id and status='shipped';
 end if;
 return true;
end; $$;
revoke all on function commerce_private.record_commerce_shipment_event(uuid,text,text,text,text,text,text,timestamptz,text,text,text) from public,anon,authenticated;
grant execute on function commerce_private.record_commerce_shipment_event(uuid,text,text,text,text,text,text,timestamptz,text,text,text) to service_role;
create or replace function public.record_commerce_shipment_event(p_shipment_id uuid,p_event_fingerprint text,p_provider_event_id text,p_provider_status text,p_normalized_status text,p_location text,p_message text,p_happened_at timestamptz,p_tracking_reference text,p_tracking_url text,p_courier_name text)
returns boolean language sql security definer set search_path='' as $$
 select commerce_private.record_commerce_shipment_event(p_shipment_id,p_event_fingerprint,p_provider_event_id,p_provider_status,p_normalized_status,p_location,p_message,p_happened_at,p_tracking_reference,p_tracking_url,p_courier_name);
$$;
revoke all on function public.record_commerce_shipment_event(uuid,text,text,text,text,text,text,timestamptz,text,text,text) from public,anon,authenticated;
grant execute on function public.record_commerce_shipment_event(uuid,text,text,text,text,text,text,timestamptz,text,text,text) to service_role;

create or replace function commerce_private.fail_commerce_shipment_booking(p_shipment_id uuid,p_error text)
returns text language plpgsql security definer set search_path='' as $$
declare v_attempts integer; v_status text;
begin
 select booking_attempts into v_attempts from public.commerce_shipments where id=p_shipment_id and status='booking' for update;
 if not found then return 'unchanged'; end if;
 v_status:=case when v_attempts>=8 then 'failed' else 'retry_scheduled' end;
 update public.commerce_shipments set status=v_status,
  next_attempt_at=case when v_status='retry_scheduled' then now()+make_interval(mins=>least(60,power(2,least(v_attempts,6))::integer)) else null end,
  last_error=left(coalesce(p_error,'Booking failed'),500),updated_at=now() where id=p_shipment_id;
 return v_status;
end; $$;
revoke all on function commerce_private.fail_commerce_shipment_booking(uuid,text) from public,anon,authenticated;
grant execute on function commerce_private.fail_commerce_shipment_booking(uuid,text) to service_role;
create or replace function public.fail_commerce_shipment_booking(p_shipment_id uuid,p_error text)
returns text language sql security definer set search_path='' as $$ select commerce_private.fail_commerce_shipment_booking(p_shipment_id,p_error); $$;
revoke all on function public.fail_commerce_shipment_booking(uuid,text) from public,anon,authenticated;
grant execute on function public.fail_commerce_shipment_booking(uuid,text) to service_role;

create or replace function public.get_guest_commerce_shipment_tracking(p_public_token text)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('status',s.status,'courier_name',s.courier_name,'tracking_reference',s.tracking_reference,
  'tracking_url',s.tracking_url,'created_at',s.created_at,'events',coalesce((select jsonb_agg(jsonb_build_object('status',e.normalized_status,
   'message',e.message,'location',e.location,'happened_at',e.happened_at) order by e.happened_at nulls last,e.received_at)
   from public.commerce_shipment_events e where e.shipment_id=s.id),'[]'::jsonb)) order by s.created_at),'[]'::jsonb)
 from public.commerce_shipments s join public.commerce_orders o on o.id=s.order_id and o.workspace_id=s.workspace_id
 where o.public_token=p_public_token and p_public_token ~ '^[0-9a-f]{32}$' and o.payment_status='paid';
$$;
revoke all on function public.get_guest_commerce_shipment_tracking(text) from public;
grant execute on function public.get_guest_commerce_shipment_tracking(text) to anon,authenticated;

create or replace function public.commerce_get_worker_secret(p_name text)
returns text language plpgsql security definer set search_path='' as $$
declare v_secret text;
begin
 if coalesce(auth.jwt()->>'role','')<>'service_role' then raise exception 'Service role required' using errcode='42501'; end if;
 if p_name not in ('commerce_worker_header_secret','commerce_worker_api_key','commerce_paystack_preview_secret','commerce_paystack_production_secret',
   'commerce_flutterwave_preview_secret','commerce_flutterwave_production_secret','commerce_shipbubble_api_key') then
  raise exception 'Unknown worker secret' using errcode='22023';
 end if;
 select decrypted_secret into v_secret from vault.decrypted_secrets where name=p_name limit 1;
 return v_secret;
end; $$;
revoke all on function public.commerce_get_worker_secret(text) from public,anon,authenticated;
grant execute on function public.commerce_get_worker_secret(text) to service_role;
