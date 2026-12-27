import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createCommercePaymentService } from '@/lib/payments/service';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function POST(request:Request){
  let body:unknown;
  try{body=await request.json();}catch{return NextResponse.json({error:'Invalid cart request.'},{status:400});}
  if(!body||typeof body!=='object'||Array.isArray(body))return NextResponse.json({error:'Invalid cart request.'},{status:400});
  const record=body as Record<string,unknown>;
  const cartId=typeof record.cart_session_id==='string'?record.cart_session_id:'';
  const token=typeof record.recovery_token==='string'?record.recovery_token:'';
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cartId)
    ||!/^[a-f0-9]{64}$/.test(token)){
    return NextResponse.json({error:'Invalid saved-cart reference.'},{status:400});
  }
  try{
    const supabase=createCommercePaymentService();
    const {data,error}=await supabase.rpc('cancel_commerce_growth_cart_session_by_token',{
      p_cart_session_id:cartId,p_recovery_token_hash:createHash('sha256').update(token).digest('hex')
    });
    if(error||data!==true)return NextResponse.json({ok:true,cancelled:false},{headers:{'Cache-Control':'no-store'}});
    return NextResponse.json({ok:true,cancelled:true},{headers:{'Cache-Control':'no-store'}});
  }catch{return NextResponse.json({error:'Cart cancellation is temporarily unavailable.'},{status:503});}
}
