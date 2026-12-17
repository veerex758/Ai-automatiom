-- Durable, workspace-user scoped throttling for paid AI-assistance requests.
-- Reuses the private guest rate-limit ledger. The shipping-quote limiter introduced
-- a namespaced key, so permit that format as well as the original 64-char HMAC keys.
alter table commerce_private.guest_checkout_rate_limits
  drop constraint if exists guest_checkout_rate_limits_rate_key_check;

alter table commerce_private.guest_checkout_rate_limits
  add constraint guest_checkout_rate_limits_rate_key_check
  check (
    rate_key ~ '^[0-9a-f]{64}
create or replace function commerce_private.consume_commerce_ai_request_rate_limit_internal(p_rate_limit_key text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempts integer;
begin
  if p_rate_limit_key is null or p_rate_limit_key !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid AI rate-limit key' using errcode = '22023';
  end if;

  delete from commerce_private.guest_checkout_rate_limits
  where updated_at < now() - interval '2 days';

  insert into commerce_private.guest_checkout_rate_limits(rate_key, window_started_at, attempt_count, updated_at)
  values (p_rate_limit_key, now(), 1, now())
  on conflict(rate_key) do update
  set attempt_count = case
        when commerce_private.guest_checkout_rate_limits.window_started_at < now() - interval '1 hour'
          then 1
        else commerce_private.guest_checkout_rate_limits.attempt_count + 1
      end,
      window_started_at = case
        when commerce_private.guest_checkout_rate_limits.window_started_at < now() - interval '1 hour'
          then now()
        else commerce_private.guest_checkout_rate_limits.window_started_at
      end,
      updated_at = now()
  returning attempt_count into v_attempts;

  return v_attempts <= 20;
end;
$$;

revoke all on function commerce_private.consume_commerce_ai_request_rate_limit_internal(text)
  from public, anon, authenticated;
grant execute on function commerce_private.consume_commerce_ai_request_rate_limit_internal(text)
  to service_role;

create or replace function public.consume_commerce_ai_request_rate_limit(p_rate_limit_key text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select commerce_private.consume_commerce_ai_request_rate_limit_internal(p_rate_limit_key);
$$;

revoke all on function public.consume_commerce_ai_request_rate_limit(text)
  from public, anon, authenticated;
grant execute on function public.consume_commerce_ai_request_rate_limit(text)
  to service_role;

    or rate_key ~ '^shipping:[0-9a-f]{64}
create or replace function commerce_private.consume_commerce_ai_request_rate_limit_internal(p_rate_limit_key text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempts integer;
begin
  if p_rate_limit_key is null or p_rate_limit_key !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid AI rate-limit key' using errcode = '22023';
  end if;

  delete from commerce_private.guest_checkout_rate_limits
  where updated_at < now() - interval '2 days';

  insert into commerce_private.guest_checkout_rate_limits(rate_key, window_started_at, attempt_count, updated_at)
  values (p_rate_limit_key, now(), 1, now())
  on conflict(rate_key) do update
  set attempt_count = case
        when commerce_private.guest_checkout_rate_limits.window_started_at < now() - interval '1 hour'
          then 1
        else commerce_private.guest_checkout_rate_limits.attempt_count + 1
      end,
      window_started_at = case
        when commerce_private.guest_checkout_rate_limits.window_started_at < now() - interval '1 hour'
          then now()
        else commerce_private.guest_checkout_rate_limits.window_started_at
      end,
      updated_at = now()
  returning attempt_count into v_attempts;

  return v_attempts <= 20;
end;
$$;

revoke all on function commerce_private.consume_commerce_ai_request_rate_limit_internal(text)
  from public, anon, authenticated;
grant execute on function commerce_private.consume_commerce_ai_request_rate_limit_internal(text)
  to service_role;

create or replace function public.consume_commerce_ai_request_rate_limit(p_rate_limit_key text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select commerce_private.consume_commerce_ai_request_rate_limit_internal(p_rate_limit_key);
$$;

revoke all on function public.consume_commerce_ai_request_rate_limit(text)
  from public, anon, authenticated;
grant execute on function public.consume_commerce_ai_request_rate_limit(text)
  to service_role;

  );

create or replace function commerce_private.consume_commerce_ai_request_rate_limit_internal(p_rate_limit_key text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_attempts integer;
begin
  if p_rate_limit_key is null or p_rate_limit_key !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid AI rate-limit key' using errcode = '22023';
  end if;

  delete from commerce_private.guest_checkout_rate_limits
  where updated_at < now() - interval '2 days';

  insert into commerce_private.guest_checkout_rate_limits(rate_key, window_started_at, attempt_count, updated_at)
  values (p_rate_limit_key, now(), 1, now())
  on conflict(rate_key) do update
  set attempt_count = case
        when commerce_private.guest_checkout_rate_limits.window_started_at < now() - interval '1 hour'
          then 1
        else commerce_private.guest_checkout_rate_limits.attempt_count + 1
      end,
      window_started_at = case
        when commerce_private.guest_checkout_rate_limits.window_started_at < now() - interval '1 hour'
          then now()
        else commerce_private.guest_checkout_rate_limits.window_started_at
      end,
      updated_at = now()
  returning attempt_count into v_attempts;

  return v_attempts <= 20;
end;
$$;

revoke all on function commerce_private.consume_commerce_ai_request_rate_limit_internal(text)
  from public, anon, authenticated;
grant execute on function commerce_private.consume_commerce_ai_request_rate_limit_internal(text)
  to service_role;

create or replace function public.consume_commerce_ai_request_rate_limit(p_rate_limit_key text)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select commerce_private.consume_commerce_ai_request_rate_limit_internal(p_rate_limit_key);
$$;

revoke all on function public.consume_commerce_ai_request_rate_limit(text)
  from public, anon, authenticated;
grant execute on function public.consume_commerce_ai_request_rate_limit(text)
  to service_role;
