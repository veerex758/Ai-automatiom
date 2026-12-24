-- Social Commerce integrity and verified WhatsApp Cloud inbox bridge.
-- Provider writes are accepted only by service-role RPCs after the signed webhook
-- has been verified by the Next.js webhook endpoint.

begin;

-- Every relationship that carries tenant-owned data must preserve workspace identity.
alter table public.commerce_social_contacts
  add column if not exists legacy_whatsapp_contact_id uuid;

alter table public.commerce_social_automation_rules
  add constraint commerce_social_automation_rules_id_workspace_unique unique (id,workspace_id);

alter table public.commerce_social_automation_runs
  drop constraint if exists commerce_social_automation_runs_rule_id_fkey;

alter table public.commerce_social_automation_runs
  add constraint commerce_social_automation_runs_rule_workspace_fk
  foreign key (rule_id,workspace_id)
  references public.commerce_social_automation_rules(id,workspace_id)
  on delete cascade;

alter table public.commerce_social_contacts
  add constraint commerce_social_contacts_customer_workspace_fk
  foreign key (customer_id,workspace_id)
  references public.commerce_customers(id,workspace_id)
  on delete set null (customer_id);

alter table public.commerce_social_contacts
  add constraint commerce_social_contacts_legacy_whatsapp_workspace_fk
  foreign key (legacy_whatsapp_contact_id,workspace_id)
  references public.commerce_whatsapp_contacts(id,workspace_id)
  on delete set null (legacy_whatsapp_contact_id);

alter table public.commerce_social_conversations
  add constraint commerce_social_conversations_assignee_workspace_fk
  foreign key (workspace_id,assigned_user_id)
  references public.commerce_workspace_members(workspace_id,user_id)
  on delete set null (assigned_user_id);

alter table public.commerce_social_messages
  add constraint commerce_social_messages_variant_workspace_fk
  foreign key (product_variant_id,workspace_id)
  references public.commerce_product_variants(id,workspace_id)
  on delete set null (product_variant_id);

alter table public.commerce_social_messages
  add constraint commerce_social_messages_sender_workspace_fk
  foreign key (workspace_id,sent_by)
  references public.commerce_workspace_members(workspace_id,user_id)
  on delete set null (sent_by);

alter table public.commerce_social_product_shares
  add constraint commerce_social_product_shares_variant_workspace_fk
  foreign key (variant_id,workspace_id)
  references public.commerce_product_variants(id,workspace_id)
  on delete restrict;

alter table public.commerce_social_product_shares
  add constraint commerce_social_product_shares_creator_workspace_fk
  foreign key (workspace_id,created_by)
  references public.commerce_workspace_members(workspace_id,user_id)
  on delete set null (created_by);

alter table public.commerce_social_order_captures
  add constraint commerce_social_order_captures_order_workspace_fk
  foreign key (order_id,workspace_id)
  references public.commerce_orders(id,workspace_id)
  on delete set null (order_id);

alter table public.commerce_social_order_captures
  add constraint commerce_social_order_captures_creator_workspace_fk
  foreign key (workspace_id,created_by)
  references public.commerce_workspace_members(workspace_id,user_id)
  on delete set null (created_by);

alter table public.commerce_social_automation_rules
  add constraint commerce_social_automation_rules_creator_workspace_fk
  foreign key (workspace_id,created_by)
  references public.commerce_workspace_members(workspace_id,user_id)
  on delete set null (created_by);

create index if not exists commerce_social_contacts_customer_idx
  on public.commerce_social_contacts(workspace_id,customer_id) where customer_id is not null;
create index if not exists commerce_social_contacts_legacy_whatsapp_idx
  on public.commerce_social_contacts(workspace_id,legacy_whatsapp_contact_id) where legacy_whatsapp_contact_id is not null;
create index if not exists commerce_social_messages_provider_id_idx
  on public.commerce_social_messages(workspace_id,provider_message_id) where provider_message_id is not null;
create index if not exists commerce_social_order_captures_order_idx
  on public.commerce_social_order_captures(workspace_id,order_id) where order_id is not null;

-- Inbox readers should see the channel attached to a CRM conversation. No access
-- token is stored on this table; credentials remain in encrypted server storage.
drop policy if exists social_channels_read on public.commerce_social_channels;
create policy social_channels_read on public.commerce_social_channels for select to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'crm.read'));

