-- Structural security regression checks for the Social Commerce foundation.
do $$
declare
  v_table text;
  v_rls boolean;
begin
  foreach v_table in array array[
    'commerce_social_channels','commerce_social_contacts','commerce_social_conversations',
    'commerce_social_messages','commerce_social_product_shares','commerce_social_order_captures',
    'commerce_social_webhook_events','commerce_social_automation_rules','commerce_social_automation_runs'
  ] loop
    select c.relrowsecurity into v_rls
    from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='public' and c.relname=v_table and c.relkind='r';
    if v_rls is distinct from true then
      raise exception 'Social Commerce table % is missing or RLS is disabled',v_table;
    end if;
  end loop;

  if has_table_privilege('anon','public.commerce_social_webhook_events','select')
     or has_table_privilege('authenticated','public.commerce_social_webhook_events','select') then
    raise exception 'Social webhook event ledger must not be readable by client roles';
  end if;
  if has_table_privilege('anon','public.commerce_social_messages','insert')
     or has_table_privilege('authenticated','public.commerce_social_messages','insert')
     or has_table_privilege('authenticated','public.commerce_social_messages','update') then
    raise exception 'Social messages and delivery state must not be client-writable';
  end if;
  if has_table_privilege('anon','public.commerce_social_channels','insert')
     or has_table_privilege('authenticated','public.commerce_social_channels','insert')
     or has_table_privilege('authenticated','public.commerce_social_channels','update') then
    raise exception 'Social channel credentials and connection state must not be client-writable';
  end if;
  if has_table_privilege('authenticated','public.commerce_social_product_shares','insert')
     or has_table_privilege('authenticated','public.commerce_social_order_captures','insert')
     or has_table_privilege('authenticated','public.commerce_social_automation_runs','insert') then
    raise exception 'Publishing, order conversion and automation outcomes must be server-owned';
  end if;
  if not has_table_privilege('service_role','public.commerce_social_webhook_events','insert')
     or not has_table_privilege('service_role','public.commerce_social_webhook_events','update') then
    raise exception 'Service role must be able to process the webhook idempotency ledger';
  end if;
end;
$$;
