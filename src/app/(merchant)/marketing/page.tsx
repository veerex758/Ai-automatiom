import Link from 'next/link';
import Image from 'next/image';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { getMerchantContext } from '@/lib/merchant';
import { getCommerceSiteUrl } from '@/lib/site-url';
import { formatMinorAmount } from '@/lib/money';
import ShareActions from '@/components/marketing/share-actions';
import CampaignCopyAssistant from '@/components/marketing/campaign-copy-assistant';
import CampaignScheduleField from '@/components/marketing/campaign-schedule-field';
import { updateCommerceGrowthProgramSettingsAction, createCommerceAffiliateAction, setCommerceAffiliateStatusAction, createMerchantReferralCodeAction, issueCommerceAffiliateCommissionAction, issueCommerceReferralRewardAction } from '@/app/actions/growth-automation';
import { createMarketingCampaignDraftAction, approveMarketingCampaignAction, archiveMarketingCampaignAction } from '@/app/actions/marketing-campaigns';
import {
  createMarketingCouponAction, createMarketingShareLinkAction, revokeMarketingShareLinkAction,
  setMarketingReviewModerationAction, setStoreDiscoveryOptInAction, setStoreUnavailableVisibilityAction
} from '@/app/actions/marketing';

export const dynamic = 'force-dynamic';

type StoreRow = { id:string; name:string; slug:string; status:string; discovery_enabled:boolean; discovery_show_unavailable:boolean };
type ProductRow = { id:string; title:string; status:string };
type LinkRow = { id:string; store_id:string; token:string; target_type:string; campaign_name:string; source:string; medium:string; affiliate_id:string|null; is_active:boolean; created_at:string };
type CouponRow = { id:string; store_id:string|null; code:string; discount_type:string; value:number; usage_limit:number|null; expires_at:string|null; is_active:boolean };
type MarketingSummary = { store_views?:number; product_views?:number; add_to_cart?:number; checkout_started?:number; paid_orders?:number; paid_revenue_minor?:number; tagged_paid_orders?:number; tagged_paid_revenue_minor?:number; attribution_model?:string };
type ReviewRow = { id:string; product_id:string; rating:number; title:string|null; body:string; created_at:string };
type CampaignRow = { id:string; store_id:string; share_link_id:string|null; campaign_name:string; channel:string; message_copy:string; audience_notes:string|null; scheduled_at:string|null; status:string; created_at:string };
type AffiliateRow={id:string;display_name:string;handle:string|null;channel:string;commission_bps:number;attribution_window_days:number;return_window_days:number;status:string;created_at:string};
type CommissionRow={id:string;affiliate_id:string;order_id:string;base_minor:number;commission_minor:number;currency:string;status:string;eligible_at:string|null;created_at:string};
type ReferralCodeRow={id:string;store_id:string|null;code:string;owner_type:string;owner_customer_id:string|null;status:string;created_at:string};
type ReferralRewardRow={id:string;order_id:string;recipient_kind:string;recipient_type:string;recipient_customer_id:string|null;amount_minor:number;currency:string;status:string;eligible_at:string|null};
type GrowthSettings={abandoned_cart_recovery_enabled:boolean;abandoned_cart_delay_minutes:number;abandoned_cart_expiry_hours:number;referral_program_enabled:boolean;referral_inviter_reward_minor:number;referral_referred_reward_minor:number;referral_return_window_days:number;affiliate_program_enabled:boolean;affiliate_default_commission_bps:number;affiliate_attribution_window_days:number;affiliate_return_window_days:number;google_feed_enabled:boolean;google_feed_country:string;google_feed_currency:string};

