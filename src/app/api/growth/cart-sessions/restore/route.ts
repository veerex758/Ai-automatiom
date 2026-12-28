import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createCommercePaymentService } from '@/lib/payments/service';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function GET(request:Request){
  const token=new URL(request.url).searchParams.get('token')??'';
  if(!/^[a-f0-9]{64}$/.test(token))return NextResponse.json({error:'Recovery link is invalid.'},{status:400});
  try{
    const supabase=createCommercePaymentService();
    const {data,error}=await supabase.rpc('resolve_commerce_growth_cart_recovery',{
      p_recovery_token_hash:createHash('sha256').update(token).digest('hex')
    });
    if(error||!data||data.ok!==true||data.kind!=='cart'||!Array.isArray(data.items)){
      return NextResponse.json({error:'This cart can no longer be recovered.'},{status:410,headers:{'Cache-Control':'no-store'}});
    }
    return NextResponse.json({
      cart_session_id:data.cart_session_id,
      recovery_token:token,
      items:data.items.map((item:Record<string,unknown>)=>({
        variant_id:item.variant_id,quantity:item.quantity
      })),
      recovered:true
    },{headers:{'Cache-Control':'no-store','Vary':'Cookie'}});
  }catch{
    return NextResponse.json({error:'Cart recovery is temporarily unavailable.'},{status:503});
  }
}
