import { createHash,createHmac } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createCommercePaymentService } from '@/lib/payments/service';

export const runtime='nodejs';
export const dynamic='force-dynamic';

function isRecord(value:unknown):value is Record<string,unknown>{
  return typeof value==='object'&&value!==null&&!Array.isArray(value);
}
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request:Request){
  let body:unknown;
  try{body=await request.json();}catch{return NextResponse.json({error:'Invalid saved-cart request.'},{status:400});}
  if(!isRecord(body)||typeof body.workspace_slug!=='string'||typeof body.store_slug!=='string'
    ||typeof body.session_id!=='string'||!UUID.test(body.session_id)
    ||!isRecord(body.customer)||typeof body.customer.name!=='string'
    ||typeof body.customer.email!=='string'||typeof body.customer.phone!=='string'
    ||!Array.isArray(body.items)||body.items.length<1||body.items.length>20
    ||typeof body.email_opt_in!=='boolean'||typeof body.sms_opt_in!=='boolean'
    ||(!body.email_opt_in&&!body.sms_opt_in)){
    return NextResponse.json({error:'Choose at least one reminder channel and provide valid contact details.'},{status:400});
  }
  const workspaceSlug=body.workspace_slug.trim().toLowerCase();
  const storeSlug=body.store_slug.trim().toLowerCase();
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(workspaceSlug)||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(storeSlug)){
    return NextResponse.json({error:'Invalid store destination.'},{status:400});
  }

  const name=body.customer.name.trim().slice(0,160);
  const email=body.customer.email.trim().toLowerCase();
  const phone=body.customer.phone.trim();
  if(name.length<2||name.length>160
    ||(body.email_opt_in&&(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254))
    ||(body.sms_opt_in&&(phone.length<7||phone.length>40))){
    return NextResponse.json({error:'Check the contact details for the reminder channel you selected.'},{status:400});
  }

  const items:Array<{variant_id:string;quantity:number}>=[];
  for(const item of body.items){
    if(!isRecord(item)||typeof item.variant_id!=='string'||!UUID.test(item.variant_id)
      ||!Number.isInteger(item.quantity)||Number(item.quantity)<1||Number(item.quantity)>100){
      return NextResponse.json({error:'The saved cart contains an invalid item.'},{status:400});
    }
    items.push({variant_id:item.variant_id,quantity:Number(item.quantity)});
  }

  const secret=process.env.COMMERCE_GROWTH_IDENTITY_HMAC_SECRET
    ||process.env.COMMERCE_SUPABASE_SECRET_KEY
    ||process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!secret)return NextResponse.json({error:'Cart recovery is not configured.'},{status:503});

  const sessionHash=createHmac('sha256',secret)
    .update('commerce-growth-session:'+workspaceSlug+':'+storeSlug+':'+body.session_id.toLowerCase()).digest('hex');
  const token=createHmac('sha256',secret).update('commerce-growth-recovery:'+sessionHash).digest('hex');
  const tokenHash=createHash('sha256').update(token).digest('hex');
  const emailHash=body.email_opt_in
    ?createHmac('sha256',secret).update('commerce-growth-email:'+email).digest('hex'):null;
  const phoneHash=body.sms_opt_in
    ?createHmac('sha256',secret).update('commerce-growth-phone:'+phone.replace(/[^\d+]/g,'')).digest('hex'):null;

  try{
    const supabase=createCommercePaymentService();
    const {data,error}=await supabase.rpc('save_commerce_growth_cart_session',{
      p_workspace_slug:workspaceSlug,p_store_slug:storeSlug,p_session_hash:sessionHash,
      p_recovery_token_hash:tokenHash,p_customer_name:name,p_email:body.email_opt_in?email:null,
      p_email_hash:emailHash,p_phone:body.sms_opt_in?phone:null,p_phone_hash:phoneHash,
      p_items:items,p_email_opt_in:body.email_opt_in,p_sms_opt_in:body.sms_opt_in
    });
    if(error||!data||data.ok!==true){
      const errorCode=isRecord(data)&&typeof data.error==='string'?data.error:'save_failed';
      return NextResponse.json({error:errorCode==='cart_items_unavailable'
        ?'One or more items are no longer available. Refresh your cart and try again.'
        :errorCode==='contact_identity_conflict'
          ?'These contact details match conflicting customer profiles. Contact the store for help.'
          :'Your cart could not be saved. Please retry.'},{status:422});
    }
    return NextResponse.json({
      ok:true,
      cart_session_id:data.cart_session_id,
      recovery_token:token,
      recovery_enabled:data.recovery_enabled===true,
      recovery_scheduled_at:data.recovery_scheduled_at??null,
      message:data.recovery_enabled===true
        ?'Your cart is saved. The store may send one reminder through the channel(s) you selected.'
        :'Your cart is saved. Automated reminders are currently disabled for this store.'
    },{headers:{'Cache-Control':'no-store'}});
  }catch{
    return NextResponse.json({error:'Cart saving is temporarily unavailable.'},{status:503});
  }
}
