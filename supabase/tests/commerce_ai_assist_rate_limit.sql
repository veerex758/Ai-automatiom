begin;

-- Run as the same role used by the server-only AI RPC.
set local role service_role;

select case
  when public.consume_commerce_ai_request_rate_limit(repeat('a', 64)) is true then 1
  else 1 / 0
end as first_ai_attempt_is_allowed;

select case
  when bool_and(public.consume_commerce_ai_request_rate_limit(repeat('a', 64)) is true) then 1
  else 1 / 0
end as attempts_up_to_twenty_are_allowed
from generate_series(1, 19);

select case
  when public.consume_commerce_ai_request_rate_limit(repeat('a', 64)) is false then 1
  else 1 / 0
end as twenty_first_ai_attempt_is_throttled;

select case
  when public.consume_commerce_ai_request_rate_limit(repeat('b', 64)) is true then 1
  else 1 / 0
end as separate_workspace_user_key_has_independent_limit;

select case
  when public.consume_commerce_shipping_quote_rate_limit(repeat('c', 64)) is true then 1
  else 1 / 0
end as namespaced_shipping_rate_key_is_accepted;

rollback;
