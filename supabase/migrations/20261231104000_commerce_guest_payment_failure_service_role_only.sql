-- Guest payment initialization failure is a server-side recovery operation.
-- Checkout and retry API routes use the service-key Commerce payment client;
-- never expose payment-attempt UUID cancellation to anonymous/authenticated users.
revoke all on function public.fail_guest_commerce_payment_initialization(uuid)
  from public, anon, authenticated;
grant execute on function public.fail_guest_commerce_payment_initialization(uuid)
  to service_role;

revoke all on function commerce_private.fail_guest_payment_initialization(uuid)
  from public, anon, authenticated;
grant execute on function commerce_private.fail_guest_payment_initialization(uuid)
  to service_role;
