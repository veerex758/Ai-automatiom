'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { createCommerceAdminClient } from '@/lib/supabase/admin';

const ALLOWED_CHANNELS=new Set(['whatsapp','instagram','facebook','tiktok','creator','email','sms','offline','other']);
function validUuid(value:string){return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);}
function canManage(role:string){return ['owner','admin','manager'].includes(role);}

export async function createMarketingCampaignDraftAction(formData:FormData){
  const {workspace,user,role}=await getMerchantContext();
  if(!canManage(role))redirect('/marketing?error=permission');
  const storeId=String(formData.get('store_id')??'');
  const shareLinkId=String(formData.get('share_link_id')??'');
  const campaignName=String(formData.get('campaign_name')??'').trim();
  const channel=String(formData.get('channel')??'');
  const messageCopy=String(formData.get('message_copy')??'').trim();
  const audienceNotes=String(formData.get('audience_notes')??'').trim();
  const scheduledAtRaw=String(formData.get('scheduled_at_utc')??'').trim();
  const scheduledAt=scheduledAtRaw?new Date(scheduledAtRaw):null;
  if(!validUuid(storeId)||campaignName.length<2||campaignName.length>100
    ||!ALLOWED_CHANNELS.has(channel)||messageCopy.length<1||messageCopy.length>5000
    ||audienceNotes.length>1000||(shareLinkId&&!validUuid(shareLinkId))
    ||(scheduledAtRaw&&(!scheduledAt||Number.isNaN(scheduledAt.getTime())||scheduledAt.getTime()<=Date.now()))){
    redirect('/marketing?error=campaign_invalid');
  }
  const admin=createCommerceAdminClient();
  const {data:store}=await admin.from('commerce_stores').select('id')
    .eq('id',storeId).eq('workspace_id',workspace.id).eq('status','active').maybeSingle();
  if(!store)redirect('/marketing?error=store_unavailable');
  if(shareLinkId){
    const {data:link}=await admin.from('commerce_store_share_links').select('id')
      .eq('id',shareLinkId).eq('workspace_id',workspace.id).eq('store_id',storeId).eq('is_active',true).maybeSingle();
    if(!link)redirect('/marketing?error=campaign_link_invalid');
  }
  const {data,error}=await admin.from('commerce_marketing_campaigns').insert({
    workspace_id:workspace.id,store_id:storeId,share_link_id:shareLinkId||null,
    campaign_name:campaignName,channel,message_copy:messageCopy,
    audience_notes:audienceNotes||null,scheduled_at:scheduledAt?.toISOString()??null,status:'draft',created_by:user.id
  }).select('id').single();
  if(error||!data)redirect('/marketing?error=campaign_save');
  await admin.from('commerce_audit_logs').insert({
    workspace_id:workspace.id,actor_user_id:user.id,action:'marketing.campaign_draft_created',
    entity_type:'marketing_campaign',entity_id:data.id,metadata:{channel,store_id:storeId,has_share_link:Boolean(shareLinkId)}
  });
  revalidatePath('/marketing');
  redirect('/marketing?campaign=draft_saved');
}

export async function approveMarketingCampaignAction(formData:FormData){
  const {workspace,user,role}=await getMerchantContext();
  if(!canManage(role))redirect('/marketing?error=permission');
  const campaignId=String(formData.get('campaign_id')??'');
  if(!validUuid(campaignId))redirect('/marketing?error=campaign_invalid');
  const admin=createCommerceAdminClient();
  const {data,error}=await admin.from('commerce_marketing_campaigns').update({
    status:'approved',approved_by:user.id,approved_at:new Date().toISOString(),updated_at:new Date().toISOString()
  }).eq('id',campaignId).eq('workspace_id',workspace.id).eq('status','draft')
    .select('id').maybeSingle();
  if(error||!data)redirect('/marketing?error=campaign_approval');
  await admin.from('commerce_audit_logs').insert({
    workspace_id:workspace.id,actor_user_id:user.id,action:'marketing.campaign_approved',
    entity_type:'marketing_campaign',entity_id:campaignId,metadata:{approval:'merchant_confirmed'}
  });
  revalidatePath('/marketing');
  redirect('/marketing?campaign=approved');
}

export async function archiveMarketingCampaignAction(formData:FormData){
  const {workspace,user,role}=await getMerchantContext();
  if(!canManage(role))redirect('/marketing?error=permission');
  const campaignId=String(formData.get('campaign_id')??'');
  if(!validUuid(campaignId))redirect('/marketing?error=campaign_invalid');
  const admin=createCommerceAdminClient();
  const {data,error}=await admin.from('commerce_marketing_campaigns').update({
    status:'archived',updated_at:new Date().toISOString()
  }).eq('id',campaignId).eq('workspace_id',workspace.id)
    .in('status',['draft','approved']).select('id').maybeSingle();
  if(error||!data)redirect('/marketing?error=campaign_archive');
  await admin.from('commerce_audit_logs').insert({
    workspace_id:workspace.id,actor_user_id:user.id,action:'marketing.campaign_archived',
    entity_type:'marketing_campaign',entity_id:campaignId,metadata:{}
  });
  revalidatePath('/marketing');
  redirect('/marketing?campaign=archived');
}
