'use server';

import { randomBytes } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getMerchantContext } from '@/lib/merchant';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { parseMajorAmount } from '@/lib/money';

function canManageMarketing(role: string) {
  return ['owner','admin','manager'].includes(role);
}

function validUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function safeCampaignTag(value: string, fallback: string) {
  return value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g,'-').replace(/^-+|-+$/g,'').slice(0,40) || fallback;
}

function audit(admin: ReturnType<typeof createCommerceAdminClient>, workspaceId: string, actorId: string, action: string, entityType: string, entityId: string, metadata: Record<string, unknown>) {
  return admin.from('commerce_audit_logs').insert({
    workspace_id:workspaceId,actor_user_id:actorId,action,entity_type:entityType,entity_id:entityId,metadata
  });
}

export async function setStoreDiscoveryOptInAction(formData: FormData) {
  const { supabase,workspace,role } = await getMerchantContext();
  if (!['owner','admin'].includes(role)) redirect('/marketing?error=permission');
  const storeId = String(formData.get('store_id') ?? '');
  const enabled = String(formData.get('enabled') ?? '') === 'true';
  if (!validUuid(storeId)) redirect('/marketing?error=invalid_store');
  const { error } = await supabase.rpc('set_commerce_store_discovery_opt_in', {
    p_workspace_id:workspace.id,p_store_id:storeId,p_enabled:enabled
  });
  if (error) redirect('/marketing?error=discovery_save');
  revalidatePath('/marketing');
  revalidatePath('/discover');
  redirect('/marketing?discovery=saved');
}

export async function setStoreUnavailableVisibilityAction(formData: FormData) {
  const { workspace, user, role } = await getMerchantContext();
  if (!['owner','admin'].includes(role)) redirect('/marketing?error=permission');
  const storeId = String(formData.get('store_id') ?? '');
  const enabled = String(formData.get('enabled') ?? '') === 'true';
  if (!validUuid(storeId)) redirect('/marketing?error=invalid_store');

  const admin = createCommerceAdminClient();
  const { data: store, error } = await admin.from('commerce_stores')
    .update({ discovery_show_unavailable: enabled })
    .eq('id', storeId)
    .eq('workspace_id', workspace.id)
    .select('id,discovery_enabled')
    .maybeSingle();
  if (error || !store) redirect('/marketing?error=discovery_visibility_save');
  if (enabled && !store.discovery_enabled) {
    await admin.from('commerce_stores')
      .update({ discovery_show_unavailable: false })
      .eq('id', storeId).eq('workspace_id', workspace.id);
    redirect('/marketing?error=enable_discovery_first');
  }

  await audit(admin, workspace.id, user.id,
    'marketplace.discovery_unavailable_visibility_changed', 'store', storeId, { enabled });
  revalidatePath('/marketing');
  revalidatePath('/discover');
  redirect('/marketing?discovery=saved');
}

export async function createMarketingShareLinkAction(formData: FormData) {
  const { workspace,user,role } = await getMerchantContext();
  if (!canManageMarketing(role)) redirect('/marketing?error=permission');
  const storeId = String(formData.get('store_id') ?? '');
  const targetType = String(formData.get('target_type') ?? 'store');
  const productId = String(formData.get('product_id') ?? '');
  const affiliateId = String(formData.get('affiliate_id') ?? '');
  const campaignName = String(formData.get('campaign_name') ?? '').trim();
  const source = safeCampaignTag(String(formData.get('source') ?? ''),'whatsapp');
  const medium = safeCampaignTag(String(formData.get('medium') ?? ''),'social');
  const campaign = safeCampaignTag(String(formData.get('campaign') ?? campaignName),'campaign');
  const rawContent = String(formData.get('content') ?? '').trim();
  const content = rawContent ? safeCampaignTag(rawContent,'link') : null;
  if (!validUuid(storeId) || !['store','product'].includes(targetType)
    || campaignName.length<2 || campaignName.length>100
    || (targetType==='product' && !validUuid(productId))
    || (affiliateId && !validUuid(affiliateId))) {
    redirect('/marketing?error=share_invalid');
  }

  const admin = createCommerceAdminClient();
  const { data: store } = await admin.from('commerce_stores')
    .select('id,slug,status').eq('id',storeId).eq('workspace_id',workspace.id).maybeSingle();
  if (!store || store.status!=='active') redirect('/marketing?error=store_unavailable');

  let finalProductId: string | null = null;
  if (targetType==='product') {
    const { data: product } = await admin.from('commerce_products')
      .select('id,status').eq('id',productId).eq('workspace_id',workspace.id).maybeSingle();
    if (!product || product.status!=='active') redirect('/marketing?error=product_unavailable');
    finalProductId=product.id;
  }

  let affiliateSnapshot: {id:string;commission_bps:number;attribution_window_days:number;return_window_days:number}|null=null;
  if (affiliateId) {
    const {data:program}=await admin.from('commerce_growth_program_settings')
      .select('affiliate_program_enabled').eq('workspace_id',workspace.id).maybeSingle();
    if (program?.affiliate_program_enabled !== true) redirect('/marketing?error=affiliate_program_disabled');
    const {data:affiliate}=await admin.from('commerce_affiliates')
      .select('id,commission_bps,attribution_window_days,return_window_days,status')
      .eq('id',affiliateId).eq('workspace_id',workspace.id).maybeSingle();
    if (!affiliate || affiliate.status!=='active') redirect('/marketing?error=affiliate_unavailable');
    affiliateSnapshot={
      id:affiliate.id,
      commission_bps:affiliate.commission_bps,
      attribution_window_days:affiliate.attribution_window_days,
      return_window_days:affiliate.return_window_days
    };
  }

  const token=randomBytes(24).toString('hex');
  const { data: created,error } = await admin.from('commerce_store_share_links').insert({
    workspace_id:workspace.id,store_id:store.id,product_id:finalProductId,token,
    target_type:targetType,campaign_name:campaignName,source,medium,campaign,content,
    ...(affiliateSnapshot ? {
      affiliate_id:affiliateSnapshot.id,
      affiliate_commission_bps:affiliateSnapshot.commission_bps,
      affiliate_attribution_window_days:affiliateSnapshot.attribution_window_days,
      affiliate_return_window_days:affiliateSnapshot.return_window_days
    } : {}),
    created_by:user.id
  }).select('id').single();
  if(error||!created) redirect('/marketing?error=share_save');
  await audit(admin,workspace.id,user.id,'marketing.share_link_created','share_link',created.id,{
    store_id:store.id,target_type:targetType,source,medium,campaign,affiliate_id:affiliateSnapshot?.id??null
  });
  revalidatePath('/marketing');
  redirect('/marketing?share=created');
}

