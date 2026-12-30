-- Preserve the existing trusted backend read path after reducing the
-- commerce_accounts table ACL to least privilege.
grant select on table public.commerce_accounts to service_role;
revoke insert,update,delete,truncate,references,trigger on table public.commerce_accounts
  from service_role;
