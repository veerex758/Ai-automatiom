'use server';

import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { parseMajorAmount } from '@/lib/money';

function ownerOrAdmin(role:string){return role==='owner'||role==='admin';}
function uuid(value:string){return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);}
function checked(formData:FormData,name:string){return String(formData.get(name)??'')==='true';}
function intValue(formData:FormData,name:string,min:number,max:number,fallback:number){
  const raw=String(formData.get(name)??'');
  const parsed=raw===''?fallback:Number(raw);
  return Number.isInteger(parsed)&&parsed>=min&&parsed<=max?parsed:null;
}
async function audit(admin:ReturnType<typeof createCommerceAdminClient>,workspaceId:string,userId:string,action:string,entityType:string,entityId:string,metadata:Record<string,unknown>){
  await admin.from('commerce_audit_logs').insert({
    workspace_id:workspaceId,actor_user_id:userId,action,entity_type:entityType,entity_id:entityId,metadata
  });
}

export async function updateCommerceGrowthProgramSettingsAction(formData:FormData){
  const {workspace,user,role}=await getMerchantContext();
  if(!ownerOrAdmin(role))redirect('/marketing?error=permission');
  const delay=intValue(formData,'abandoned_cart_delay_minutes',15,1440,60);
  const expiry=intValue(formData,'abandoned_cart_expiry_hours',24,720,72);
  const referralWindow=intValue(formData,'referral_return_window_days',1,90,14);
  const affiliateWindow=intValue(formData,'affiliate_attribution_window_days',1,90,30);
  const affiliateReturn=intValue(formData,'affiliate_return_window_days',1,90,14);
  const commissionPercent=String(formData.get('affiliate_default_commission_percent')??'5');
  const commissionBps=/^\d{1,2}(\.\d{1,2})?$/.test(commissionPercent)
    ?Math.round(Number(commissionPercent)*100):null;
  const inviter=parseMajorAmount(String(formData.get('referral_inviter_reward')??'0'));
  const referred=parseMajorAmount(String(formData.get('referral_referred_reward')??'0'));
  const feedCountry=String(formData.get('google_feed_country')??'NG').trim().toUpperCase();
  const feedCurrency=String(formData.get('google_feed_currency')??'NGN').trim().toUpperCase();
  if(delay===null||expiry===null||referralWindow===null||affiliateWindow===null||affiliateReturn===null
    ||commissionBps===null||commissionBps<1||commissionBps>5000
    ||inviter===null||inviter<0||referred===null||referred<0
    ||feedCountry!=='NG'||feedCurrency!=='NGN'){
    redirect('/marketing?error=growth_settings_invalid');
  }
  const admin=createCommerceAdminClient();
  const values={
    workspace_id:workspace.id,
    abandoned_cart_recovery_enabled:checked(formData,'abandoned_cart_recovery_enabled'),
    abandoned_cart_delay_minutes:delay,
    abandoned_cart_expiry_hours:expiry,
    referral_program_enabled:checked(formData,'referral_program_enabled'),
    referral_inviter_reward_minor:inviter,
    referral_referred_reward_minor:referred,
    referral_return_window_days:referralWindow,
    affiliate_program_enabled:checked(formData,'affiliate_program_enabled'),
    affiliate_default_commission_bps:commissionBps,
    affiliate_attribution_window_days:affiliateWindow,
    affiliate_return_window_days:affiliateReturn,
    google_feed_enabled:checked(formData,'google_feed_enabled'),
    google_feed_country:feedCountry,
    google_feed_currency:feedCurrency,
    updated_at:new Date().toISOString()
  };
  const {error}=await admin.from('commerce_growth_program_settings').upsert(values,{onConflict:'workspace_id'});
  if(error)redirect('/marketing?error=growth_settings_save');
  await audit(admin,workspace.id,user.id,'growth.program_settings_updated','growth_program_settings',workspace.id,{
    abandoned_cart_recovery_enabled:values.abandoned_cart_recovery_enabled,
    referral_program_enabled:values.referral_program_enabled,
    affiliate_program_enabled:values.affiliate_program_enabled,
    google_feed_enabled:values.google_feed_enabled
  });
  revalidatePath('/marketing');
  redirect('/marketing?growth_settings=saved');
}

