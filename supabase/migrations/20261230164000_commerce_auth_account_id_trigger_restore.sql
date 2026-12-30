-- The original public-account-ID migration's auth.users trigger was absent
-- from the rehearsal database despite its migration-history row. Reinstall it
-- idempotently, and keep the SECURITY DEFINER trigger function non-callable
-- through exposed API roles.
do $restore_account_trigger$
begin
  if not exists (
    select 1
    from pg_trigger t
    where t.tgrelid='auth.users'::regclass
      and t.tgname='commerce_create_account_id_after_signup'
      and not t.tgisinternal
  ) then
    create trigger commerce_create_account_id_after_signup
      after insert on auth.users
      for each row
      execute function commerce_private.create_account_id_for_auth_user();
  end if;
end;
$restore_account_trigger$;

revoke all on function commerce_private.create_account_id_for_auth_user()
  from public,anon,authenticated,service_role;
