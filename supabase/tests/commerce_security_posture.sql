-- Fail-closed database security posture assertions for Commerce.
-- This file intentionally contains no fixtures; behavioural/tenant tests live
-- in the companion commerce_*_hardening.sql files and run in the same CI stage.
do $security_posture$
declare
  v_name text;
  v_signature text;
  v_function regprocedure;
begin
  if exists (
    select 1
    from pg_class c
    join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relkind in ('r','p') and not c.relrowsecurity
  ) then
    raise exception 'Security gate: every public base table must have RLS enabled';
  end if;

  if to_regclass('public.commerce_storefront_editor_settings') is not null then
    raise exception 'Security gate: security-definer storefront settings view must not exist';
  end if;

  v_function := to_regprocedure('public.get_commerce_storefront_editor_settings(uuid)');
  if v_function is null
    or not has_function_privilege('authenticated',v_function,'EXECUTE')
    or has_function_privilege('anon',v_function,'EXECUTE') then
    raise exception 'Security gate: storefront editor settings must use the authenticated, guarded RPC';
  end if;

  if not has_schema_privilege('service_role','commerce_private','USAGE') then
    raise exception 'Security gate: trusted backend service role cannot use commerce_private';
  end if;

  if has_column_privilege('anon','public.commerce_sales_channels','settings','SELECT')
    or has_column_privilege('authenticated','public.commerce_sales_channels','settings','SELECT') then
    raise exception 'Security gate: client roles must not directly read sales-channel settings';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname='public'
      and tablename in (
        'commerce_customers','commerce_audit_logs','commerce_orders',
        'commerce_order_items','commerce_payment_attempts'
      )
      and cmd='ALL'
      and (qual ilike '%is_workspace_member%' or with_check ilike '%is_workspace_member%')
  ) then
    raise exception 'Security gate: membership-wide ALL policies remain on sensitive Commerce tables';
  end if;

  -- Legacy cashier migrations create broad non-cashier policies which
  -- PostgreSQL combines with permission policies using OR. They must not
  -- survive on order items or payment attempts.
  if exists (
    select 1 from pg_policies
    where schemaname='public'
      and (
        (tablename='commerce_order_items' and policyname='non-cashier members read order items')
        or (tablename='commerce_payment_attempts' and policyname='non-cashier members read payment attempts')
      )
  ) then
    raise exception 'Security gate: legacy membership-wide order-item/payment policies remain';
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname='public'
      and tablename='commerce_workspace_members'
      and policyname='staff managers can read workspace member directory'
      and cmd='SELECT'
      and qual ilike '%staff.read%'
  ) then
    raise exception 'Security gate: staff directory must be guarded by the explicit staff.read permission';
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname='public' and tablename='commerce_customers'
      and policyname='CRM roles read customer profiles' and cmd='SELECT'
  ) or not exists (
    select 1 from pg_policies
    where schemaname='public' and tablename='commerce_audit_logs'
      and policyname='commerce_audit_logs_owner_admin_read' and cmd='SELECT'
  ) or not exists (
    select 1 from pg_policies
    where schemaname='public' and tablename='commerce_orders'
      and policyname='commerce_orders_permission_read' and cmd='SELECT'
  ) or not exists (
    select 1 from pg_policies
    where schemaname='public' and tablename='commerce_payment_attempts'
      and policyname='commerce_payment_attempts_finance_read' and cmd='SELECT'
  ) then
    raise exception 'Security gate: explicit CRM, audit, order and finance read policies are required';
  end if;

  -- New Auth users must receive a permanent public account ID through the
  -- installed Auth trigger; the trigger function itself is never an API RPC.
  v_function := to_regprocedure('commerce_private.create_account_id_for_auth_user()');
  if v_function is null
    or not exists (
      select 1 from pg_trigger t
      where t.tgrelid='auth.users'::regclass
        and t.tgname='commerce_create_account_id_after_signup'
        and not t.tgisinternal
    )
    or has_function_privilege('anon',v_function,'EXECUTE')
    or has_function_privilege('authenticated',v_function,'EXECUTE')
    or has_function_privilege('service_role',v_function,'EXECUTE') then
    raise exception 'Security gate: public account ID signup trigger must exist without direct API/service execution';
  end if;

  if has_table_privilege('anon','public.commerce_accounts','SELECT')
    or not has_table_privilege('authenticated','public.commerce_accounts','SELECT')
    or has_table_privilege('authenticated','public.commerce_accounts','INSERT')
    or has_table_privilege('authenticated','public.commerce_accounts','UPDATE')
    or has_table_privilege('authenticated','public.commerce_accounts','DELETE')
    or not has_table_privilege('service_role','public.commerce_accounts','SELECT')
    or has_table_privilege('service_role','public.commerce_accounts','INSERT')
    or has_table_privilege('service_role','public.commerce_accounts','UPDATE')
    or has_table_privilege('service_role','public.commerce_accounts','DELETE') then
    raise exception 'Security gate: commerce_accounts must have SELECT-only API/service grants with owner RLS';
  end if;

  -- Trigger functions are executed by trigger bindings, not directly by API roles.
  if exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    join pg_trigger t on t.tgfoid=p.oid
    where not t.tgisinternal and n.nspname='commerce_private' and p.prosecdef
      and (
        has_function_privilege('anon',p.oid,'EXECUTE')
        or has_function_privilege('authenticated',p.oid,'EXECUTE')
        or has_function_privilege('service_role',p.oid,'EXECUTE')
      )
  ) then
    raise exception 'Security gate: a private SECURITY DEFINER trigger function has direct API/service execution';
  end if;

  -- Server-side rate-limit counters are called through the service-role
  -- Commerce admin client, never directly by browser roles.
  for v_name,v_signature in
    select * from (values
      ('consume_commerce_ai_request_rate_limit','text'),
      ('consume_commerce_shipping_quote_rate_limit','text')
    ) as rate_limit_functions(name,signature)
  loop
    v_function := to_regprocedure('public.' || v_name || '(' || v_signature || ')');
    if v_function is null
      or has_function_privilege('anon',v_function,'EXECUTE')
      or has_function_privilege('authenticated',v_function,'EXECUTE')
      or not has_function_privilege('service_role',v_function,'EXECUTE') then
      raise exception 'Security gate: rate-limit RPC must be service-role-only for %(%)',v_name,v_signature;
    end if;
  end loop;

  -- Queue, payment reconciliation, secret retrieval and shipment worker RPCs
  -- are server-only. Do not widen these grants to fix a client-side call path.
  for v_name,v_signature in
    select * from (values
      ('archive_commerce_payment_webhook_dlq_job','bigint'),
      ('archive_commerce_payment_webhook_job','bigint'),
      ('claim_commerce_payment_reconciliation_jobs','integer'),
      ('claim_commerce_shipments_for_booking','integer'),
      ('commerce_get_worker_secret','text'),
      ('complete_commerce_payment_reconciliation','uuid'),
      ('complete_commerce_shipment_booking','uuid,text,text,text,text,text'),
      ('enqueue_commerce_payment_webhook','text,text,text,text,text,text,text'),
      ('fail_commerce_payment_webhook_job','bigint,uuid,integer,text'),
      ('fail_commerce_shipment_booking','uuid,text'),
      ('mark_commerce_payment_webhook_terminal','uuid,text'),
      ('read_commerce_payment_webhook_dlq_jobs','integer,integer'),
      ('read_commerce_payment_webhook_jobs','integer,integer'),
      ('record_commerce_payment_reconciliation_error','uuid,text'),
      ('record_commerce_shipment_event','uuid,text,text,text,text,text,text,timestamptz,text,text,text'),
      ('requeue_commerce_payment_webhook_event','uuid')
    ) as worker_functions(name,signature)
  loop
    v_function := to_regprocedure('public.' || v_name || '(' || v_signature || ')');
    if v_function is null
      or has_function_privilege('anon',v_function,'EXECUTE')
      or has_function_privilege('authenticated',v_function,'EXECUTE')
      or not has_function_privilege('service_role',v_function,'EXECUTE') then
      raise exception 'Security gate: worker RPC grant mismatch for %(%)',v_name,v_signature;
    end if;
  end loop;

  -- Guest checkout is exposed through the validated server API. Every existing public
  -- guest-order creation overload is server-only; browser roles must not bypass
  -- the API's price, inventory, idempotency, shipping and payment checks.
  if not exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public'
      and p.proname = 'create_guest_commerce_order'
  ) then
    raise exception 'Security gate: guest order creation RPCs are missing';
  end if;

  for v_function in
    select p.oid::regprocedure
    from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public'
      and p.proname = 'create_guest_commerce_order'
  loop
    if has_function_privilege('anon',v_function,'EXECUTE')
      or has_function_privilege('authenticated',v_function,'EXECUTE')
      or not has_function_privilege('service_role',v_function,'EXECUTE') then
      raise exception 'Security gate: guest order creation RPC % must be service-role only',v_function;
    end if;
  end loop;

  -- Guests still retrieve their own order through the opaque public token.
  v_function := to_regprocedure('public.get_guest_commerce_order_status(text)');
  if v_function is null
    or not has_function_privilege('anon',v_function,'EXECUTE')
    or not has_function_privilege('authenticated',v_function,'EXECUTE') then
    raise exception 'Security gate: token-scoped guest order status lookup must remain available';
  end if;

  -- Private SECURITY DEFINER implementation functions must never inherit
  -- EXECUTE from PUBLIC. The exact role grants required by invoker wrappers,
  -- RLS policies and trusted workers are asserted below.
  if exists (
    select 1
    from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
    cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    where n.nspname='commerce_private'
      and p.prosecdef
      and a.grantee=0
      and a.privilege_type='EXECUTE'
  ) then
    raise exception 'Security gate: Commerce private SECURITY DEFINER functions retain PUBLIC EXECUTE';
  end if;

  if has_function_privilege('anon','commerce_private.has_workspace_role(uuid,text[])','EXECUTE')
    or not has_function_privilege('authenticated','commerce_private.has_workspace_role(uuid,text[])','EXECUTE')
    or has_function_privilege('anon','commerce_private.is_workspace_member(uuid)','EXECUTE')
    or not has_function_privilege('authenticated','commerce_private.is_workspace_member(uuid)','EXECUTE') then
    raise exception 'Security gate: RLS helpers must remain authenticated-only';
  end if;

  if has_function_privilege('anon','commerce_private.enqueue_commerce_payment_webhook_internal(text,text,text,text,text,text,text)','EXECUTE')
    or has_function_privilege('authenticated','commerce_private.enqueue_commerce_payment_webhook_internal(text,text,text,text,text,text,text)','EXECUTE')
    or not has_function_privilege('service_role','commerce_private.enqueue_commerce_payment_webhook_internal(text,text,text,text,text,text,text)','EXECUTE')
    or has_function_privilege('anon','public.enqueue_commerce_payment_webhook(text,text,text,text,text,text,text)','EXECUTE')
    or has_function_privilege('authenticated','public.enqueue_commerce_payment_webhook(text,text,text,text,text,text,text)','EXECUTE')
    or not has_function_privilege('service_role','public.enqueue_commerce_payment_webhook(text,text,text,text,text,text,text)','EXECUTE') then
    raise exception 'Security gate: payment webhook enqueue must remain service-role only';
  end if;

  v_function := to_regprocedure('public.get_commerce_inventory_replenishment(uuid)');
  if v_function is null
    or has_function_privilege('anon',v_function,'EXECUTE')
    or not has_function_privilege('authenticated',v_function,'EXECUTE')
    or not has_function_privilege('service_role',v_function,'EXECUTE') then
    raise exception 'Security gate: inventory replenishment must require authenticated callers or trusted service workers';
  end if;

  v_function := to_regprocedure('public.get_commerce_storefront(text,text)');
  if v_function is null
    or not has_function_privilege('anon',v_function,'EXECUTE')
    or not has_function_privilege('authenticated',v_function,'EXECUTE') then
    raise exception 'Security gate: public storefront read endpoint must remain available';
  end if;

  -- Guest payment failure is a privileged server-side recovery operation.
  v_function := to_regprocedure('public.fail_guest_commerce_payment_initialization(uuid)');
  if v_function is null
    or has_function_privilege('anon',v_function,'EXECUTE')
    or has_function_privilege('authenticated',v_function,'EXECUTE')
    or not has_function_privilege('service_role',v_function,'EXECUTE') then
    raise exception 'Security gate: guest payment failure recovery must be service-role only';
  end if;

  v_function := to_regprocedure('commerce_private.fail_guest_payment_initialization(uuid)');
  if v_function is null
    or has_function_privilege('anon',v_function,'EXECUTE')
    or has_function_privilege('authenticated',v_function,'EXECUTE')
    or not has_function_privilege('service_role',v_function,'EXECUTE') then
    raise exception 'Security gate: private guest payment failure implementation must be service-role only';
  end if;
end;
$security_posture$;
