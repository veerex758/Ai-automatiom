begin;

do $$
begin
  if has_table_privilege('anon', 'public.commerce_api_keys', 'select')
    or has_table_privilege('authenticated', 'public.commerce_api_keys', 'select')
    or has_table_privilege('authenticated', 'public.commerce_api_keys', 'insert')
    or has_table_privilege('authenticated', 'public.commerce_api_keys', 'update') then
    raise exception 'Browser roles must not access developer API credentials directly';
  end if;

  if has_function_privilege('anon', 'public.consume_commerce_api_rate_limit(uuid, integer)', 'execute')
    or has_function_privilege('authenticated', 'public.consume_commerce_api_rate_limit(uuid, integer)', 'execute') then
    raise exception 'Only the server role may consume developer API rate limits';
  end if;
end;
$$;

set local role service_role;

do $$
declare
  v_key_id uuid := gen_random_uuid();
  v_other_key_id uuid := gen_random_uuid();
  v_attempt integer;
begin
  if public.consume_commerce_api_rate_limit(v_key_id, 60) is distinct from true then
    raise exception 'The first API request should be allowed';
  end if;

  for v_attempt in 2..60 loop
    if public.consume_commerce_api_rate_limit(v_key_id, 60) is distinct from true then
      raise exception 'API request % should be allowed within the minute limit', v_attempt;
    end if;
  end loop;

  if public.consume_commerce_api_rate_limit(v_key_id, 60) is distinct from false then
    raise exception 'The sixty-first API request should be rate limited';
  end if;

  if public.consume_commerce_api_rate_limit(v_other_key_id, 60) is distinct from true then
    raise exception 'A second API key must have an independent rate limit';
  end if;
end;
$$;

rollback;