export default async function MarketingPage(){
  const {supabase,workspace,role}=await getMerchantContext();
  const canManage=['owner','admin','manager'].includes(role);
  const canManageMarketplace=['owner','admin'].includes(role);
  const canConfigurePrograms=['owner','admin'].includes(role);
  const admin=createCommerceAdminClient();
  const since=new Date(Date.now()-30*24*60*60*1000).toISOString();
  const [storeQ,productQ,linkQ,couponQ,summaryQ,reviewQ,campaignQ,growthSettingsQ,affiliateQ,commissionQ,referralCodeQ,referralRewardQ,savedCartsQ,recoveredCartsQ,recoverySentQ]=await Promise.all([
    supabase.from('commerce_stores').select('id,name,slug,status,discovery_enabled,discovery_show_unavailable').eq('workspace_id',workspace.id).order('created_at'),
    admin.from('commerce_products').select('id,title,status').eq('workspace_id',workspace.id).order('title').limit(500),
    admin.from('commerce_store_share_links').select('id,store_id,token,target_type,campaign_name,source,medium,affiliate_id,is_active,created_at').eq('workspace_id',workspace.id).order('created_at',{ascending:false}).limit(100),
    admin.from('commerce_coupons').select('id,store_id,code,discount_type,value,usage_limit,expires_at,is_active').eq('workspace_id',workspace.id).order('created_at',{ascending:false}).limit(100),
    admin.rpc('get_commerce_marketing_summary',{p_workspace_id:workspace.id,p_since:since,p_until:new Date().toISOString()}),
    admin.from('commerce_product_reviews').select('id,product_id,rating,title,body,created_at').eq('workspace_id',workspace.id).eq('moderation_status','pending').order('created_at',{ascending:false}).limit(100),
    admin.from('commerce_marketing_campaigns').select('id,store_id,share_link_id,campaign_name,channel,message_copy,audience_notes,scheduled_at,status,created_at').eq('workspace_id',workspace.id).order('created_at',{ascending:false}).limit(100),
    admin.from('commerce_growth_program_settings').select('*').eq('workspace_id',workspace.id).maybeSingle(),
    admin.from('commerce_affiliates').select('id,display_name,handle,channel,commission_bps,attribution_window_days,return_window_days,status,created_at').eq('workspace_id',workspace.id).order('created_at',{ascending:false}).limit(100),
    admin.from('commerce_affiliate_commissions').select('id,affiliate_id,order_id,base_minor,commission_minor,currency,status,eligible_at,created_at').eq('workspace_id',workspace.id).order('created_at',{ascending:false}).limit(200),
    admin.from('commerce_referral_codes').select('id,store_id,code,owner_type,owner_customer_id,status,created_at').eq('workspace_id',workspace.id).order('created_at',{ascending:false}).limit(100),
    admin.from('commerce_referral_rewards').select('id,order_id,recipient_kind,recipient_type,recipient_customer_id,amount_minor,currency,status,eligible_at').eq('workspace_id',workspace.id).order('created_at',{ascending:false}).limit(200),
    admin.from('commerce_growth_cart_sessions').select('id',{count:'exact',head:true}).eq('workspace_id',workspace.id).gte('created_at',since),
    admin.from('commerce_growth_cart_sessions').select('id',{count:'exact',head:true}).eq('workspace_id',workspace.id).eq('status','converted').gte('created_at',since),
    admin.from('commerce_growth_recovery_jobs').select('id',{count:'exact',head:true}).eq('workspace_id',workspace.id).eq('status','sent').gte('created_at',since)
  ]);
  const stores=(storeQ.data??[]) as StoreRow[];
  const products=(productQ.data??[]) as ProductRow[];
  const links=(linkQ.data??[]) as LinkRow[];
  const coupons=(couponQ.data??[]) as CouponRow[];
  const summary=(!summaryQ.error&&summaryQ.data?summaryQ.data:{} ) as MarketingSummary;
  const reviews=(reviewQ.data??[]) as ReviewRow[];
  const campaigns=(campaignQ.data??[]) as CampaignRow[];
  const growthSettings=(growthSettingsQ.data??{
    abandoned_cart_recovery_enabled:false,abandoned_cart_delay_minutes:60,abandoned_cart_expiry_hours:72,
    referral_program_enabled:false,referral_inviter_reward_minor:0,referral_referred_reward_minor:0,
    referral_return_window_days:14,affiliate_program_enabled:false,affiliate_default_commission_bps:500,
    affiliate_attribution_window_days:30,affiliate_return_window_days:14,google_feed_enabled:false,
    google_feed_country:'NG',google_feed_currency:'NGN'
  }) as GrowthSettings;
  const affiliates=(affiliateQ.data??[]) as AffiliateRow[];
  const commissions=(commissionQ.data??[]) as CommissionRow[];
  const referralCodes=(referralCodeQ.data??[]) as ReferralCodeRow[];
  const referralRewards=(referralRewardQ.data??[]) as ReferralRewardRow[];
  const storeNames=new Map(stores.map(s=>[s.id,s.name]));
  const productNames=new Map(products.map(p=>[p.id,p.title]));
  const metric=(value:number|undefined)=>Number(value??0);
  const savedCarts=Number(savedCartsQ.count??0);
  const recoveredCarts=Number(recoveredCartsQ.count??0);
  const recoveryMessagesAccepted=Number(recoverySentQ.count??0);
  const siteUrl=getCommerceSiteUrl();

  return <div className="marketing-page">
    <header className="page-heading">
      <div><p className="eyebrow">MERCHANT GROWTH</p><h1>Marketing & customer growth</h1>
      <p className="muted">Bring your own audience to your store, track which campaigns convert, and create checkout offers.</p></div>
      <Link className="secondary-button" href="/analytics">Business analytics</Link>
    </header>
    <section className="marketing-metrics" aria-label="Last 30 days">
      <article><small>Storefront views</small><strong>{metric(summary.store_views)}</strong></article>
      <article><small>Product views</small><strong>{metric(summary.product_views)}</strong></article>
      <article><small>Add to cart</small><strong>{metric(summary.add_to_cart)}</strong></article>
      <article><small>Checkout started</small><strong>{metric(summary.checkout_started)}</strong></article>
      <article><small>Paid orders</small><strong>{metric(summary.paid_orders)}</strong></article>
      <article><small>Tagged paid orders</small><strong>{metric(summary.tagged_paid_orders)}</strong></article>
      <article><small>Paid sales</small><strong>{formatMinorAmount(metric(summary.paid_revenue_minor),workspace.default_currency)}</strong></article>
      <article><small>Tagged sales</small><strong>{formatMinorAmount(metric(summary.tagged_paid_revenue_minor),workspace.default_currency)}</strong></article>
    </section>
    <p className="fine-print">Last 30 days. Tagged sales use the last valid tagged share link attached to a paid order. Figures reconcile to persisted Commerce orders marked paid; no multi-touch or profitability claim is made.</p>

    <section className="marketing-metrics" aria-label="Cart recovery last 30 days">
      <article><small>Saved carts</small><strong>{savedCarts}</strong></article>
      <article><small>Converted saved carts</small><strong>{recoveredCarts}</strong></article>
      <article><small>Reminder messages provider-accepted</small><strong>{recoveryMessagesAccepted}</strong></article>
      <article><small>Pending affiliate commissions</small><strong>{commissions.filter(c=>c.status==='pending'||c.status==='held').length}</strong></article>
    </section>
    <p className="fine-print">A provider-accepted reminder is not proof of handset delivery or inbox placement. Converted saved carts are carts linked to a paid order.</p>

    <section className="marketing-panel">
      <p className="eyebrow">GROWTH AUTOMATION CONTROLS</p><h2>Customer recovery, referrals and creator programme</h2>
      <p className="muted">All programmes are disabled by default. Contact preferences are captured separately for each channel. Rewards and commissions only become payable after verified delivery and the configured return window.</p>
      {growthSettings.google_feed_enabled?<div className="marketing-feed-links">
        <h3>Public feed URLs</h3>
        {stores.filter(s=>s.status==='active').map(store=>{
          const feedUrl=new URL('/feeds/google-merchant/'+encodeURIComponent(workspace.slug)+'/'+encodeURIComponent(store.slug),siteUrl).toString();
          return <article className="marketing-link-row" key={store.id}>
            <div><strong>{store.name}</strong><a className="text-link" href={feedUrl} target="_blank" rel="noreferrer">{feedUrl}</a></div>
            <ShareActions url={feedUrl} title={store.name+' product feed'}/>
          </article>;
        })}
        <p className="fine-print">The feed exports active, in-stock product variants in NGN. Feed eligibility, shipping/tax setup and product approval remain subject to the merchant&apos;s Google Merchant Center account and policies.</p>
      </div>:null}
      {canConfigurePrograms?<form action={updateCommerceGrowthProgramSettingsAction} className="marketing-form">
        <label className="marketing-checkbox"><input type="checkbox" name="abandoned_cart_recovery_enabled" value="true" defaultChecked={growthSettings.abandoned_cart_recovery_enabled}/> Enable consent-based abandoned-cart reminders</label>
        <label>Reminder delay (minutes)<input name="abandoned_cart_delay_minutes" type="number" min="15" max="1440" defaultValue={growthSettings.abandoned_cart_delay_minutes}/></label>
        <label>Saved cart expiry (hours)<input name="abandoned_cart_expiry_hours" type="number" min="24" max="720" defaultValue={growthSettings.abandoned_cart_expiry_hours}/></label>
        <label className="marketing-checkbox"><input type="checkbox" name="referral_program_enabled" value="true" defaultChecked={growthSettings.referral_program_enabled}/> Enable customer and merchant referrals</label>
        <label>Referrer reward ({workspace.default_currency})<input name="referral_inviter_reward" inputMode="decimal" defaultValue={(Number(growthSettings.referral_inviter_reward_minor)/100).toFixed(2)}/></label>
        <label>Referred-customer reward ({workspace.default_currency})<input name="referral_referred_reward" inputMode="decimal" defaultValue={(Number(growthSettings.referral_referred_reward_minor)/100).toFixed(2)}/></label>
        <label>Referral return window (days)<input name="referral_return_window_days" type="number" min="1" max="90" defaultValue={growthSettings.referral_return_window_days}/></label>
        <label className="marketing-checkbox"><input type="checkbox" name="affiliate_program_enabled" value="true" defaultChecked={growthSettings.affiliate_program_enabled}/> Enable creator and affiliate commissions</label>
        <label>Default affiliate commission (%)<input name="affiliate_default_commission_percent" inputMode="decimal" defaultValue={(Number(growthSettings.affiliate_default_commission_bps)/100).toFixed(2)}/></label>
        <label>Affiliate attribution window (days)<input name="affiliate_attribution_window_days" type="number" min="1" max="90" defaultValue={growthSettings.affiliate_attribution_window_days}/></label>
        <label>Affiliate return window (days)<input name="affiliate_return_window_days" type="number" min="1" max="90" defaultValue={growthSettings.affiliate_return_window_days}/></label>
        <label className="marketing-checkbox"><input type="checkbox" name="google_feed_enabled" value="true" defaultChecked={growthSettings.google_feed_enabled}/> Enable Google Merchant product feed</label>
        <label>Feed country<select name="google_feed_country" defaultValue="NG"><option value="NG">Nigeria (NG)</option></select></label>
        <label>Feed currency<select name="google_feed_currency" defaultValue="NGN"><option value="NGN">Naira (NGN)</option></select></label>
        <button className="primary-button" type="submit">Save growth programme settings</button>
      </form>:<p className="fine-print">Only workspace owners and admins can enable or configure programmes.</p>}
    </section>

    <section className="marketing-panel">
      <p className="eyebrow">CREATOR & AFFILIATE PARTNERS</p><h2>Manage affiliate partners</h2>
      <p className="muted">Affiliates can be creators, publishers or agencies. Approval is required before their link can accrue commission. Commission is calculated on merchandise value after coupon discount, excluding delivery.</p>
      {canConfigurePrograms&&growthSettings.affiliate_program_enabled?<form action={createCommerceAffiliateAction} className="marketing-form">
        <label>Partner / creator name<input name="display_name" required minLength={2} maxLength={120} placeholder="Creator name"/></label>
        <label>Public handle (optional)<input name="handle" maxLength={80} placeholder="@creator"/></label>
        <label>Partner type<select name="channel" defaultValue="creator"><option value="creator">Creator</option><option value="influencer">Influencer</option><option value="publisher">Publisher</option><option value="agency">Agency</option><option value="other">Other</option></select></label>
        <label>Commission rate (%)<input name="commission_percent" inputMode="decimal" defaultValue={(Number(growthSettings.affiliate_default_commission_bps)/100).toFixed(2)}/></label>
        <label>Attribution window (days)<input name="attribution_window_days" type="number" min="1" max="90" defaultValue={growthSettings.affiliate_attribution_window_days}/></label>
        <label>Return window (days)<input name="return_window_days" type="number" min="1" max="90" defaultValue={growthSettings.affiliate_return_window_days}/></label>
        <button className="primary-button" type="submit">Add affiliate partner</button>
      </form>:null}
      {affiliates.map(affiliate=><article className="marketing-store-row" key={affiliate.id}>
        <div><strong>{affiliate.display_name}</strong><small>{affiliate.handle??affiliate.channel} · {(affiliate.commission_bps/100).toFixed(2)}% · {affiliate.attribution_window_days}-day attribution · {affiliate.return_window_days}-day return window</small></div>
        <span>{affiliate.status}</span>
        {canConfigurePrograms&&affiliate.status==='pending'?<form action={setCommerceAffiliateStatusAction}><input type="hidden" name="affiliate_id" value={affiliate.id}/><input type="hidden" name="status" value="active"/><button className="primary-button" type="submit">Approve</button></form>:null}
        {canConfigurePrograms&&affiliate.status==='active'?<form action={setCommerceAffiliateStatusAction}><input type="hidden" name="affiliate_id" value={affiliate.id}/><input type="hidden" name="status" value="paused"/><button className="secondary-button" type="submit">Pause</button></form>:null}
        {canConfigurePrograms&&affiliate.status==='paused'?<form action={setCommerceAffiliateStatusAction}><input type="hidden" name="affiliate_id" value={affiliate.id}/><input type="hidden" name="status" value="active"/><button className="secondary-button" type="submit">Reactivate</button></form>:null}
      </article>)}
      {!affiliates.length?<p className="muted">No affiliate partners registered yet.</p>:null}
    </section>

    <section className="marketing-panel">
      <p className="eyebrow">REFERRAL PROGRAMME</p><h2>Merchant referral codes</h2>
      <p className="muted">Customers may receive a personal referral code after a paid order is delivered. Merchant codes can be used for store or workspace campaigns. Rewards remain pending until delivery and the return window are complete.</p>
      {canConfigurePrograms&&growthSettings.referral_program_enabled?<form action={createMerchantReferralCodeAction} className="marketing-form">
        <label>Apply code to store (optional)<select name="store_id" defaultValue=""><option value="">All stores</option>{stores.filter(s=>s.status==='active').map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <button className="primary-button" type="submit">Create merchant referral code</button>
      </form>:null}
      {referralCodes.map(code=>{
        const referralUrl=new URL('/r/'+encodeURIComponent(code.code),siteUrl).toString();
        return <article className="marketing-link-row" key={code.id}>
          <div><strong>{code.code}</strong><small>{code.owner_type==='merchant'?'Merchant code':'Customer code'} · {code.store_id?storeNames.get(code.store_id)??'Store':'All stores'} · {code.status}</small></div>
          <ShareActions url={referralUrl} title={'Commerce referral code '+code.code}/>
        </article>;
      })}
      {!referralCodes.length?<p className="muted">No referral codes have been created yet.</p>:null}
    </section>

    <section className="marketing-panel">
      <p className="eyebrow">COMMISSION & REWARD LEDGERS</p><h2>Reconciled partner earnings</h2>
      <p className="muted">Payable balances are reconciled from paid orders, delivery events, refund records and received returns. Settlement is manual; record the external payout or store-credit reference before marking an item issued.</p>
      <h3>Affiliate commissions</h3>
      {commissions.map(commission=><article className="marketing-coupon-row" key={commission.id}>
        <div><strong>{affiliates.find(a=>a.id===commission.affiliate_id)?.display_name??'Affiliate'} · {formatMinorAmount(Number(commission.commission_minor),commission.currency)}</strong><small>Order {commission.order_id.slice(0,8)} · merchandise base {formatMinorAmount(Number(commission.base_minor),commission.currency)} · {commission.status}{commission.eligible_at?' · eligible '+new Date(commission.eligible_at).toLocaleDateString():''}</small></div>
        {commission.status==='payable'&&canConfigurePrograms?<form action={issueCommerceAffiliateCommissionAction} className="marketing-settlement-form">
          <input type="hidden" name="commission_id" value={commission.id}/>
          <label>External payout reference<input name="external_reference" required minLength={3} maxLength={180} placeholder="Bank transfer / payment reference"/></label>
          <button className="primary-button" type="submit">Record payout</button>
        </form>:null}
      </article>)}
      {!commissions.length?<p className="muted">No affiliate commissions have accrued yet.</p>:null}
      <h3>Referral rewards</h3>
      {referralRewards.map(reward=><article className="marketing-coupon-row" key={reward.id}>
        <div><strong>{reward.recipient_kind==='referrer'?'Referrer reward':'New customer reward'} · {formatMinorAmount(Number(reward.amount_minor),reward.currency)}</strong><small>Order {reward.order_id.slice(0,8)} · {reward.recipient_type} · {reward.status}{reward.eligible_at?' · eligible '+new Date(reward.eligible_at).toLocaleDateString():''}</small></div>
        {reward.status==='payable'&&canConfigurePrograms?<form action={issueCommerceReferralRewardAction} className="marketing-settlement-form">
          <input type="hidden" name="reward_id" value={reward.id}/>
          <label>External issue reference<input name="external_reference" required minLength={3} maxLength={180} placeholder="Store credit / payout reference"/></label>
          <button className="primary-button" type="submit">Record reward issued</button>
        </form>:null}
      </article>)}
      {!referralRewards.length?<p className="muted">No referral rewards have accrued yet.</p>:null}
    </section>

    <section className="marketing-panel">
      <p className="eyebrow">COMMERCE DISCOVER</p><h2>Marketplace participation</h2>
      <p className="muted">Discovery is opt-in. Direct store links remain available independently.</p>
      {stores.map(store=><article className="marketing-store-row" key={store.id}>
        <div><strong>{store.name}</strong><small>{store.slug} · {store.status}</small></div>
        <span>{store.discovery_enabled?'Listed in Discover':'Not listed'}</span>
        {canManageMarketplace?<form action={setStoreDiscoveryOptInAction}>
          <input type="hidden" name="store_id" value={store.id}/>
          <input type="hidden" name="enabled" value={store.discovery_enabled?'false':'true'}/>
          <button className="secondary-button" type="submit">{store.discovery_enabled?'Remove from Discover':'List in Discover'}</button>
        </form>:null}
        {store.discovery_enabled ? <div className="marketing-unavailable-visibility">
           <div><strong>Out-of-stock visibility</strong><small>When enabled, unavailable products may appear in Discover with a clear unavailable label. Customers still cannot buy them.</small></div>
           {canManageMarketplace ? <form action={setStoreUnavailableVisibilityAction}>
             <input type="hidden" name="store_id" value={store.id}/>
             <input type="hidden" name="enabled" value={store.discovery_show_unavailable?'false':'true'}/>
             <button className="secondary-button" type="submit">{store.discovery_show_unavailable?'Hide unavailable products':'Show unavailable products'}</button>
           </form> : <span>{store.discovery_show_unavailable?'Shown as unavailable':'Hidden when out of stock'}</span>}
         </div> : null}
         <Link className="text-link" href={`/s/${workspace.slug}/${store.slug}`} target="_blank">Open store</Link>
      </article>)}
      {!canManageMarketplace?<p className="fine-print">Only workspace owners and admins can change discovery participation.</p>:null}
    </section>

    <section className="marketing-panel">
      <p className="eyebrow">SHARE & ATTRIBUTION</p><h2>Create a campaign link</h2>
      <p className="muted">Share on WhatsApp, Instagram, Facebook, TikTok, creator posts, QR flyers or email. Links measure Commerce visits and orders, not private social conversations.</p>
      {canManage?<form action={createMarketingShareLinkAction} className="marketing-form">
        <label>Destination type<select name="target_type" defaultValue="store"><option value="store">Store</option><option value="product">Product</option></select></label>
        <label>Store<select name="store_id" required defaultValue=""><option value="" disabled>Select a store</option>{stores.filter(s=>s.status==='active').map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>Product (required for product link)<select name="product_id" defaultValue=""><option value="">Store link</option>{products.filter(p=>p.status==='active').map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
        <label>Affiliate partner (optional)<select name="affiliate_id" defaultValue=""><option value="">Standard campaign (no affiliate commission)</option>{affiliates.filter(a=>a.status==='active').map(a=><option key={a.id} value={a.id}>{a.display_name} · {(a.commission_bps/100).toFixed(2)}%</option>)}</select></label>
        <label>Campaign name<input name="campaign_name" required minLength={2} maxLength={100} placeholder="December launch"/></label>
        <label>Source<select name="source" defaultValue="whatsapp"><option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option><option value="facebook">Facebook</option><option value="tiktok">TikTok</option><option value="creator">Creator</option><option value="offline">Offline / QR</option><option value="email">Email</option><option value="other">Other</option></select></label>
        <label>Medium<select name="medium" defaultValue="social"><option value="social">Social</option><option value="creator">Creator</option><option value="qr">QR</option><option value="email">Email</option><option value="direct_message">Direct message</option></select></label>
        <label>Campaign tag<input name="campaign" maxLength={100} placeholder="december-launch"/></label>
        <label>Content tag<input name="content" maxLength={100} placeholder="status-video-1"/></label>
        <button className="primary-button" type="submit">Create tracked link</button>
      </form>:<p className="muted">Your role can view marketing results but cannot create campaigns.</p>}
      <h3>Recent share links</h3>
      {links.map(link=>{
        const url=new URL('/go/'+encodeURIComponent(link.token),siteUrl).toString();
        const qrUrl='https://api.qrserver.com/v1/create-qr-code/?size=180x180&data='+encodeURIComponent(url);
        return <article className="marketing-link-row" key={link.id}>
          <div><strong>{link.campaign_name}</strong><small>{storeNames.get(link.store_id)??'Store'} · {link.source}/{link.medium} · {link.target_type}</small>
            <a className="text-link" href={url} target="_blank" rel="noreferrer">{url}</a>
          </div>
          <div className="marketing-link-tools">
            {/* Only the public link is sent to the QR image service. */}
            <Image src={qrUrl} alt={'QR code for '+link.campaign_name} width={92} height={92} unoptimized/>
            <ShareActions url={url} title={link.campaign_name}/>
          </div>
          {canManage&&link.is_active?<form action={revokeMarketingShareLinkAction}>
            <input type="hidden" name="share_link_id" value={link.id}/><button className="secondary-button" type="submit">Revoke</button>
          </form>:<small>{link.is_active?'Active':'Revoked'}</small>}
        </article>;
      })}
      {!links.length?<p className="muted">No campaign links created yet.</p>:null}
    </section>

    <section className="marketing-panel">
      <p className="eyebrow">OFFERS</p><h2>Coupons</h2>
      <p className="muted">The checkout server revalidates the cart and reserves coupon usage before passing an adjusted amount to Paystack or Flutterwave.</p>
      {canManage?<form action={createMarketingCouponAction} className="marketing-form">
        <label>Coupon code<input name="code" required minLength={3} maxLength={32} pattern="[A-Za-z0-9_-]+" placeholder="WELCOME10"/></label>
        <label>Discount type<select name="discount_type" defaultValue="percentage"><option value="percentage">Percentage</option><option value="fixed">Fixed amount (NGN)</option></select></label>
        <label>Discount value<input name="value" required inputMode="decimal" placeholder="10 = 10% or 1500 = a fixed discount"/></label>
        <label>Store<select name="store_id" defaultValue=""><option value="">All stores in this workspace</option>{stores.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>Minimum subtotal ({workspace.default_currency})<input name="minimum_subtotal" inputMode="decimal" defaultValue="0"/></label>
        <label>Maximum discount ({workspace.default_currency})<input name="maximum_discount" inputMode="decimal"/></label>
        <label>Total uses<input name="usage_limit" type="number" min="1" max="100000"/></label>
        <label>Expiry<input name="expires_at" type="datetime-local"/></label>
        <button className="primary-button" type="submit">Create coupon</button>
      </form>:null}
      {coupons.map(c=><article className="marketing-coupon-row" key={c.id}>
        <div><strong>{c.code}</strong><small>{c.discount_type==='percentage'?(c.value/100)+'% off':formatMinorAmount(c.value,workspace.default_currency)} · {c.store_id?storeNames.get(c.store_id)??'Store':'All stores'}</small></div>
        <span>{c.is_active?'Active':'Disabled'}</span>
        <small>{c.usage_limit===null?'Unlimited uses':c.usage_limit+' total uses'} · {c.expires_at?'Expires '+new Date(c.expires_at).toLocaleDateString():'No expiry'}</small>
      </article>)}
      {!coupons.length?<p className="muted">No coupons created yet.</p>:null}
    </section>

    <section className="marketing-panel">
      <CampaignCopyAssistant
        stores={stores.filter(s=>s.status==='active').map(s=>({id:s.id,name:s.name}))}
        products={products.filter(p=>p.status==='active').map(p=>({id:p.id,title:p.title}))}
      />
    </section>
    <section className="marketing-panel">
      <p className="eyebrow">CAMPAIGN PLANNER</p><h2>Draft, review and approve campaign content</h2>
      <p className="muted">Save content and audience notes first. Approval is an explicit merchant action. Approved drafts are ready to share using their tracked link; this does not post automatically to a social network or spend ad budget.</p>
      {canManage?<form action={createMarketingCampaignDraftAction} className="marketing-form">
        <label>Campaign name<input name="campaign_name" required minLength={2} maxLength={100} placeholder="Weekend footwear offer"/></label>
        <label>Store<select name="store_id" required defaultValue=""><option value="" disabled>Select a store</option>{stores.filter(s=>s.status==='active').map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>Channel<select name="channel" defaultValue="whatsapp"><option value="whatsapp">WhatsApp</option><option value="instagram">Instagram</option><option value="facebook">Facebook</option><option value="tiktok">TikTok</option><option value="creator">Creator</option><option value="email">Email</option><option value="sms">SMS (draft only)</option><option value="offline">Offline / QR</option><option value="other">Other</option></select></label>
        <label>Tracked link<select name="share_link_id" defaultValue=""><option value="">No link attached yet</option>{links.filter(l=>l.is_active).map(l=><option key={l.id} value={l.id}>{l.campaign_name} · {l.source}</option>)}</select></label>
        <CampaignScheduleField />
        <label className="marketing-form-wide">Campaign copy<textarea name="message_copy" required minLength={1} maxLength={5000} rows={5} placeholder="Write the message the customer will see."/></label>
        <label className="marketing-form-wide">Audience notes (optional)<textarea name="audience_notes" maxLength={1000} rows={2} placeholder="Who is this message intended for? Do not include sensitive customer lists."/></label>
        <button className="primary-button" type="submit">Save campaign draft</button>
      </form>:null}
      <div className="marketing-campaign-list">
        {campaigns.map(campaign=><article className="marketing-campaign-row" key={campaign.id}>
          <div><strong>{campaign.campaign_name}</strong><small>{storeNames.get(campaign.store_id)??'Store'} · {campaign.channel} · {campaign.status}</small>
            <p>{campaign.message_copy}</p>{campaign.audience_notes?<small>Audience: {campaign.audience_notes}</small>:null}{campaign.scheduled_at?<small>Planned share: {new Date(campaign.scheduled_at).toLocaleString()}</small>:null}
          </div>
          {campaign.status==='draft'&&canManage?<form action={approveMarketingCampaignAction}>
            <input type="hidden" name="campaign_id" value={campaign.id}/><button className="primary-button" type="submit">Approve for sharing</button>
          </form>:null}
          {(campaign.status==='draft'||campaign.status==='approved')&&canManage?<form action={archiveMarketingCampaignAction}>
            <input type="hidden" name="campaign_id" value={campaign.id}/><button className="secondary-button" type="submit">Archive</button>
          </form>:null}
          {campaign.share_link_id?links.filter(l=>l.id===campaign.share_link_id).map(link=>{
            const url=new URL('/go/'+encodeURIComponent(link.token),siteUrl).toString();
            return <ShareActions key={link.id} url={url} title={campaign.campaign_name}/>;
          }):null}
        </article>)}
        {!campaigns.length?<p className="muted">No campaign drafts saved yet.</p>:null}
      </div>
    </section>

    <section className="marketing-panel">
      <p className="eyebrow">CUSTOMER TRUST</p><h2>Verified-purchase reviews</h2>
      <p className="muted">Reviews are accepted only when a payment is verified and a shipment is confirmed delivered. Approval is required before public display.</p>
      {reviews.map(review=><article className="marketing-review-row" key={review.id}>
        <div><strong>{productNames.get(review.product_id)??'Product'} · {'★'.repeat(review.rating)}{'☆'.repeat(5-review.rating)}</strong>
          {review.title?<h3>{review.title}</h3>:null}<p>{review.body}</p><small>{new Date(review.created_at).toLocaleDateString()}</small>
        </div>
        {canManage?<div className="marketing-review-actions">
          <form action={setMarketingReviewModerationAction}><input type="hidden" name="review_id" value={review.id}/><input type="hidden" name="moderation_status" value="approved"/><button className="primary-button" type="submit">Approve</button></form>
          <form action={setMarketingReviewModerationAction}><input type="hidden" name="review_id" value={review.id}/><input type="hidden" name="moderation_status" value="rejected"/><button className="secondary-button" type="submit">Reject</button></form>
        </div>:null}
      </article>)}
      {!reviews.length?<p className="muted">No reviews waiting for moderation.</p>:null}
    </section>
  </div>;
}