export async function createCommerceAffiliateAction(formData:FormData){
  const {workspace,user,role}=await getMerchantContext();
  if(!ownerOrAdmin(role))redirect('/marketing?error=permission');
  const name=String(formData.get('display_name')??'').trim();
  const handleRaw=String(formData.get('handle')??'').trim();
  const channel=String(formData.get('channel')??'creator');
  const percent=String(formData.get('commission_percent')??'5').trim();
  const attribution=intValue(formData,'attribution_window_days',1,90,30);
  const returns=intValue(formData,'return_window_days',1,90,14);
  const bps=/^\d{1,2}(\.\d{1,2})?$/.test(percent)?Math.round(Number(percent)*100):null;
  const handle=handleRaw?handleRaw.toLowerCase():null;
  if(name.length<2||name.length>120
    ||(handle!==null&&!/^[a-z0-9_.-]{2,80}$/.test(handle))
    ||!['creator','influencer','publisher','agency','other'].includes(channel)
    ||attribution===null||returns===null||bps===null||bps<1||bps>5000){
    redirect('/marketing?error=affiliate_invalid');
  }
  const admin=createCommerceAdminClient();
  const {data:program}=await admin.from('commerce_growth_program_settings')
    .select('affiliate_program_enabled').eq('workspace_id',workspace.id).maybeSingle();
  if(program?.affiliate_program_enabled!==true)redirect('/marketing?error=affiliate_program_disabled');
  const {data,error}=await admin.from('commerce_affiliates').insert({
    workspace_id:workspace.id,display_name:name,handle,channel,
    commission_bps:bps,attribution_window_days:attribution,return_window_days:returns,
    status:'pending',created_by:user.id
  }).select('id').single();
  if(error||!data)redirect('/marketing?error=affiliate_save');
  await audit(admin,workspace.id,user.id,'affiliate.created','affiliate',data.id,{channel,commission_bps:bps});
  revalidatePath('/marketing');
  redirect('/marketing?affiliate=created');
}

export async function setCommerceAffiliateStatusAction(formData:FormData){
  const {workspace,user,role}=await getMerchantContext();
  if(!ownerOrAdmin(role))redirect('/marketing?error=permission');
  const id=String(formData.get('affiliate_id')??'');
  const status=String(formData.get('status')??'');
  if(!uuid(id)||!['active','paused','terminated'].includes(status))redirect('/marketing?error=affiliate_invalid');
  const admin=createCommerceAdminClient();
  const {data,error}=await admin.from('commerce_affiliates').update({
    status,approved_by:status==='active'?user.id:undefined,
    approved_at:status==='active'?new Date().toISOString():undefined,updated_at:new Date().toISOString()
  }).eq('id',id).eq('workspace_id',workspace.id).select('id').maybeSingle();
  if(error||!data)redirect('/marketing?error=affiliate_update');
  await audit(admin,workspace.id,user.id,'affiliate.status_changed','affiliate',id,{status});
  revalidatePath('/marketing');
  redirect('/marketing?affiliate=updated');
}

export async function createMerchantReferralCodeAction(formData:FormData){
  const {workspace,user,role}=await getMerchantContext();
  if(!ownerOrAdmin(role))redirect('/marketing?error=permission');
  const storeId=String(formData.get('store_id')??'');
  if(storeId&&!uuid(storeId))redirect('/marketing?error=referral_invalid');
  const admin=createCommerceAdminClient();
  const {data:program}=await admin.from('commerce_growth_program_settings')
    .select('referral_program_enabled').eq('workspace_id',workspace.id).maybeSingle();
  if(program?.referral_program_enabled!==true)redirect('/marketing?error=referral_program_disabled');
  if(storeId){
    const {data:store}=await admin.from('commerce_stores').select('id').eq('id',storeId).eq('workspace_id',workspace.id).maybeSingle();
    if(!store)redirect('/marketing?error=store_unavailable');
  }
  const code=randomBytes(6).toString('hex').toUpperCase();
  const {data,error}=await admin.from('commerce_referral_codes').insert({
    workspace_id:workspace.id,store_id:storeId||null,code,owner_type:'merchant',status:'active',created_by:user.id
  }).select('id').single();
  if(error||!data)redirect('/marketing?error=referral_save');
  await audit(admin,workspace.id,user.id,'referral.merchant_code_created','referral_code',data.id,{store_id:storeId||null});
  revalidatePath('/marketing');
  redirect('/marketing?referral=created');
}

export async function issueCommerceAffiliateCommissionAction(formData:FormData){
  const {workspace,user,role}=await getMerchantContext();
  if(!ownerOrAdmin(role))redirect('/marketing?error=permission');
  const id=String(formData.get('commission_id')??'');
  const reference=String(formData.get('external_reference')??'').trim();
  if(!uuid(id)||reference.length<3||reference.length>180)redirect('/marketing?error=commission_invalid');
  const admin=createCommerceAdminClient();
  const {data,error}=await admin.rpc('issue_commerce_affiliate_commission',{
    p_commission_id:id,p_workspace_id:workspace.id,p_external_reference:reference,p_actor_user_id:user.id
  });
  if(error||data!==true)redirect('/marketing?error=commission_not_payable');
  revalidatePath('/marketing');
  redirect('/marketing?commission=issued');
}

export async function issueCommerceReferralRewardAction(formData:FormData){
  const {workspace,user,role}=await getMerchantContext();
  if(!ownerOrAdmin(role))redirect('/marketing?error=permission');
  const id=String(formData.get('reward_id')??'');
  const reference=String(formData.get('external_reference')??'').trim();
  if(!uuid(id)||reference.length<3||reference.length>180)redirect('/marketing?error=reward_invalid');
  const admin=createCommerceAdminClient();
  const {data,error}=await admin.rpc('issue_commerce_referral_reward',{
    p_reward_id:id,p_workspace_id:workspace.id,p_external_reference:reference,p_actor_user_id:user.id
  });
  if(error||data!==true)redirect('/marketing?error=reward_not_payable');
  revalidatePath('/marketing');
  redirect('/marketing?reward=issued');
}
