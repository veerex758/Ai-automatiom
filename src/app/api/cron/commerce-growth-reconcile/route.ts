import { NextResponse } from 'next/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';

export const runtime='nodejs';
export const dynamic='force-dynamic';

export async function GET(request:Request){
  const secret=process.env.CRON_SECRET;
  if(!secret||request.headers.get('authorization')!=='Bearer '+secret){
    return NextResponse.json({error:'Unauthorized.'},{status:401,headers:{'Cache-Control':'no-store'}});
  }
  try{
    const admin=createCommerceAdminClient();
    const {data,error}=await admin.rpc('reconcile_commerce_growth_ledgers',{p_workspace_id:null});
    if(error||!data){
      return NextResponse.json({error:'Growth ledger reconciliation failed.'},{status:503,headers:{'Cache-Control':'no-store'}});
    }
    return NextResponse.json({ok:true,...data},{headers:{'Cache-Control':'no-store'}});
  }catch{
    return NextResponse.json({error:'Growth ledger reconciliation is temporarily unavailable.'},{status:503,headers:{'Cache-Control':'no-store'}});
  }
}
