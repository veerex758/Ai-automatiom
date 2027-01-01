import { NextResponse } from 'next/server';
import { createCommercePaymentService } from '@/lib/payments/service';

export const runtime='nodejs';
export const dynamic='force-dynamic';

type Props={params:Promise<{code:string}>};

export async function GET(request:Request,{params}:Props){
  const {code:rawCode}=await params;
  const code=rawCode.toUpperCase();
  if(!/^[A-Z0-9]{6,16}$/.test(code))return new NextResponse('Referral link unavailable.',{status:404});
  try{
    const supabase=createCommercePaymentService();
    const {data:referral,error}=await supabase.from('commerce_referral_codes')
      .select('workspace_id,store_id,status').eq('code',code).eq('status','active').maybeSingle();
    if(error||!referral)return new NextResponse('Referral link unavailable.',{status:404});
    const {data:workspace,error:workspaceError}=await supabase.from('commerce_workspaces')
      .select('slug').eq('id',referral.workspace_id).maybeSingle();
    if(workspaceError||!workspace)return new NextResponse('Referral link unavailable.',{status:404});
    const origin=new URL(request.url).origin;
    if(referral.store_id){
      const {data:store,error:storeError}=await supabase.from('commerce_stores')
        .select('slug,status').eq('id',referral.store_id).eq('workspace_id',referral.workspace_id).maybeSingle();
      if(storeError||!store||store.status!=='active')return new NextResponse('Referral store unavailable.',{status:404});
      const destination=new URL('/s/'+encodeURIComponent(workspace.slug)+'/'+encodeURIComponent(store.slug),origin);
      destination.searchParams.set('referral_code',code);
      return NextResponse.redirect(destination,303);
    }
    const destination=new URL('/discover',origin);
    destination.searchParams.set('referral_code',code);
    return NextResponse.redirect(destination,303);
  }catch{
    return new NextResponse('Referral link is temporarily unavailable.',{status:503});
  }
}