-- Product-share activity is part of the social customer conversation history.
drop policy if exists social_product_shares_read on public.commerce_social_product_shares;
create policy social_product_shares_read on public.commerce_social_product_shares for select to authenticated
  using (commerce_private.has_workspace_permission(workspace_id,'crm.read'));

-- Lazily synchronize a verified legacy WhatsApp connection into the unified
-- social channel table. The secret reference points to an encrypted server row,
-- never to a token value.
create or replace function public.sync_commerce_social_whatsapp_channel(p_workspace_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_integration public.commerce_whatsapp_integrations%rowtype;
  v_channel_id uuid;
  v_status text;
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_workspace_id is null then
    raise exception 'Workspace is required' using errcode='22023';
  end if;

  select * into v_integration
  from public.commerce_whatsapp_integrations
  where workspace_id=p_workspace_id;

  if not found then
    update public.commerce_social_channels
    set connection_status='disconnected',
        credential_secret_ref=null,
        connected_at=null,
        updated_at=now()
    where workspace_id=p_workspace_id and provider='whatsapp_business';
    return null;
  end if;

  v_status := case v_integration.status
    when 'active' then 'connected'
    when 'needs_reauth' then 'reauthorization_required'
    else 'disconnected'
  end;

  insert into public.commerce_social_channels(
    workspace_id,provider,provider_account_id,display_name,account_handle,
    connection_status,credential_secret_ref,connected_at,last_sync_at,metadata,updated_at
  )
  values(
    p_workspace_id,'whatsapp_business',v_integration.phone_number_id,
    coalesce(nullif(btrim(v_integration.verified_name),''),v_integration.display_phone_number),
    v_integration.display_phone_number,v_status,
    case when v_integration.status='active'
      then 'commerce_whatsapp_integrations:'||p_workspace_id::text else null end,
    case when v_integration.status='active' then v_integration.last_verified_at else null end,
    null,
    jsonb_build_object('waba_id',v_integration.waba_id,'phone_number_id',v_integration.phone_number_id),
    now()
  )
  on conflict (workspace_id,provider,provider_account_id)
  do update set
    display_name=excluded.display_name,
    account_handle=excluded.account_handle,
    connection_status=excluded.connection_status,
    credential_secret_ref=excluded.credential_secret_ref,
    connected_at=excluded.connected_at,
    metadata=public.commerce_social_channels.metadata || excluded.metadata,
    updated_at=now()
  returning id into v_channel_id;

  return v_channel_id;
end;
$function$;

revoke all on function public.sync_commerce_social_whatsapp_channel(uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.sync_commerce_social_whatsapp_channel(uuid) to service_role;

-- Persist provider messages and their CRM/inbox identity atomically. The caller
-- must verify Meta's raw-body signature before invoking this RPC.
create or replace function public.record_commerce_social_whatsapp_message(
  p_workspace_id uuid,
  p_phone_number_id text,
  p_waba_id text,
  p_phone_e164 text,
  p_display_name text,
  p_legacy_whatsapp_contact_id uuid,
  p_provider_message_id text,
  p_direction text,
  p_message_type text,
  p_body text,
  p_delivery_status text,
  p_provider_created_at timestamptz,
  p_sent_by uuid,
  p_failure_code text,
  p_status_only boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_channel_id uuid;
  v_customer_id uuid;
  v_social_contact_id uuid;
  v_conversation_id uuid;
  v_message_id uuid;
  v_inserted boolean := false;
  v_preview text;
begin
  if coalesce(auth.role(),'') <> 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  if p_workspace_id is null
    or p_phone_number_id !~ '^[0-9]{5,40}$'
    or p_waba_id !~ '^[0-9]{5,40}$'
    or p_phone_e164 !~ '^\+[1-9][0-9]{7,14}$'
    or p_provider_message_id is null
    or char_length(p_provider_message_id) not between 14 and 506
    or p_provider_message_id !~ '^wamid\.[A-Za-z0-9_./-]+
    or p_direction not in ('inbound','outbound')
    or p_message_type not in ('text','image','video','audio','document','product','order','system')
    or p_delivery_status not in ('received','queued','sent','delivered','read','failed')
    or (p_body is not null and char_length(p_body)>4096)
    or (p_failure_code is not null and char_length(p_failure_code)>80)
    or p_status_only is null
    or (p_status_only and p_direction<>'outbound') then
    raise exception 'Invalid WhatsApp social message details' using errcode='22023';
  end if;
  if p_direction='inbound' and p_delivery_status<>'received' then
    raise exception 'Inbound messages must use received delivery status' using errcode='22023';
  end if;
  if p_direction='outbound' and p_delivery_status='received' then
    raise exception 'Outbound messages cannot use received delivery status' using errcode='22023';
  end if;

  select c.id into v_channel_id
  from public.commerce_social_channels c
  where c.workspace_id=p_workspace_id
    and c.provider='whatsapp_business'
    and c.provider_account_id=p_phone_number_id
    and c.connection_status='connected'
    and c.metadata->>'waba_id'=p_waba_id;

  if v_channel_id is null then
    v_channel_id:=public.sync_commerce_social_whatsapp_channel(p_workspace_id);
    select c.id into v_channel_id
    from public.commerce_social_channels c
    where c.workspace_id=p_workspace_id
      and c.provider='whatsapp_business'
      and c.provider_account_id=p_phone_number_id
      and c.connection_status='connected'
      and c.metadata->>'waba_id'=p_waba_id;
  end if;
  if v_channel_id is null then
    raise exception 'Verified WhatsApp channel is not connected in this workspace' using errcode='23503';
  end if;

  insert into public.commerce_customers(workspace_id,full_name,phone)
  values(p_workspace_id,nullif(left(btrim(coalesce(p_display_name,'')),120),''),p_phone_e164)
  on conflict (workspace_id,phone) where phone is not null
  do update set
    full_name=coalesce(nullif(left(btrim(coalesce(p_display_name,'')),120),''),public.commerce_customers.full_name),
    updated_at=now()
  returning id into v_customer_id;

  insert into public.commerce_social_contacts(
    workspace_id,provider,provider_contact_id,customer_id,legacy_whatsapp_contact_id,
    display_name,phone_e164,last_interaction_at,metadata,updated_at
  )
  values(
    p_workspace_id,'whatsapp_business',p_phone_e164,v_customer_id,p_legacy_whatsapp_contact_id,
    nullif(left(btrim(coalesce(p_display_name,'')),120),''),p_phone_e164,
    coalesce(p_provider_created_at,now()),
    case when p_legacy_whatsapp_contact_id is null then '{}'::jsonb
      else jsonb_build_object('legacy_whatsapp_contact_id',p_legacy_whatsapp_contact_id) end,
    now()
  )
  on conflict (workspace_id,provider,provider_contact_id)
  do update set
    customer_id=coalesce(excluded.customer_id,public.commerce_social_contacts.customer_id),
    legacy_whatsapp_contact_id=coalesce(excluded.legacy_whatsapp_contact_id,public.commerce_social_contacts.legacy_whatsapp_contact_id),
    display_name=coalesce(excluded.display_name,public.commerce_social_contacts.display_name),
    phone_e164=excluded.phone_e164,
    last_interaction_at=greatest(
      coalesce(public.commerce_social_contacts.last_interaction_at,excluded.last_interaction_at),
      coalesce(excluded.last_interaction_at,now())
    ),
    metadata=public.commerce_social_contacts.metadata || excluded.metadata,
    updated_at=now()
  returning id into v_social_contact_id;

  v_preview := left(coalesce(nullif(btrim(coalesce(p_body,'')),''),case p_message_type
    when 'image' then '[Image]'
    when 'video' then '[Video]'
    when 'audio' then '[Audio]'
    when 'document' then '[Document]'
    when 'product' then '[Product]'
    when 'order' then '[Order]'
    else '[Message]' end),240);

  insert into public.commerce_social_conversations(
    workspace_id,channel_id,contact_id,provider_conversation_id,status,
    unread_count,last_message_at,last_message_preview,last_customer_message_at,updated_at
  )
  values(
    p_workspace_id,v_channel_id,v_social_contact_id,p_phone_e164,'open',0,
    coalesce(p_provider_created_at,now()),v_preview,
    case when p_direction='inbound' then coalesce(p_provider_created_at,now()) else null end,
    now()
  )
  on conflict (workspace_id,channel_id,provider_conversation_id)
  do update set
    contact_id=excluded.contact_id,
    status=case when p_direction='inbound' and public.commerce_social_conversations.status in ('resolved','archived')
      then 'open' else public.commerce_social_conversations.status end,
    last_message_at=case when p_status_only
      then public.commerce_social_conversations.last_message_at
      else greatest(
        coalesce(public.commerce_social_conversations.last_message_at,excluded.last_message_at),
        excluded.last_message_at
      ) end,
    last_message_preview=case when p_status_only
      then public.commerce_social_conversations.last_message_preview else excluded.last_message_preview end,
    last_customer_message_at=case when p_status_only or p_direction<>'inbound'
      then public.commerce_social_conversations.last_customer_message_at
      else greatest(
        coalesce(public.commerce_social_conversations.last_customer_message_at,excluded.last_customer_message_at),
        excluded.last_customer_message_at
      ) end,
    updated_at=now()
  returning id into v_conversation_id;

  insert into public.commerce_social_messages(
    workspace_id,conversation_id,provider_message_id,direction,message_type,body,
    delivery_status,failure_code,sent_by,provider_created_at
  )
  values(
    p_workspace_id,v_conversation_id,p_provider_message_id,p_direction,p_message_type,p_body,
    p_delivery_status,p_failure_code,p_sent_by,coalesce(p_provider_created_at,now())
  )
  on conflict (workspace_id,conversation_id,provider_message_id) do nothing
  returning id into v_message_id;

  if v_message_id is not null then
    v_inserted:=true;
  else
    select id into v_message_id
    from public.commerce_social_messages
    where workspace_id=p_workspace_id
      and conversation_id=v_conversation_id
      and provider_message_id=p_provider_message_id;

    update public.commerce_social_messages
    set body=coalesce(public.commerce_social_messages.body,p_body),
        message_type=case
          when public.commerce_social_messages.message_type='system' and p_message_type<>'system'
            then p_message_type else public.commerce_social_messages.message_type end,
        delivery_status=case
          when public.commerce_social_messages.delivery_status='read' then 'read'
          when public.commerce_social_messages.delivery_status='delivered'
            and p_delivery_status in ('received','queued','sent') then 'delivered'
          when public.commerce_social_messages.delivery_status='failed'
            and p_delivery_status not in ('delivered','read') then 'failed'
          else p_delivery_status end,
        failure_code=coalesce(p_failure_code,public.commerce_social_messages.failure_code),
        sent_by=coalesce(public.commerce_social_messages.sent_by,p_sent_by),
        provider_created_at=least(
          coalesce(public.commerce_social_messages.provider_created_at,p_provider_created_at,now()),
          coalesce(p_provider_created_at,public.commerce_social_messages.provider_created_at,now())
        )
    where workspace_id=p_workspace_id
      and conversation_id=v_conversation_id
      and provider_message_id=p_provider_message_id;
  end if;

  if v_inserted and p_direction='inbound' then
    update public.commerce_social_conversations
    set unread_count=unread_count+1,updated_at=now()
    where id=v_conversation_id and workspace_id=p_workspace_id;
  end if;

  update public.commerce_social_contacts
  set last_interaction_at=greatest(coalesce(last_interaction_at,now()),coalesce(p_provider_created_at,now())),
      updated_at=now()
  where id=v_social_contact_id and workspace_id=p_workspace_id;

  return jsonb_build_object(
    'contact_id',v_social_contact_id,
    'customer_id',v_customer_id,
    'conversation_id',v_conversation_id,
    'message_id',v_message_id,
    'inserted',v_inserted
  );
end;
$function$;

revoke all on function public.record_commerce_social_whatsapp_message(
  uuid,text,text,text,text,uuid,text,text,text,text,text,timestamptz,uuid,text,boolean
) from public,anon,authenticated,service_role;
grant execute on function public.record_commerce_social_whatsapp_message(
  uuid,text,text,text,text,uuid,text,text,text,text,text,timestamptz,uuid,text,boolean
) to service_role;

comment on table public.commerce_social_channels is 'Verified social channels. WhatsApp credential_secret_ref points only to an encrypted server-side integration row.';
comment on function public.record_commerce_social_whatsapp_message(
  uuid,text,text,text,text,uuid,text,text,text,text,text,timestamptz,uuid,text,boolean
) is 'Idempotently synchronizes a verified WhatsApp provider message into CRM and the Social Commerce inbox.';
commit;

    or p_direction not in ('inbound','outbound')
    or p_message_type not in ('text','image','video','audio','document','product','order','system')
    or p_delivery_status not in ('received','queued','sent','delivered','read','failed')
    or (p_body is not null and char_length(p_body)>4096)
    or (p_failure_code is not null and char_length(p_failure_code)>80)
    or p_status_only is null
    or (p_status_only and p_direction<>'outbound') then
    raise exception 'Invalid WhatsApp social message details' using errcode='22023';
  end if;
  if p_direction='inbound' and p_delivery_status<>'received' then
    raise exception 'Inbound messages must use received delivery status' using errcode='22023';
  end if;
  if p_direction='outbound' and p_delivery_status='received' then
    raise exception 'Outbound messages cannot use received delivery status' using errcode='22023';
  end if;

  select c.id into v_channel_id
  from public.commerce_social_channels c
  where c.workspace_id=p_workspace_id
    and c.provider='whatsapp_business'
    and c.provider_account_id=p_phone_number_id
    and c.connection_status='connected'
    and c.metadata->>'waba_id'=p_waba_id;

  if v_channel_id is null then
    v_channel_id:=public.sync_commerce_social_whatsapp_channel(p_workspace_id);
    select c.id into v_channel_id
    from public.commerce_social_channels c
    where c.workspace_id=p_workspace_id
      and c.provider='whatsapp_business'
      and c.provider_account_id=p_phone_number_id
      and c.connection_status='connected'
      and c.metadata->>'waba_id'=p_waba_id;
  end if;
  if v_channel_id is null then
    raise exception 'Verified WhatsApp channel is not connected in this workspace' using errcode='23503';
  end if;

  insert into public.commerce_customers(workspace_id,full_name,phone)
  values(p_workspace_id,nullif(left(btrim(coalesce(p_display_name,'')),120),''),p_phone_e164)
  on conflict (workspace_id,phone) where phone is not null
  do update set
    full_name=coalesce(nullif(left(btrim(coalesce(p_display_name,'')),120),''),public.commerce_customers.full_name),
    updated_at=now()
  returning id into v_customer_id;

  insert into public.commerce_social_contacts(
    workspace_id,provider,provider_contact_id,customer_id,legacy_whatsapp_contact_id,
    display_name,phone_e164,last_interaction_at,metadata,updated_at
  )
  values(
    p_workspace_id,'whatsapp_business',p_phone_e164,v_customer_id,p_legacy_whatsapp_contact_id,
    nullif(left(btrim(coalesce(p_display_name,'')),120),''),p_phone_e164,
    coalesce(p_provider_created_at,now()),
    case when p_legacy_whatsapp_contact_id is null then '{}'::jsonb
      else jsonb_build_object('legacy_whatsapp_contact_id',p_legacy_whatsapp_contact_id) end,
    now()
  )
  on conflict (workspace_id,provider,provider_contact_id)
  do update set
    customer_id=coalesce(excluded.customer_id,public.commerce_social_contacts.customer_id),
    legacy_whatsapp_contact_id=coalesce(excluded.legacy_whatsapp_contact_id,public.commerce_social_contacts.legacy_whatsapp_contact_id),
    display_name=coalesce(excluded.display_name,public.commerce_social_contacts.display_name),
    phone_e164=excluded.phone_e164,
    last_interaction_at=greatest(
      coalesce(public.commerce_social_contacts.last_interaction_at,excluded.last_interaction_at),
      coalesce(excluded.last_interaction_at,now())
    ),
    metadata=public.commerce_social_contacts.metadata || excluded.metadata,
    updated_at=now()
  returning id into v_social_contact_id;

  v_preview := left(coalesce(nullif(btrim(coalesce(p_body,'')),''),case p_message_type
    when 'image' then '[Image]'
    when 'video' then '[Video]'
    when 'audio' then '[Audio]'
    when 'document' then '[Document]'
    when 'product' then '[Product]'
    when 'order' then '[Order]'
    else '[Message]' end),240);

  insert into public.commerce_social_conversations(
    workspace_id,channel_id,contact_id,provider_conversation_id,status,
    unread_count,last_message_at,last_message_preview,last_customer_message_at,updated_at
  )
  values(
    p_workspace_id,v_channel_id,v_social_contact_id,p_phone_e164,'open',0,
    coalesce(p_provider_created_at,now()),v_preview,
    case when p_direction='inbound' then coalesce(p_provider_created_at,now()) else null end,
    now()
  )
  on conflict (workspace_id,channel_id,provider_conversation_id)
  do update set
    contact_id=excluded.contact_id,
    status=case when p_direction='inbound' and public.commerce_social_conversations.status in ('resolved','archived')
      then 'open' else public.commerce_social_conversations.status end,
    last_message_at=case when p_status_only
      then public.commerce_social_conversations.last_message_at
      else greatest(
        coalesce(public.commerce_social_conversations.last_message_at,excluded.last_message_at),
        excluded.last_message_at
      ) end,
    last_message_preview=case when p_status_only
      then public.commerce_social_conversations.last_message_preview else excluded.last_message_preview end,
    last_customer_message_at=case when p_status_only or p_direction<>'inbound'
      then public.commerce_social_conversations.last_customer_message_at
      else greatest(
        coalesce(public.commerce_social_conversations.last_customer_message_at,excluded.last_customer_message_at),
        excluded.last_customer_message_at
      ) end,
    updated_at=now()
  returning id into v_conversation_id;

  insert into public.commerce_social_messages(
    workspace_id,conversation_id,provider_message_id,direction,message_type,body,
    delivery_status,failure_code,sent_by,provider_created_at
  )
  values(
    p_workspace_id,v_conversation_id,p_provider_message_id,p_direction,p_message_type,p_body,
    p_delivery_status,p_failure_code,p_sent_by,coalesce(p_provider_created_at,now())
  )
  on conflict (workspace_id,conversation_id,provider_message_id) do nothing
  returning id into v_message_id;

  if v_message_id is not null then
    v_inserted:=true;
  else
    select id into v_message_id
    from public.commerce_social_messages
    where workspace_id=p_workspace_id
      and conversation_id=v_conversation_id
      and provider_message_id=p_provider_message_id;

    update public.commerce_social_messages
    set body=coalesce(public.commerce_social_messages.body,p_body),
        message_type=case
          when public.commerce_social_messages.message_type='system' and p_message_type<>'system'
            then p_message_type else public.commerce_social_messages.message_type end,
        delivery_status=case
          when public.commerce_social_messages.delivery_status='read' then 'read'
          when public.commerce_social_messages.delivery_status='delivered'
            and p_delivery_status in ('received','queued','sent') then 'delivered'
          when public.commerce_social_messages.delivery_status='failed'
            and p_delivery_status not in ('delivered','read') then 'failed'
          else p_delivery_status end,
        failure_code=coalesce(p_failure_code,public.commerce_social_messages.failure_code),
        sent_by=coalesce(public.commerce_social_messages.sent_by,p_sent_by),
        provider_created_at=least(
          coalesce(public.commerce_social_messages.provider_created_at,p_provider_created_at,now()),
          coalesce(p_provider_created_at,public.commerce_social_messages.provider_created_at,now())
        )
    where workspace_id=p_workspace_id
      and conversation_id=v_conversation_id
      and provider_message_id=p_provider_message_id;
  end if;

  if v_inserted and p_direction='inbound' then
    update public.commerce_social_conversations
    set unread_count=unread_count+1,updated_at=now()
    where id=v_conversation_id and workspace_id=p_workspace_id;
  end if;

  update public.commerce_social_contacts
  set last_interaction_at=greatest(coalesce(last_interaction_at,now()),coalesce(p_provider_created_at,now())),
      updated_at=now()
  where id=v_social_contact_id and workspace_id=p_workspace_id;

  return jsonb_build_object(
    'contact_id',v_social_contact_id,
    'customer_id',v_customer_id,
    'conversation_id',v_conversation_id,
    'message_id',v_message_id,
    'inserted',v_inserted
  );
end;
$function$;

revoke all on function public.record_commerce_social_whatsapp_message(
  uuid,text,text,text,text,uuid,text,text,text,text,text,timestamptz,uuid,text,boolean
) from public,anon,authenticated,service_role;
grant execute on function public.record_commerce_social_whatsapp_message(
  uuid,text,text,text,text,uuid,text,text,text,text,text,timestamptz,uuid,text,boolean
) to service_role;

comment on table public.commerce_social_channels is 'Verified social channels. WhatsApp credential_secret_ref points only to an encrypted server-side integration row.';
comment on function public.record_commerce_social_whatsapp_message(
  uuid,text,text,text,text,uuid,text,text,text,text,text,timestamptz,uuid,text,boolean
) is 'Idempotently synchronizes a verified WhatsApp provider message into CRM and the Social Commerce inbox.';
commit;
