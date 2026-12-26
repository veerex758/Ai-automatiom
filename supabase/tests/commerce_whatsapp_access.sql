begin;

insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values
  ('fa210000-0000-4000-8000-000000000001','authenticated','authenticated','commerce-wa-owner@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now()),
  ('fa210000-0000-4000-8000-000000000002','authenticated','authenticated','commerce-wa-outsider@example.invalid','',now(),'{"provider":"email","providers":["email"]}','{}',now(),now())
on conflict (id) do nothing;

insert into public.commerce_workspaces(id,name,slug,created_by,default_currency)
values
  ('fa210000-0000-4000-8000-000000000101','WhatsApp Access Test','whatsapp-access-test','fa210000-0000-4000-8000-000000000001','NGN'),
  ('fa210000-0000-4000-8000-000000000102','Other WhatsApp Test','other-whatsapp-test','fa210000-0000-4000-8000-000000000002','NGN');
insert into public.commerce_workspace_members(workspace_id,user_id,role)
values ('fa210000-0000-4000-8000-000000000101','fa210000-0000-4000-8000-000000000001','owner');

insert into public.commerce_whatsapp_integrations(
  workspace_id,waba_id,phone_number_id,display_phone_number,access_token_ciphertext,access_token_iv,access_token_tag,connected_by
) values (
  'fa210000-0000-4000-8000-000000000101','12345678901','123456789012345','+2348000000000',
  'encrypted-placeholder','AAAAAAAAAAAAAAAA','BBBBBBBBBBBBBBBBBBBBBB==','fa210000-0000-4000-8000-000000000001'
);
insert into public.commerce_whatsapp_contacts(
  id,workspace_id,phone_e164,display_name,order_updates_opted_in,marketing_opted_in,
  order_updates_opted_in_at,marketing_opted_in_at,order_updates_consent_source,marketing_consent_source,consent_evidence
) values (
  'fa210000-0000-4000-8000-000000000201','fa210000-0000-4000-8000-000000000101','+2348012345678','WhatsApp Customer',
  true,true,now(),now(),'written','web_checkout','Explicitly agreed on the checkout consent form.'
);
insert into public.commerce_whatsapp_messages(
  workspace_id,contact_id,provider_message_id,direction,message_type,status,body,occurred_at
) values (
  'fa210000-0000-4000-8000-000000000101','fa210000-0000-4000-8000-000000000201','wamid.test_message_1234567890','inbound','text','received','Hello',now()
);
insert into public.commerce_whatsapp_webhook_events(workspace_id,event_key,event_type,status,processed_at)
values ('fa210000-0000-4000-8000-000000000101',repeat('a',64),'messages','processed',now());

insert into public.commerce_whatsapp_consent_events(
  workspace_id,contact_id,purpose,decision,consent_source,evidence,recorded_by
) values (
  'fa210000-0000-4000-8000-000000000101','fa210000-0000-4000-8000-000000000201',
  'order_updates','opted_in','written','Explicitly agreed to receive order updates.',
  'fa210000-0000-4000-8000-000000000001'
);

do $$
begin
  if has_column_privilege('authenticated','public.commerce_whatsapp_integrations','access_token_ciphertext','SELECT')
    or has_column_privilege('authenticated','public.commerce_whatsapp_integrations','access_token_iv','SELECT')
    or has_table_privilege('authenticated','public.commerce_whatsapp_webhook_events','SELECT')
    or has_table_privilege('authenticated','public.commerce_whatsapp_messages','INSERT')
    or has_table_privilege('authenticated','public.commerce_whatsapp_consent_events','INSERT') then
    raise exception 'Authenticated role has excessive WhatsApp storage privileges';
  end if;
  if not has_column_privilege('authenticated','public.commerce_whatsapp_integrations','display_phone_number','SELECT') then
    raise exception 'Authenticated users should be able to read safe WhatsApp integration metadata';
  end if;
end;
$$;

set local role authenticated;
select set_config('request.jwt.claim.sub','fa210000-0000-4000-8000-000000000001',true);
select set_config('request.jwt.claims','{"sub":"fa210000-0000-4000-8000-000000000001","role":"authenticated","aud":"authenticated"}',true);

do $$
begin
  if (select count(*) from public.commerce_whatsapp_contacts where workspace_id='fa210000-0000-4000-8000-000000000101') <> 1 then
    raise exception 'Workspace owner cannot read its WhatsApp contact';
  end if;
  if (select count(*) from public.commerce_whatsapp_consent_events where workspace_id='fa210000-0000-4000-8000-000000000101') <> 1 then
    raise exception 'Workspace owner cannot read the consent audit history';
  end if;
  if (select count(*) from public.commerce_whatsapp_messages where workspace_id='fa210000-0000-4000-8000-000000000101') <> 1 then
    raise exception 'Workspace owner cannot read its WhatsApp message';
  end if;
  if (select count(*) from public.commerce_whatsapp_integrations where workspace_id='fa210000-0000-4000-8000-000000000101') <> 1 then
    raise exception 'Workspace owner cannot read safe WhatsApp connection metadata';
  end if;
  if (select count(*) from public.commerce_whatsapp_contacts where workspace_id='fa210000-0000-4000-8000-000000000102') <> 0 then
    raise exception 'Workspace owner can read another tenant WhatsApp contacts';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub','fa210000-0000-4000-8000-000000000002',true);
select set_config('request.jwt.claims','{"sub":"fa210000-0000-4000-8000-000000000002","role":"authenticated","aud":"authenticated"}',true);
do $$
begin
  if (select count(*) from public.commerce_whatsapp_contacts where workspace_id='fa210000-0000-4000-8000-000000000101') <> 0
    or (select count(*) from public.commerce_whatsapp_messages where workspace_id='fa210000-0000-4000-8000-000000000101') <> 0
    or (select count(*) from public.commerce_whatsapp_integrations where workspace_id='fa210000-0000-4000-8000-000000000101') <> 0
    or (select count(*) from public.commerce_whatsapp_consent_events where workspace_id='fa210000-0000-4000-8000-000000000101') <> 0 then
    raise exception 'Non-member can read another workspace WhatsApp records';
  end if;
end;
$$;

rollback;
