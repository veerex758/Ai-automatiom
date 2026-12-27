begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
  ('fa280000-0000-4000-8000-000000000001','authenticated','authenticated','conversation-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('fa280000-0000-4000-8000-000000000002','authenticated','authenticated','conversation-manager@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('fa280000-0000-4000-8000-000000000003','authenticated','authenticated','conversation-outsider@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values ('fa280000-0000-4000-8000-000000000101','Conversation Test','conversation-test','fa280000-0000-4000-8000-000000000001','NGN');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
  ('fa280000-0000-4000-8000-000000000101','fa280000-0000-4000-8000-000000000001','owner'),
  ('fa280000-0000-4000-8000-000000000101','fa280000-0000-4000-8000-000000000002','manager');

-- This fixture intentionally exercises two stores, so start an authorized Growth trial.
set local role authenticated;
select set_config('request.jwt.claim.sub','fa280000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"fa280000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);
select public.start_commerce_subscription_trial(
  'fa280000-0000-4000-8000-000000000101','growth'
);
reset role;

insert into public.commerce_stores(id,workspace_id,name,slug,status)
values
  ('fa280000-0000-4000-8000-000000000501','fa280000-0000-4000-8000-000000000101','Main store','main-store','active'),
  ('fa280000-0000-4000-8000-000000000502','fa280000-0000-4000-8000-000000000101','Outlet store','outlet-store','active');

set local role authenticated;
select set_config('request.jwt.claim.sub','fa280000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"fa280000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);

insert into public.commerce_ai_conversations(id,workspace_id,user_id,title,assistant_type,store_id)
values
  ('fa280000-0000-4000-8000-000000000201','fa280000-0000-4000-8000-000000000101','fa280000-0000-4000-8000-000000000002','Inventory planning','operations',null),
  ('fa280000-0000-4000-8000-000000000202','fa280000-0000-4000-8000-000000000101','fa280000-0000-4000-8000-000000000002','Main store design','store_builder','fa280000-0000-4000-8000-000000000501'),
  ('fa280000-0000-4000-8000-000000000203','fa280000-0000-4000-8000-000000000101','fa280000-0000-4000-8000-000000000002','Outlet store design','store_builder','fa280000-0000-4000-8000-000000000502');

insert into public.commerce_ai_conversation_messages(id,workspace_id,conversation_id,user_id,role,content,request_id)
values ('fa280000-0000-4000-8000-000000000301','fa280000-0000-4000-8000-000000000101',
  'fa280000-0000-4000-8000-000000000201','fa280000-0000-4000-8000-000000000002',
  'user','Review stock levels for the main warehouse.','fa280000-0000-4000-8000-000000000401');

do $$
declare
  v_count integer;
  v_denied boolean := false;
begin
  select count(*) into v_count from public.commerce_ai_conversations
  where id='fa280000-0000-4000-8000-000000000201';
  if v_count <> 1 then raise exception 'A user cannot read their own Commerce AI conversation'; end if;

  if (select count(*) from public.commerce_ai_conversations where workspace_id='fa280000-0000-4000-8000-000000000101' and assistant_type='operations') <> 1
    or (select count(*) from public.commerce_ai_conversations where workspace_id='fa280000-0000-4000-8000-000000000101' and assistant_type='store_builder') <> 2 then
    raise exception 'Operational and Store Builder conversations must have separate assistant scopes';
  end if;

  if (select count(*) from public.commerce_ai_conversations where assistant_type='store_builder' and store_id='fa280000-0000-4000-8000-000000000501') <> 1
    or (select count(*) from public.commerce_ai_conversations where assistant_type='store_builder' and store_id='fa280000-0000-4000-8000-000000000502') <> 1 then
    raise exception 'Store Builder conversations must remain isolated to the selected store';
  end if;

  select count(*) into v_count from public.commerce_ai_conversation_messages
  where conversation_id='fa280000-0000-4000-8000-000000000201' and role='user';
  if v_count <> 1 then raise exception 'A user cannot read their own Commerce AI messages'; end if;

  begin
    insert into public.commerce_ai_conversation_messages(
      workspace_id,conversation_id,user_id,role,content,request_id
    ) values (
      'fa280000-0000-4000-8000-000000000101','fa280000-0000-4000-8000-000000000201',
      'fa280000-0000-4000-8000-000000000002','assistant','Forged assistant response.',
      'fa280000-0000-4000-8000-000000000402'
    );
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'Authenticated merchants must not forge assistant messages'; end if;

  select count(*) into v_count from public.commerce_ai_conversations
  where id='fa280000-0000-4000-8000-000000000201' and user_id='fa280000-0000-4000-8000-000000000001';
  if v_count <> 0 then raise exception 'A workspace owner read another user private conversation'; end if;
end;
$$;

select set_config('request.jwt.claim.sub','fa280000-0000-4000-8000-000000000003',true);
select set_config('request.jwt.claims','{"sub":"fa280000-0000-4000-8000-000000000003","role":"authenticated","aud":"authenticated"}',true);

do $$
declare
  v_count integer;
  v_denied boolean := false;
begin
  select count(*) into v_count from public.commerce_ai_conversations;
  if v_count <> 0 then raise exception 'A non-member can read Commerce AI conversation history'; end if;

  begin
    insert into public.commerce_ai_conversations(workspace_id,user_id,title)
    values ('fa280000-0000-4000-8000-000000000101','fa280000-0000-4000-8000-000000000003','Unauthorized thread');
  exception when insufficient_privilege then
    v_denied := true;
  end;
  if not v_denied then raise exception 'A non-member created a Commerce AI conversation'; end if;
end;
$$;

reset role;

-- Only the trusted server writes assistant messages. The trigger updates the
-- conversation's last-message timestamp and preserves the session ordering.
insert into public.commerce_ai_conversation_messages(
  workspace_id,conversation_id,user_id,role,content,request_id
) values (
  'fa280000-0000-4000-8000-000000000101','fa280000-0000-4000-8000-000000000201',
  'fa280000-0000-4000-8000-000000000002','assistant',
  'I found the current stock snapshot and prepared a review.',
  'fa280000-0000-4000-8000-000000000401'
);

do $$
begin
  if (select count(*) from public.commerce_ai_conversation_messages
      where conversation_id='fa280000-0000-4000-8000-000000000201') <> 2 then
    raise exception 'Conversation message persistence did not retain both sides of the exchange';
  end if;
  if not exists (
    select 1 from public.commerce_ai_conversations
    where id='fa280000-0000-4000-8000-000000000201'
      and last_message_at >= (
        select max(created_at) from public.commerce_ai_conversation_messages
        where conversation_id='fa280000-0000-4000-8000-000000000201'
      )
  ) then
    raise exception 'Conversation recency trigger did not update the thread';
  end if;
end;
$$;

rollback;
