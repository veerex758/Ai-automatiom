begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
 ('eb110000-0000-4000-8000-000000000001','authenticated','authenticated','social-bridge-owner-a@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
 ('eb110000-0000-4000-8000-000000000002','authenticated','authenticated','social-bridge-owner-b@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values
 ('eb100000-0000-4000-8000-000000000001','Social Bridge A','social-bridge-a','eb110000-0000-4000-8000-000000000001','NGN'),
 ('eb100000-0000-4000-8000-000000000002','Social Bridge B','social-bridge-b','eb110000-0000-4000-8000-000000000002','NGN');

insert into public.commerce_workspace_members(workspace_id,user_id,role)
values
 ('eb100000-0000-4000-8000-000000000001','eb110000-0000-4000-8000-000000000001','owner'),
 ('eb100000-0000-4000-8000-000000000002','eb110000-0000-4000-8000-000000000002','owner');

insert into public.commerce_whatsapp_integrations(
  workspace_id,waba_id,phone_number_id,display_phone_number,verified_name,
  access_token_ciphertext,access_token_iv,access_token_tag,status,connected_by,last_verified_at
)
values(
  'eb100000-0000-4000-8000-000000000001','123456789012345','123456789012346',
  '+1 555 0100','Social Bridge Test','e2e-ciphertext','e2e-iv','e2e-tag',
  'active','eb110000-0000-4000-8000-000000000001',now()
);

insert into public.commerce_whatsapp_contacts(workspace_id,phone_e164,display_name)
values
 ('eb100000-0000-4000-8000-000000000001','+2348012345678','Social Buyer'),
 ('eb100000-0000-4000-8000-000000000002','+2348098765432','Other Workspace Buyer');

insert into public.commerce_customers(workspace_id,full_name,phone)
values ('eb100000-0000-4000-8000-000000000002','Other Workspace Customer','+2348098765433');

insert into public.commerce_products(id,workspace_id,title,status)
values ('eb120000-0000-4000-8000-000000000001','eb100000-0000-4000-8000-000000000002','Other Workspace Product','active');
insert into public.commerce_product_variants(id,workspace_id,product_id,sku,title,price_minor,cost_minor,currency)
values ('eb130000-0000-4000-8000-000000000001','eb100000-0000-4000-8000-000000000002',
        'eb120000-0000-4000-8000-000000000001','OTHER-001','Default',1000,500,'NGN');

insert into public.commerce_orders(
  workspace_id,customer_id,order_number,idempotency_key,status,payment_status,currency,subtotal_minor,total_minor
)
select 'eb100000-0000-4000-8000-000000000002',id,'SOCIAL-OTHER-001','social-other-order-001',
  'pending','pending','NGN',1000,1000
from public.commerce_customers
where workspace_id='eb100000-0000-4000-8000-000000000002'
  and phone='+2348098765433';

insert into public.commerce_social_automation_rules(
  id,workspace_id,name,trigger_type,action_type,created_by
)
values (
  'eb140000-0000-4000-8000-000000000001','eb100000-0000-4000-8000-000000000002',
  'Other workspace rule','new_message','notify_staff','eb110000-0000-4000-8000-000000000002'
);

set local role service_role;
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role","aud":"authenticated"}',true);

do $$
declare
  v_channel uuid;
  v_legacy_contact uuid;
  v_contact uuid;
  v_customer uuid;
  v_conversation uuid;
  v_message uuid;
  v_result jsonb;
  v_duplicate jsonb;
  v_unread integer;
  v_preview text;
  v_last_message timestamptz;
  v_delivery text;
begin
  select id into v_legacy_contact
  from public.commerce_whatsapp_contacts
  where workspace_id='eb100000-0000-4000-8000-000000000001'
    and phone_e164='+2348012345678';

  v_channel:=public.sync_commerce_social_whatsapp_channel('eb100000-0000-4000-8000-000000000001');
  if v_channel is null then raise exception 'Verified WhatsApp channel did not synchronize'; end if;

  v_result:=public.record_commerce_social_whatsapp_message(
    'eb100000-0000-4000-8000-000000000001','123456789012346','123456789012345',
    '+2348012345678','Social Buyer',v_legacy_contact,'wamid.E2EINBOUND000000001',
    'inbound','text','I would like to place an order','received',
    '2026-12-24 12:00:00+00',null,null,false
  );
  if coalesce((v_result->>'inserted')::boolean,false) is not true then
    raise exception 'First inbound message was not inserted';
  end if;

  v_contact:=(v_result->>'contact_id')::uuid;
  v_customer:=(v_result->>'customer_id')::uuid;
  v_conversation:=(v_result->>'conversation_id')::uuid;
  v_message:=(v_result->>'message_id')::uuid;
  if v_contact is null or v_customer is null or v_conversation is null or v_message is null then
    raise exception 'WhatsApp bridge did not return CRM and inbox identifiers';
  end if;

  if not exists (
    select 1 from public.commerce_social_contacts c
    where c.id=v_contact and c.customer_id=v_customer
      and c.legacy_whatsapp_contact_id=v_legacy_contact
      and c.workspace_id='eb100000-0000-4000-8000-000000000001'
  ) then raise exception 'WhatsApp contact did not synchronize to the same-workspace CRM customer'; end if;

  v_duplicate:=public.record_commerce_social_whatsapp_message(
    'eb100000-0000-4000-8000-000000000001','123456789012346','123456789012345',
    '+2348012345678','Social Buyer',v_legacy_contact,'wamid.E2EINBOUND000000001',
    'inbound','text','I would like to place an order','received',
    '2026-12-24 12:00:00+00',null,null,false
  );
  if coalesce((v_duplicate->>'inserted')::boolean,true) then
    raise exception 'Duplicate provider message was inserted twice';
  end if;

  select unread_count into v_unread
  from public.commerce_social_conversations where id=v_conversation;
  if v_unread<>1 then raise exception 'Duplicate inbound webhook incremented unread count more than once'; end if;

  perform public.record_commerce_social_whatsapp_message(
    'eb100000-0000-4000-8000-000000000001','123456789012346','123456789012345',
    '+2348012345678','Social Buyer',v_legacy_contact,'wamid.E2EOUTBOUND000000001',
    'outbound','text','We can help you with that','sent',
    '2026-12-24 12:01:00+00','eb110000-0000-4000-8000-000000000001',null,false
  );

  perform public.record_commerce_social_whatsapp_message(
    'eb100000-0000-4000-8000-000000000001','123456789012346','123456789012345',
    '+2348012345678','Social Buyer',v_legacy_contact,'wamid.E2EOUTBOUND000000001',
    'outbound','system',null,'delivered',
    '2026-12-24 12:05:00+00',null,null,true
  );

  select delivery_status,body into v_delivery,v_preview
  from public.commerce_social_messages
  where workspace_id='eb100000-0000-4000-8000-000000000001'
    and provider_message_id='wamid.E2EOUTBOUND000000001';
  if v_delivery<>'delivered' or v_preview<>'We can help you with that' then
    raise exception 'Delivery receipt did not update status while preserving outbound message body';
  end if;

  select unread_count,last_message_at,last_message_preview
  into v_unread,v_last_message,v_preview
  from public.commerce_social_conversations where id=v_conversation;
  if v_unread<>1 then raise exception 'Outbound message or delivery receipt changed inbound unread count'; end if;
  if v_last_message<>'2026-12-24 12:01:00+00'::timestamptz
     or v_preview<>'We can help you with that' then
    raise exception 'Delivery receipt changed the last-message time or preview';
  end if;
end;
$$;

reset role;

do $$
declare v_denied boolean;
begin
  v_denied:=false;
  begin
    insert into public.commerce_social_contacts(workspace_id,provider,provider_contact_id,customer_id)
    select 'eb100000-0000-4000-8000-000000000001','whatsapp_business','+2348098765433',id
    from public.commerce_customers
    where workspace_id='eb100000-0000-4000-8000-000000000002'
      and phone='+2348098765433';
  exception when foreign_key_violation then v_denied:=true;
  end;
  if not v_denied then raise exception 'Social contact accepted a CRM customer from another workspace'; end if;

  v_denied:=false;
  begin
    insert into public.commerce_social_contacts(workspace_id,provider,provider_contact_id,legacy_whatsapp_contact_id)
    select 'eb100000-0000-4000-8000-000000000001','whatsapp_business','+2348098765434',id
    from public.commerce_whatsapp_contacts
    where workspace_id='eb100000-0000-4000-8000-000000000002';
  exception when foreign_key_violation then v_denied:=true;
  end;
  if not v_denied then raise exception 'Social contact accepted a legacy WhatsApp contact from another workspace'; end if;

  v_denied:=false;
  begin
    update public.commerce_social_conversations
    set assigned_user_id='eb110000-0000-4000-8000-000000000002'
    where workspace_id='eb100000-0000-4000-8000-000000000001'
      and provider_conversation_id='+2348012345678';
  exception when foreign_key_violation then v_denied:=true;
  end;
  if not v_denied then raise exception 'Social conversation accepted an assignee from another workspace'; end if;

  v_denied:=false;
  begin
    insert into public.commerce_social_messages(workspace_id,conversation_id,provider_message_id,direction,message_type,body,delivery_status,sent_by)
    select c.workspace_id,c.id,'wamid.E2ECROSSSENDER000001','outbound','text','Cross tenant send','sent',
      'eb110000-0000-4000-8000-000000000002'
    from public.commerce_social_conversations c
    where c.workspace_id='eb100000-0000-4000-8000-000000000001'
      and c.provider_conversation_id='+2348012345678';
  exception when foreign_key_violation then v_denied:=true;
  end;
  if not v_denied then raise exception 'Social message accepted a sender from another workspace'; end if;

  v_denied:=false;
  begin
    insert into public.commerce_social_product_shares(workspace_id,channel_id,variant_id,share_url,created_by)
    select 'eb100000-0000-4000-8000-000000000001',c.id,
      'eb130000-0000-4000-8000-000000000001','https://example.invalid/product',
      'eb110000-0000-4000-8000-000000000001'
    from public.commerce_social_channels c
    where c.workspace_id='eb100000-0000-4000-8000-000000000001'
      and c.provider='whatsapp_business';
  exception when foreign_key_violation then v_denied:=true;
  end;
  if not v_denied then raise exception 'Social product share accepted a variant from another workspace'; end if;

  v_denied:=false;
  begin
    insert into public.commerce_social_order_captures(workspace_id,channel_id,contact_id,order_id,created_by)
    select 'eb100000-0000-4000-8000-000000000001',ch.id,ct.id,
      o.id,'eb110000-0000-4000-8000-000000000001'
    from public.commerce_social_channels ch
    join public.commerce_social_contacts ct on ct.workspace_id=ch.workspace_id
    cross join public.commerce_orders o
    where ch.workspace_id='eb100000-0000-4000-8000-000000000001'
      and ct.provider_contact_id='+2348012345678'
      and o.workspace_id='eb100000-0000-4000-8000-000000000002'
      and ch.provider='whatsapp_business';
  exception when foreign_key_violation then v_denied:=true;
  end;
  if not v_denied then raise exception 'Social order capture accepted an order from another workspace'; end if;

  v_denied:=false;
  begin
    insert into public.commerce_social_automation_runs(workspace_id,rule_id,event_key)
    values ('eb100000-0000-4000-8000-000000000001',
      'eb140000-0000-4000-8000-000000000001','cross-workspace-rule-event');
  exception when foreign_key_violation then v_denied:=true;
  end;
  if not v_denied then raise exception 'Social automation run accepted a rule from another workspace'; end if;
end;
$$;

rollback;
