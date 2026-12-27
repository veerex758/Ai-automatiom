import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { normalizeNigerianPhoneForTermii } from '@/lib/logistics/handoff-otp';
import { getTermiiAcceptedMessageId } from '@/lib/logistics/termii-sms';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { getCommerceSiteUrl } from '@/lib/site-url';

export const runtime='nodejs';
export const dynamic='force-dynamic';

type ClaimedNotification={
  id:string; workspace_id:string; order_id:string; shipment_id:string|null;
  notification_type:string; attempts:number;
};

function termiiConfig(){
  const apiKey=process.env.TERMII_API_KEY;
  const senderId=process.env.TERMII_SENDER_ID;
  const base=process.env.TERMII_BASE_URL;
  if(!apiKey||!senderId||!base||!/^[A-Za-z0-9 _-]{3,11}$/.test(senderId))return null;
  try{
    const url=new URL(base);
    if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)return null;
    return {apiKey,senderId,endpoint:new URL('/api/sms/send',url).toString()};
  }catch{return null;}
}

async function sendSms(phone:string,message:string){
  const config=termiiConfig();
  if(!config)throw new Error('provider_unconfigured');
  const response=await fetch(config.endpoint,{
    method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',redirect:'error',
    signal:AbortSignal.timeout(12000),
    body:JSON.stringify({api_key:config.apiKey,to:phone,from:config.senderId,sms:message,type:'plain',channel:'dnd'})
  });
  const payload:unknown=await response.json().catch(()=>null);
  const messageId=getTermiiAcceptedMessageId(response.ok,payload);
  if(!messageId)throw new Error('termii_rejected');
  return messageId;
}

function messageFor(type:string,orderNumber:string,url:string){
  const prefix='Commerce order '+orderNumber+': ';
  const detail:Record<string,string>={
    payment_confirmed:'your payment has been confirmed.',
    shipment_booked:'your delivery booking is confirmed.',
    shipment_picked_up:'your parcel has been picked up.',
    shipment_in_transit:'your parcel is in transit.',
    shipment_out_for_delivery:'your parcel is out for delivery.',
    shipment_delivered:'your parcel has been marked delivered.',
    shipment_exception:'there is an issue with your delivery. Please contact the seller.'
  };
  const text=detail[type];
  if(!text)throw new Error('unsupported_notification_type');
  return prefix+text+' Track your order: '+url;
}

export async function GET(request:Request){
  const secret=process.env.CRON_SECRET;
  if(!secret||request.headers.get('authorization')!=='Bearer '+secret){
    return NextResponse.json({error:'Unauthorized.'},{status:401,headers:{'Cache-Control':'no-store'}});
  }
  if(!termiiConfig()){
    return NextResponse.json({
      ok:true,provider_configured:false,claimed:0,sent:0,
      message:'Termii API key, approved sender ID and base URL are required. Pending notifications remain queued.'
    },{headers:{'Cache-Control':'no-store'}});
  }

  const admin=createCommerceAdminClient();
  const workerId='commerce-notify-'+randomUUID();
  const {data,error}=await admin.rpc('claim_commerce_transactional_notifications',{
    p_worker_id:workerId,p_batch_size:5
  });
  if(error){
    return NextResponse.json({error:'Notification queue could not be claimed.'},{status:503});
  }
  const jobs=Array.isArray(data)?data as ClaimedNotification[]:[];
  let sent=0,retried=0,deadLettered=0,suppressed=0;

  for(const job of jobs){
    try{
      const {data:order,error:orderError}=await admin.from('commerce_orders')
        .select('order_number,public_token,payment_status')
        .eq('id',job.order_id).eq('workspace_id',job.workspace_id).maybeSingle();
      if(orderError||!order||order.payment_status!=='paid')throw new Error('order_unavailable');

      const {data:address,error:addressError}=await admin.from('commerce_order_addresses')
        .select('phone,transactional_sms_opt_in')
        .eq('order_id',job.order_id).eq('workspace_id',job.workspace_id).maybeSingle();
      const suppressionReason = addressError || !address || !address.phone
        ? 'invalid_contact'
        : address.transactional_sms_opt_in !== true ? 'customer_opted_out' : null;
      if (suppressionReason) {
        const {data:suppressedResult,error:suppressionError}=await admin.rpc('suppress_commerce_transactional_notification',{
          p_id:job.id,p_worker_id:workerId,p_reason:suppressionReason
        });
        if (suppressionError || suppressedResult !== true) throw new Error('notification_suppression_failed');
        suppressed++;
        continue;
      }
      if (!address || !address.phone) {
        throw new Error('invalid_contact');
      }
      const phone=normalizeNigerianPhoneForTermii(address.phone);
      const orderUrl=new URL('/order-status/'+encodeURIComponent(order.public_token),getCommerceSiteUrl()).toString();
      const message=messageFor(job.notification_type,order.order_number,orderUrl);
      const providerMessageId=await sendSms(phone,message);
      const {data:completed,error:completeError}=await admin.rpc('complete_commerce_transactional_notification',{
        p_id:job.id,p_worker_id:workerId,p_provider_message_id:providerMessageId
      });
      if(completeError||completed!==true)throw new Error('outbox_completion_failed');
      sent++;
    }catch(error){
      const errorCode=error instanceof Error && /^[a-z0-9_]{1,64}$/.test(error.message)
        ? error.message : 'provider_error';
      const {data:status,error:failError}=await admin.rpc('fail_commerce_transactional_notification',{
        p_id:job.id,p_worker_id:workerId,p_error_code:errorCode
      });
      if(failError){retried++;continue;}
      if(status==='dead_letter')deadLettered++;
      else if(status==='suppressed')suppressed++;
      else retried++;
    }
  }

  return NextResponse.json({
    ok:true,provider_configured:true,claimed:jobs.length,sent,retried,dead_lettered:deadLettered,suppressed
  },{headers:{'Cache-Control':'no-store'}});
}
