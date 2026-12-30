-- Rate-limit RPCs are called by server routes using the trusted Commerce
-- admin client. They are not client-callable APIs. SECURITY DEFINER wrappers
-- must not inherit the broad public-schema function default ACL.
revoke all on function public.consume_commerce_ai_request_rate_limit(text)
  from public,anon,authenticated;
grant execute on function public.consume_commerce_ai_request_rate_limit(text)
  to service_role;

revoke all on function commerce_private.consume_commerce_ai_request_rate_limit_internal(text)
  from public,anon,authenticated;
grant execute on function commerce_private.consume_commerce_ai_request_rate_limit_internal(text)
  to service_role;

revoke all on function public.consume_commerce_shipping_quote_rate_limit(text)
  from public,anon,authenticated;
grant execute on function public.consume_commerce_shipping_quote_rate_limit(text)
  to service_role;

revoke all on function commerce_private.consume_commerce_shipping_quote_rate_limit_internal(text)
  from public,anon,authenticated;
grant execute on function commerce_private.consume_commerce_shipping_quote_rate_limit_internal(text)
  to service_role;
