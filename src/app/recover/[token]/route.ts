import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createCommercePaymentService } from '@/lib/payments/service';

export const runtime='nodejs';
export const dynamic='force-dynamic';

type Props={params:Promise<{token:string}>};

export async function GET(request:Request,{params}:Props){
  const {token}=await params;
  if(!/^[a-f0-9]{64}$/.test(token))return new NextResponse('This recovery link is invalid or expired.',{status:404});
  try{
    const supabase=createCommercePaymentService();
    const tokenHash=createHash('sha256').update(token).digest('hex');
    const {data,error}=await supabase.rpc('resolve_commerce_growth_cart_recovery',{p_recovery_token_hash:tokenHash});
    if(error||!data||data.ok!==true)return new NextResponse('This recovery link is unavailable or has expired.',{status:410});
    const origin=new URL(request.url).origin;
    if(data.kind==='payment'&&typeof data.public_token==='string'){
      return NextResponse.redirect(new URL('/order-status/'+encodeURIComponent(data.public_token),origin),303);
    }
    if(data.kind==='cart'&&typeof data.workspace_slug==='string'&&typeof data.store_slug==='string'){
      const destination=new URL('/s/'+encodeURIComponent(data.workspace_slug)+'/'+encodeURIComponent(data.store_slug),origin);
      destination.searchParams.set('commerce_recover',token);
      return NextResponse.redirect(destination,303);
    }
    return new NextResponse('This recovery link is unavailable.',{status:410});
  }catch{
    return new NextResponse('Cart recovery is temporarily unavailable.',{status:503});
  }
}
