import { createHmac } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createCommercePaymentService } from '@/lib/payments/service';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function POST(request:Request){
  let body:unknown;
  try{body=await request.json();}catch{return NextResponse.json({error:'Invalid cart request.'},{status:400});}
  if(!body||typeof body!=='object'||Array.isArray(body))return NextResponse.json({error:'Invalid cart request.'},{status:400});
  const record=body as Record<string,unknown>;
  const workspaceSlug=typeof record.workspace_slug==='string'?record.workspace_slug.trim().toLowerCase():'';
  const storeSlug=typeof record.store_slug==='string'?record.store_slug.trim().toLowerCase():'';
  const sessionId=typeof record.session_id==='string'?record.session_id.toLowerCase():'';
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(workspaceSlug)
    ||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(storeSlug)
    ||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(sessionId)){
    return NextResponse.json({error:'Invalid saved-cart reference.'},{status:400});
  }
  const secret=process.env.COMMERCE_GROWTH_IDENTITY_HMAC_SECRET
    ||process.env.COMMERCE_SUPABASE_SECRET_KEY||process.env.SUPABASE_SERVICE_ROLE_KEY;
  if(!secret)return NextResponse.json({error:'Cart recovery is not configured.'},{status:503});
  const sessionHash=createHmac('sha256',secret)
    .update('commerce-growth-session:'+workspaceSlug+':'+storeSlug+':'+sessionId).digest('hex');
  try{
    const supabase=createCommercePaymentService();
    const {data,error}=await supabase.rpc('cancel_commerce_growth_cart_session',{
      p_cart_session_id:record.cart_session_id,
      p_session_hash:sessionHash
    });
    if(error||data!==true)return NextResponse.json({ok:true,cancelled:false},{headers:{'Cache-Control':'no-store'}});
    return NextResponse.json({ok:true,cancelled:true},{headers:{'Cache-Control':'no-store'}});
  }catch{return NextResponse.json({error:'Cart cancellation is temporarily unavailable.'},{status:503});}
}
