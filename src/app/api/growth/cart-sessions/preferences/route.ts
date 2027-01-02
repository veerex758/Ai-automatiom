import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';
import { createCommercePaymentService } from '@/lib/payments/service';

export const runtime='nodejs';
export const dynamic='force-dynamic';

async function unsubscribe(token:string,channel:string){
  if(!/^[a-f0-9]{64}$/.test(token)||!['email','sms'].includes(channel)){
    return NextResponse.json({error:'Invalid preference request.'},{status:400});
  }
  try{
    const supabase=createCommercePaymentService();
    const {data,error}=await supabase.rpc('revoke_commerce_growth_cart_consent',{
      p_recovery_token_hash:createHash('sha256').update(token).digest('hex'),p_channel:channel
    });
    if(error||data!==true)return NextResponse.json({error:'Preference could not be updated.'},{status:410});
    return NextResponse.json({ok:true,message:'Your reminder preference has been updated.'},{headers:{'Cache-Control':'no-store'}});
  }catch{
    return NextResponse.json({error:'Preference update is temporarily unavailable.'},{status:503});
  }
}

export async function GET(request:Request){
  const url=new URL(request.url);
  return unsubscribe(url.searchParams.get('token')??'',url.searchParams.get('channel')??'');
}

export async function POST(request:Request){
  let body:unknown;
  try{body=await request.json();}catch{return NextResponse.json({error:'Invalid preference request.'},{status:400});}
  if(!body||typeof body!=='object'||Array.isArray(body))return NextResponse.json({error:'Invalid request.'},{status:400});
  const record=body as Record<string,unknown>;
  return unsubscribe(typeof record.token==='string'?record.token:'',typeof record.channel==='string'?record.channel:'');
}
