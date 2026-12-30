-- Account IDs are readable only by their authenticated owner via RLS.
-- Public-schema default ACLs are broad in this project, so assert the table ACL
-- explicitly rather than relying on the migration that originally created it.
revoke all on table public.commerce_accounts
  from public,anon,authenticated,service_role;
grant select on table public.commerce_accounts to authenticated;
