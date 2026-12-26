-- Persist merchant/assistant conversations for continuity across sessions.
-- Conversation rows are private to the user who created them, within their workspace.

create table public.commerce_ai_conversations (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.commerce_workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  assistant_type text not null default 'operations' check (assistant_type in ('operations','store_builder')),
  store_id uuid,
  title text not null default 'New conversation'
    check (char_length(btrim(title)) between 1 and 120),
  last_message_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, workspace_id, user_id),
  foreign key (store_id, workspace_id)
    references public.commerce_stores(id, workspace_id) on delete cascade,
  check ((assistant_type = 'operations' and store_id is null)
    or (assistant_type = 'store_builder' and store_id is not null))
);

create index commerce_ai_conversations_user_recent_idx
  on public.commerce_ai_conversations(workspace_id, user_id, assistant_type, store_id, last_message_at desc);

create table public.commerce_ai_conversation_messages (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null,
  conversation_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null check (char_length(content) between 1 and 6000),
  request_id uuid,
  created_at timestamptz not null default now(),
  foreign key (conversation_id, workspace_id, user_id)
    references public.commerce_ai_conversations(id, workspace_id, user_id) on delete cascade
);

create index commerce_ai_conversation_messages_recent_idx
  on public.commerce_ai_conversation_messages(conversation_id, created_at desc);

create unique index commerce_ai_conversation_messages_request_unique
  on public.commerce_ai_conversation_messages(conversation_id, role, request_id)
  where request_id is not null;

alter table public.commerce_ai_conversations enable row level security;
alter table public.commerce_ai_conversation_messages enable row level security;

revoke all on public.commerce_ai_conversations, public.commerce_ai_conversation_messages
  from public, anon, authenticated, service_role;
grant select, insert on public.commerce_ai_conversations to authenticated;
grant select, insert on public.commerce_ai_conversation_messages to authenticated;
grant insert on public.commerce_ai_conversation_messages to service_role;

create policy "users read their own commerce ai conversations"
  on public.commerce_ai_conversations for select to authenticated
  using (user_id = (select auth.uid()) and (select commerce_private.is_workspace_member(workspace_id)));

create policy "users create their own commerce ai conversations"
  on public.commerce_ai_conversations for insert to authenticated
  with check (user_id = (select auth.uid()) and (select commerce_private.is_workspace_member(workspace_id)));

create policy "users read their own commerce ai messages"
  on public.commerce_ai_conversation_messages for select to authenticated
  using (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.commerce_ai_conversations c
      where c.id = public.commerce_ai_conversation_messages.conversation_id
        and c.workspace_id = public.commerce_ai_conversation_messages.workspace_id
        and c.user_id = (select auth.uid())
    )
  );

create policy "users add messages to their own commerce ai conversations"
  on public.commerce_ai_conversation_messages for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and role = 'user'
    and exists (
      select 1 from public.commerce_ai_conversations c
      where c.id = public.commerce_ai_conversation_messages.conversation_id
        and c.workspace_id = public.commerce_ai_conversation_messages.workspace_id
        and c.user_id = (select auth.uid())
    )
  );

create or replace function commerce_private.touch_commerce_ai_conversation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.commerce_ai_conversations
  set last_message_at = new.created_at, updated_at = now()
  where id = new.conversation_id
    and workspace_id = new.workspace_id
    and user_id = new.user_id;
  return new;
end;
$$;
revoke all on function commerce_private.touch_commerce_ai_conversation()
  from public, anon, authenticated, service_role;

create trigger commerce_ai_conversation_message_touch
after insert on public.commerce_ai_conversation_messages
for each row execute function commerce_private.touch_commerce_ai_conversation();
