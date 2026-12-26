begin;

-- Exercise the server-only RPC under the same role used by the AI endpoint.
set local role service_role;

do $$
declare
  v_ai_key text := md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text);
  v_other_key text := md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text);
  v_shipping_key text := md5(gen_random_uuid()::text) || md5(gen_random_uuid()::text);
  v_attempt integer;
begin
  if public.consume_commerce_ai_request_rate_limit(v_ai_key) is distinct from true then
    raise exception 'First AI request should be allowed';
  end if;

  for v_attempt in 1..19 loop
    if public.consume_commerce_ai_request_rate_limit(v_ai_key) is distinct from true then
      raise exception 'AI request % should be allowed within the hourly limit', v_attempt + 1;
    end if;
  end loop;

  if public.consume_commerce_ai_request_rate_limit(v_ai_key) is distinct from false then
    raise exception 'Twenty-first AI request should be throttled';
  end if;

  if public.consume_commerce_ai_request_rate_limit(v_other_key) is distinct from true then
    raise exception 'A separate user key should have an independent limit';
  end if;

  if public.consume_commerce_shipping_quote_rate_limit(v_shipping_key) is distinct from true then
    raise exception 'Namespaced shipping rate-limit keys must remain accepted';
  end if;
end;
$$;

rollback;
