import { createHmac,randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { createCommercePaymentService } from '@/lib/payments/service';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function POST(request:Request){
  let body:unknown;
  try{body=await request.json();}catch{return NextResponse.json({error:'Invalid referral request.'},{status:400});}
  if(!body||typeof body!=='object'||Array.isArray(body))return NextResponse.json({error:'Invalid referral request.'},{status:400});
  const token=(body as Record<string,unknown>).public_token;
  if(typeof token!=='string'||!/^[a-f0-9]{32}$/.test(token)){
    return NextResponse.json({error:'Invalid order reference.'},{status:400});
  }
  const secret=process.env.COMMERCE_GROWTH_IDENTITY_HMAC_SECRET
    ||process.env.COMMERCE_SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!secret)return NextResponse.json({error:'Referral codes are not configured.'},{status:503});
  try{
    const admin=createCommerceAdminClient();
    const {data:order,error:orderError}=await admin.from('commerce_orders')
      .select('id,workspace_id,customer_id,payment_status')
      .eq('public_token',token).maybeSingle();
    if(orderError||!order||order.payment_status!=='paid'||!order.customer_id){
      return NextResponse.json({error:'A referral code is available after your paid order is delivered.'},{status:403});
    }
    const {data:customer,error:customerError}=await admin.from('commerce_customers')
      .select('email,phone').eq('id',order.customer_id).eq('workspace_id',order.workspace_id).maybeSingle();
    if(customerError||!customer)return NextResponse.json({error:'Customer record is unavailable.'},{status:404});
    const emailHash=customer.email
      ?createHmac('sha256',secret).update('commerce-growth-email:'+customer.email.trim().toLowerCase()).digest('hex'):null;
    const phoneHash=customer.phone
      ?createHmac('sha256',secret).update('commerce-growth-phone:'+customer.phone.replace(/[^\d+]/g,'')).digest('hex'):null;
    const code=randomBytes(6).toString('hex').toUpperCase();
    const service=createCommercePaymentService();
    const {data,error}=await service.rpc('create_commerce_referral_code_for_customer',{
      p_public_token:token,p_code:code,p_email_hash:emailHash,p_phone_hash:phoneHash
    });
    if(error||!data||data.ok!==true){
      return NextResponse.json({error:data?.error==='order_not_eligible'
        ?'Your order must be delivered before a referral code can be issued.'
        :'A referral code is not available yet.'},{status:409});
    }
    return NextResponse.json({ok:true,code:data.code},{headers:{'Cache-Control':'no-store'}});
  }catch{
    return NextResponse.json({error:'Referral code service is temporarily unavailable.'},{status:503});
  }
}