export async function revokeMarketingShareLinkAction(formData: FormData) {
  const { workspace,user,role } = await getMerchantContext();
  if(!canManageMarketing(role)) redirect('/marketing?error=permission');
  const id=String(formData.get('share_link_id')??'');
  if(!validUuid(id)) redirect('/marketing?error=invalid_link');
  const admin=createCommerceAdminClient();
  const { data,error }=await admin.from('commerce_store_share_links')
    .update({is_active:false,revoked_at:new Date().toISOString()})
    .eq('id',id).eq('workspace_id',workspace.id).select('id').maybeSingle();
  if(error||!data) redirect('/marketing?error=link_revoke');
  await audit(admin,workspace.id,user.id,'marketing.share_link_revoked','share_link',id,{});
  revalidatePath('/marketing');
  redirect('/marketing?share=revoked');
}

export async function createMarketingCouponAction(formData: FormData) {
  const { workspace,user,role }=await getMerchantContext();
  if(!canManageMarketing(role)) redirect('/marketing?error=permission');
  const code=String(formData.get('code')??'').trim().toUpperCase();
  const type=String(formData.get('discount_type')??'fixed');
  const rawValue=String(formData.get('value')??'');
  const rawMin=String(formData.get('minimum_subtotal')??'0');
  const rawMax=String(formData.get('maximum_discount')??'');
  const storeId=String(formData.get('store_id')??'');
  const rawUsage=String(formData.get('usage_limit')??'');
  const rawExpiry=String(formData.get('expires_at')??'');
  if(!/^[A-Z0-9_-]{3,32}$/.test(code)||!['fixed','percentage'].includes(type)
    || (storeId && !validUuid(storeId))) redirect('/marketing?error=coupon_invalid');
  const value=type==='fixed'
    ? parseMajorAmount(rawValue)
    : (/^\d{1,3}(\.\d{1,2})?$/.test(rawValue) && Number(rawValue)>0 && Number(rawValue)<=100
      ? Math.round(Number(rawValue)*100) : null);
  const minimum=parseMajorAmount(rawMin);
  const maximum=rawMax ? parseMajorAmount(rawMax) : null;
  const usage=rawUsage ? Number(rawUsage) : null;
  const expires=rawExpiry ? new Date(rawExpiry) : null;
  if(value===null||value<=0||minimum===null||minimum<0
    ||(rawMax && (maximum===null||maximum<=0))
    ||(rawUsage && (!Number.isInteger(usage)||Number(usage)<1||Number(usage)>100000))
    ||(rawExpiry && (!expires||Number.isNaN(expires.getTime())||expires.getTime()<=Date.now()))) {
    redirect('/marketing?error=coupon_invalid');
  }

  const admin=createCommerceAdminClient();
  if(storeId){
    const {data:store}=await admin.from('commerce_stores').select('id').eq('id',storeId).eq('workspace_id',workspace.id).maybeSingle();
    if(!store) redirect('/marketing?error=store_unavailable');
  }
  const {data:created,error}=await admin.from('commerce_coupons').insert({
    workspace_id:workspace.id,store_id:storeId||null,code,discount_type:type,
    value,minimum_subtotal_minor:minimum,maximum_discount_minor:maximum,
    usage_limit:usage,starts_at:new Date().toISOString(),expires_at:expires?.toISOString()??null,
    created_by:user.id
  }).select('id').single();
  if(error||!created) redirect('/marketing?error=coupon_save');
  await audit(admin,workspace.id,user.id,'marketing.coupon_created','coupon',created.id,{
    discount_type:type,usage_limit:usage,store_id:storeId||null
  });
  revalidatePath('/marketing');
  redirect('/marketing?coupon=created');
}

export async function setMarketingReviewModerationAction(formData: FormData) {
  const { workspace,user,role }=await getMerchantContext();
  if(!canManageMarketing(role)) redirect('/marketing?error=permission');
  const reviewId=String(formData.get('review_id')??'');
  const moderationStatus=String(formData.get('moderation_status')??'');
  if(!validUuid(reviewId)||!['approved','rejected'].includes(moderationStatus)) redirect('/marketing?error=review_invalid');
  const admin=createCommerceAdminClient();
  const {data,error}=await admin.from('commerce_product_reviews').update({
    moderation_status:moderationStatus,moderated_at:new Date().toISOString(),moderated_by:user.id
  }).eq('id',reviewId).eq('workspace_id',workspace.id).eq('moderation_status','pending').select('id').maybeSingle();
  if(error||!data) redirect('/marketing?error=review_update');
  await audit(admin,workspace.id,user.id,'marketing.review_moderated','product_review',reviewId,{moderation_status:moderationStatus});
  revalidatePath('/marketing');
  revalidatePath('/discover');
  redirect('/marketing?review=updated');
}

