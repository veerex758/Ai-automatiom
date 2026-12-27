import { createHmac,randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { normalizeNigerianPhoneForTermii } from '@/lib/logistics/handoff-otp';
import { getTermiiAcceptedMessageId } from '@/lib/logistics/termii-sms';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { getCommerceSiteUrl } from '@/lib/site-url';

export const runtime='nodejs';
export const dynamic='force-dynamic';

type Job={id:string;workspace_id:string;cart_session_id:string;customer_id:string;store_id:string;channel:'email'|'sms';attempts:number;order_id:string|null};
type Cart={session_hash:string;expires_at:string;status:string};
type Customer={full_name:string|null;email:string|null;phone:string|null};
type Store={name:string};

function providerConfig(){
  const termiiKey=process.env.TERMII_API_KEY;
  const termiiSender=process.env.TERMII_SENDER_ID;
  const termiiBase=process.env.TERMII_BASE_URL;
  const resendKey=process.env.RESEND_API_KEY;
  const resendFrom=process.env.RESEND_FROM_EMAIL;
  const termii=Boolean(termiiKey&&termiiSender&&termiiBase&&/^[A-Za-z0-9 _-]{3,11}$/.test(termiiSender));
  let termiiEndpoint:string|null=null;
  try{
    if(termiiBase){
      const url=new URL(termiiBase);
      if(url.protocol==='https:'&&!url.username&&!url.password&&!url.search&&!url.hash)
        termiiEndpoint=new URL('/api/sms/send',url).toString();
    }
  }catch{/* invalid provider URL */}
  return {
    termii:Boolean(termii&&termiiEndpoint),termiiKey,termiiSender,termiiEndpoint,
    email:Boolean(resendKey&&resendFrom&&/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(resendFrom)),
    resendKey,resendFrom
  };
}

function escapeHtml(value:string){
  return value.replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]??char));
}

async function sendSms(config:ReturnType<typeof providerConfig>,phone:string,message:string){
  if(!config.termii||!config.termiiKey||!config.termiiSender||!config.termiiEndpoint)throw new Error('provider_unconfigured');
  const response=await fetch(config.termiiEndpoint,{
    method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',redirect:'error',
    signal:AbortSignal.timeout(12000),
    body:JSON.stringify({api_key:config.termiiKey,to:phone,from:config.termiiSender,sms:message,type:'plain',channel:'dnd'})
  });
  const payload:unknown=await response.json().catch(()=>null);
  const id=getTermiiAcceptedMessageId(response.ok,payload);
  if(!id)throw new Error('termii_rejected');
  return id;
}

