-- Authenticated users read only their own public account ID through RLS.
-- Trusted backend service_role retains read-only access; no API role receives
-- anonymous or direct write access. Public-schema defaults are broad here.
revoke all on table public.commerce_accounts
  from public,anon,authenticated,service_role;
grant select on table public.commerce_accounts to authenticated,service_role;
