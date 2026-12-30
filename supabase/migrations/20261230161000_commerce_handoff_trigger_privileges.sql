-- Trigger-only SECURITY DEFINER function. PostgreSQL executes this through its
-- installed trigger binding; no API role needs direct EXECUTE permission.
revoke all on function commerce_private.require_handoff_before_order_fulfillment()
  from public, anon, authenticated, service_role;