async function sendEmail(config:ReturnType<typeof providerConfig>,to:string,storeName:string,recoveryUrl:string,unsubscribeUrl:string){
  if(!config.email||!config.resendKey||!config.resendFrom)throw new Error('provider_unconfigured');
  const subject='Your cart is waiting at '+storeName;
  const safeStore=escapeHtml(storeName);
  const safeRecovery=escapeHtml(recoveryUrl);
  const safeUnsubscribe=escapeHtml(unsubscribeUrl);
  const html='<p>Hello,</p><p>You saved items at <strong>'+safeStore+'</strong>. Your cart is still available for a limited time.</p><p><a href="'+safeRecovery+'">Return to your cart</a></p><p><small>This is one reminder because you opted in. <a href="'+safeUnsubscribe+'">Unsubscribe from cart reminders</a>.</small></p>';
  const response=await fetch('https://api.resend.com/emails',{
    method:'POST',
    headers:{Authorization:'Bearer '+config.resendKey,'Content-Type':'application/json'},
    cache:'no-store',redirect:'error',signal:AbortSignal.timeout(15000),
    body:JSON.stringify({from:config.resendFrom,to:[to],subject,html,text:'Hello. You saved items at '+storeName+'. Return to your cart: '+recoveryUrl+'\n\nUnsubscribe: '+unsubscribeUrl,
      headers:{'List-Unsubscribe':'<'+unsubscribeUrl+'>','List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}})
  });
  const payload:unknown=await response.json().catch(()=>null);
  if(!response.ok||!payload||typeof payload!=='object'||Array.isArray(payload)
    ||typeof (payload as Record<string,unknown>).id!=='string')throw new Error('resend_rejected');
  return String((payload as Record<string,unknown>).id);
}

export async function GET(request:Request){
  const secret=process.env.CRON_SECRET;
  if(!secret||request.headers.get('authorization')!=='Bearer '+secret){
    return NextResponse.json({error:'Unauthorized.'},{status:401,headers:{'Cache-Control':'no-store'}});
  }
  const config=providerConfig();
  if(!config.termii&&!config.email){
    return NextResponse.json({
      ok:true,provider_configured:false,claimed:0,sent:0,
      message:'Configure Termii or Resend with an approved sender. Recovery jobs remain queued.'
    },{headers:{'Cache-Control':'no-store'}});
  }
  const identitySecret=process.env.COMMERCE_GROWTH_IDENTITY_HMAC_SECRET
    ||process.env.COMMERCE_SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!identitySecret)return NextResponse.json({error:'Growth recovery is not configured.'},{status:503});

  const admin=createCommerceAdminClient();
  const workerId='growth-recovery-'+randomUUID();
  let claimed=0,sent=0,retried=0,deadLettered=0,suppressed=0;
  for(const channel of ['email','sms'] as const){
    if((channel==='email'&&!config.email)||(channel==='sms'&&!config.termii))continue;
    const {data,error}=await admin.rpc('claim_commerce_growth_recovery_jobs',{
      p_worker_id:workerId,p_channel:channel,p_batch_size:5
    });
    if(error)return NextResponse.json({error:'Recovery jobs could not be claimed.'},{status:503});
    const jobs=Array.isArray(data)?data as Job[]:[];
    claimed+=jobs.length;
    for(const job of jobs){
      try{
        const [{data:cart,error:cartError},{data:customer,error:customerError},{data:store,error:storeError},{data:preferences,error:preferencesError}]=await Promise.all([
          admin.from('commerce_growth_cart_sessions').select('session_hash,expires_at,status').eq('id',job.cart_session_id).eq('workspace_id',job.workspace_id).maybeSingle(),
          admin.from('commerce_customers').select('full_name,email,phone').eq('id',job.customer_id).eq('workspace_id',job.workspace_id).maybeSingle(),
          admin.from('commerce_stores').select('name').eq('id',job.store_id).eq('workspace_id',job.workspace_id).eq('status','active').maybeSingle(),
          admin.from('commerce_growth_customer_preferences').select('email_opt_in,sms_opt_in').eq('customer_id',job.customer_id).eq('workspace_id',job.workspace_id).maybeSingle()
        ]);
        if(cartError||customerError||storeError||preferencesError||!cart||!customer||!store||!preferences
          ||['converted','cancelled','expired'].includes(cart.status)||new Date(cart.expires_at).getTime()<=Date.now()){
          const {error:cancelError}=await admin.from('commerce_growth_recovery_jobs')
            .update({status:'cancelled',lease_owner:null,lease_expires_at:null,updated_at:new Date().toISOString()})
            .eq('id',job.id).eq('status','processing').eq('lease_owner',workerId);
          if(cancelError)throw new Error('recovery_cancel_failed');
          suppressed++;
          continue;
        }
        const optedIn=channel==='email'?preferences.email_opt_in===true:preferences.sms_opt_in===true;
        const recipient=channel==='email'?customer.email:customer.phone;
        if(!optedIn||!recipient){
          const reason=!optedIn?'customer_opted_out':'invalid_contact';
          const {data:ok,error:suppressionError}=await admin.rpc('suppress_commerce_growth_recovery_job',{
            p_id:job.id,p_worker_id:workerId,p_reason:reason
          });
          if(suppressionError||ok!==true)throw new Error('recovery_suppression_failed');
          suppressed++;
          continue;
        }
        const recoveryToken=createHmac('sha256',identitySecret)
          .update('commerce-growth-recovery:'+cart.session_hash).digest('hex');
        const origin=getCommerceSiteUrl();
        const recoveryUrl=new URL('/recover/'+recoveryToken,origin).toString();
        const unsubscribeUrl=new URL('/api/growth/cart-sessions/preferences',origin);
        unsubscribeUrl.searchParams.set('token',recoveryToken);
        unsubscribeUrl.searchParams.set('channel',channel);
        const providerMessageId=channel==='email'
          ?await sendEmail(config,recipient,store.name,recoveryUrl,unsubscribeUrl.toString())
          :await sendSms(config,normalizeNigerianPhoneForTermii(recipient),
            'You saved a cart at '+store.name+'. Return here: '+recoveryUrl+' To stop reminders: '+unsubscribeUrl.toString());
        const {data:complete,error:completeError}=await admin.rpc('complete_commerce_growth_recovery_job',{
          p_id:job.id,p_worker_id:workerId,p_provider:channel==='email'?'resend':'termii',p_provider_message_id:providerMessageId
        });
        if(completeError||complete!==true)throw new Error('recovery_completion_failed');
        sent++;
      }catch(error){
        const code=error instanceof Error&&/^[a-z0-9_]{1,64}$/.test(error.message)?error.message:'provider_error';
        const {data:state,error:failError}=await admin.rpc('fail_commerce_growth_recovery_job',{
          p_id:job.id,p_worker_id:workerId,p_error_code:code
        });
        if(failError){retried++;continue;}
        if(state==='dead_letter')deadLettered++;
        else retried++;
      }
    }
  }
  return NextResponse.json({ok:true,provider_configured:true,claimed,sent,retried,dead_lettered:deadLettered,suppressed},
    {headers:{'Cache-Control':'no-store'}});
}
