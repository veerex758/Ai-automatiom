-- Regression guard for the workspace invitation auth.users foreign-key indexes.
-- Runs against the disposable database created by Database CI.

begin;

do $$
declare
  v_table oid := to_regclass('public.commerce_workspace_invitations');
  v_created_by oid := to_regclass('public.commerce_workspace_invitations_created_by_idx');
  v_accepted_by oid := to_regclass('public.commerce_workspace_invitations_accepted_by_idx');
begin
  if v_table is null then
    raise exception 'Commerce workspace invitations table is missing';
  end if;

  if v_created_by is null
    or not exists (
      select 1 from pg_index
      where indexrelid = v_created_by
        and indrelid = v_table
        and indisvalid
        and indisready
    )
    or pg_get_indexdef(v_created_by) not ilike '%(created_by)%' then
    raise exception 'Missing or invalid created_by foreign-key index';
  end if;

  if v_accepted_by is null
    or not exists (
      select 1 from pg_index
      where indexrelid = v_accepted_by
        and indrelid = v_table
        and indisvalid
        and indisready
    )
    or pg_get_indexdef(v_accepted_by) not ilike '%(accepted_by)%' then
    raise exception 'Missing or invalid accepted_by foreign-key index';
  end if;
end;
$$;

rollback;
