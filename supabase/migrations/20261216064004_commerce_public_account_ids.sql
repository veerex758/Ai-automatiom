-- Human-readable, permanent identifiers for every Commerce account and business workspace.
-- Apply only to the dedicated Victor Commerce Supabase project.

create or replace function commerce_private.generate_public_code(p_prefix text)
returns text
language plpgsql
volatile
set search_path = ''
as $$
begin
  if p_prefix not in ('NGA', 'BIZ') then
    raise exception 'Unsupported Commerce public-code prefix' using errcode = '22023';
  end if;

  -- Use the first 64 random bits of PostgreSQL's cryptographic UUID generator.
  -- The unique constraint is the final collision guard; this is not derived
  -- from email, phone or the user's internal Auth UUID.
  return p_prefix || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 16));
end;
$$;

revoke all on function commerce_private.generate_public_code(text) from public, anon, authenticated;

create table public.commerce_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  account_id text not null unique default commerce_private.generate_public_code('NGA'),
  created_at timestamptz not null default now(),
  constraint commerce_accounts_account_id_format
    check (account_id ~ '^NGA-[A-F0-9]{16}$')
);

alter table public.commerce_accounts enable row level security;

create policy "account owners read their own public account id"
  on public.commerce_accounts
  for select
  to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.commerce_accounts from public, anon, authenticated;
grant select on public.commerce_accounts to authenticated;

create or replace function commerce_private.create_account_id_for_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.commerce_accounts(user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

revoke all on function commerce_private.create_account_id_for_auth_user() from public, anon, authenticated;

drop trigger if exists commerce_create_account_id_after_signup on auth.users;
create trigger commerce_create_account_id_after_signup
  after insert on auth.users
  for each row
  execute function commerce_private.create_account_id_for_auth_user();

-- Backfill accounts created before this migration. Existing account data is not changed.
insert into public.commerce_accounts(user_id)
select u.id
from auth.users u
on conflict (user_id) do nothing;

alter table public.commerce_workspaces
  add column if not exists public_id text
  not null
  default commerce_private.generate_public_code('BIZ');

alter table public.commerce_workspaces
  add constraint commerce_workspaces_public_id_format
  check (public_id ~ '^BIZ-[A-F0-9]{16}$');

create unique index if not exists commerce_workspaces_public_id_uidx
  on public.commerce_workspaces(public_id);

comment on table public.commerce_accounts is
  'One permanent public-facing identifier per authenticated Commerce account. The underlying auth UUID is never exposed.';
comment on column public.commerce_accounts.account_id is
  'Stable human-readable account identifier, for example NGA-0123456789ABCDEF.';
comment on column public.commerce_workspaces.public_id is
  'Stable human-readable business/workspace identifier.';


create or replace function commerce_private.prevent_commerce_public_id_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_table_name = 'commerce_accounts'
    and (to_jsonb(new)->>'account_id') is distinct from (to_jsonb(old)->>'account_id') then
    raise exception 'A Commerce account ID is permanent and cannot be changed'
      using errcode = '55000';
  end if;

  if tg_table_name = 'commerce_workspaces'
    and (to_jsonb(new)->>'public_id') is distinct from (to_jsonb(old)->>'public_id') then
    raise exception 'A Commerce business ID is permanent and cannot be changed'
      using errcode = '55000';
  end if;

  return new;
end;
$$;
revoke all on function commerce_private.prevent_commerce_public_id_change() from public, anon, authenticated;

create trigger commerce_account_id_is_permanent
  before update of account_id on public.commerce_accounts
  for each row execute function commerce_private.prevent_commerce_public_id_change();

create trigger commerce_workspace_public_id_is_permanent
  before update of public_id on public.commerce_workspaces
  for each row execute function commerce_private.prevent_commerce_public_id_change();
