-- Durable transactional notification queue: privacy, opt-in and worker access.
begin;

do $fn$
declare
  v_rls boolean;
  v_default text;
  v_expected_triggers integer;
  v_sensitive_columns integer;
begin
  select c.column_default into v_default
  from information_schema.columns c
  where c.table_schema='public' and c.table_name='commerce_order_addresses'
    and c.column_name='transactional_sms_opt_in';
  if v_default is null or lower(v_default)<>'false' then
    raise exception 'Transactional SMS consent must default to opt-out';
  end if;

  select t.relrowsecurity into v_rls
  from pg_class t join pg_namespace n on n.oid=t.relnamespace
  where n.nspname='public' and t.relname='commerce_transactional_notification_outbox';
  if v_rls is distinct from true then
    raise exception 'Transactional notification outbox must have RLS enabled';
  end if;

  if has_table_privilege('anon','public.commerce_transactional_notification_outbox','select')
    or has_table_privilege('authenticated','public.commerce_transactional_notification_outbox','select')
    or has_table_privilege('anon','public.commerce_transactional_notification_outbox','insert')
    or has_table_privilege('authenticated','public.commerce_transactional_notification_outbox','insert') then
    raise exception 'Browser roles must not directly read or write notification outbox';
  end if;

  if not has_table_privilege('service_role','public.commerce_transactional_notification_outbox','select')
    or not has_table_privilege('service_role','public.commerce_transactional_notification_outbox','insert')
    or not has_table_privilege('service_role','public.commerce_transactional_notification_outbox','update') then
    raise exception 'Trusted worker lacks outbox privileges';
  end if;

  if has_function_privilege('anon','public.claim_commerce_transactional_notifications(text,integer)','execute')
    or has_function_privilege('authenticated','public.claim_commerce_transactional_notifications(text,integer)','execute')
    or not has_function_privilege('service_role','public.claim_commerce_transactional_notifications(text,integer)','execute') then
    raise exception 'Notification claims must be service-role only';
  end if;

  if has_function_privilege('anon','public.complete_commerce_transactional_notification(uuid,text,text)','execute')
    or has_function_privilege('authenticated','public.fail_commerce_transactional_notification(uuid,text,text)','execute') then
    raise exception 'Notification completion/failure RPCs must be service-role only';
  end if;

  if has_function_privilege('anon','public.suppress_commerce_transactional_notification(uuid,text,text)','execute')
    or has_function_privilege('authenticated','public.suppress_commerce_transactional_notification(uuid,text,text)','execute')
    or not has_function_privilege('service_role','public.suppress_commerce_transactional_notification(uuid,text,text)','execute') then
    raise exception 'Notification suppression RPC must be service-role only';
  end if;

  select count(*) into v_expected_triggers
  from pg_trigger t
  join pg_class c on c.oid=t.tgrelid
  join pg_namespace n on n.oid=c.relnamespace
  where not t.tgisinternal and n.nspname='public'
    and t.tgname in ('commerce_orders_transactional_notification','commerce_shipments_transactional_notification');
  if v_expected_triggers<>2 then
    raise exception 'Both payment and shipment notification triggers must exist';
  end if;

  select count(*) into v_sensitive_columns
  from information_schema.columns
  where table_schema='public' and table_name='commerce_transactional_notification_outbox'
    and column_name in ('phone','recipient_phone','email','recipient_email','message','message_body','sms_body');
  if v_sensitive_columns<>0 then
    raise exception 'Outbox must not persist recipient PII or message bodies';
  end if;
end;
$fn$;

rollback;
