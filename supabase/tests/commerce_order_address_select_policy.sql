-- The consolidated SELECT policy preserves both merchant and assigned-supplier
-- access paths while preventing duplicate permissive policies on private addresses.
begin;

do $$
declare
  v_policy_count integer;
  v_policy_qual text;
begin
  select count(*), max(qual)
  into v_policy_count, v_policy_qual
  from pg_policies
  where schemaname = 'public'
    and tablename = 'commerce_order_addresses'
    and cmd = 'SELECT'
    and 'authenticated' = any(roles);

  if v_policy_count <> 1 then
    raise exception 'Expected one authenticated SELECT policy for commerce_order_addresses, found %', v_policy_count;
  end if;

  if v_policy_qual not ilike '%has_workspace_role%'
    or v_policy_qual not ilike '%can_read_dropship_order_address%' then
    raise exception 'The consolidated address policy must preserve both workspace and assigned-supplier authorization paths';
  end if;

  if exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'commerce_order_addresses'
      and policyname in (
        'workspace operators read order delivery addresses',
        'assigned supplier operators read dropship delivery addresses'
      )
  ) then
    raise exception 'Legacy address SELECT policies must not remain after consolidation';
  end if;
end;
$$;

rollback;
