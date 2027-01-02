begin;

do $fn$
declare
  v_rls boolean;
  v_columns integer;
  v_constraint text;
begin
  select c.relrowsecurity into v_rls
  from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname='public' and c.relname='commerce_marketing_campaigns';
  if v_rls is distinct from true then
    raise exception 'Marketing campaign drafts must have RLS enabled';
  end if;

  if has_table_privilege('anon','public.commerce_marketing_campaigns','select')
    or has_table_privilege('authenticated','public.commerce_marketing_campaigns','select')
    or has_table_privilege('anon','public.commerce_marketing_campaigns','insert')
    or has_table_privilege('authenticated','public.commerce_marketing_campaigns','insert')
    or has_table_privilege('authenticated','public.commerce_marketing_campaigns','update') then
    raise exception 'Browser roles must not bypass workspace-scoped campaign server actions';
  end if;

  if not has_table_privilege('service_role','public.commerce_marketing_campaigns','select')
    or not has_table_privilege('service_role','public.commerce_marketing_campaigns','insert')
    or not has_table_privilege('service_role','public.commerce_marketing_campaigns','update') then
    raise exception 'Trusted merchant campaign service lacks required access';
  end if;

  select count(*) into v_columns
  from information_schema.columns
  where table_schema='public' and table_name='commerce_marketing_campaigns'
    and column_name in ('workspace_id','store_id','share_link_id','campaign_name','channel',
      'message_copy','audience_notes','status','created_by','approved_by','approved_at');
  if v_columns<>11 then
    raise exception 'Merchant campaign draft schema is missing required fields';
  end if;

  select pg_get_constraintdef(c.oid) into v_constraint
  from pg_constraint c
  where c.conrelid='public.commerce_marketing_campaigns'::regclass
    and c.contype='c' and pg_get_constraintdef(c.oid) ilike '%status%approved_at%approved_by%';
  if v_constraint is null then
    raise exception 'Campaign approval state constraint is missing';
  end if;
end;
$fn$;

rollback;
