import { NextResponse } from 'next/server';
import { getMerchantContext } from '@/lib/merchant';
import { createCommerceAdminClient } from '@/lib/supabase/admin';

export const runtime='nodejs';
export const dynamic='force-dynamic';

function isRecord(value:unknown):value is Record<string,unknown>{
  return typeof value==='object'&&value!==null&&!Array.isArray(value);
}

export async function POST(request:Request){
  let body:unknown;
  try{body=await request.json();}catch{return NextResponse.json({error:'Invalid campaign request.'},{status:400});}
  if(!isRecord(body)
    ||typeof body.store_id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.store_id)
    ||typeof body.channel!=='string'||!['whatsapp','instagram','facebook','tiktok','creator','email','sms','offline','other'].includes(body.channel)
    ||typeof body.goal!=='string'||body.goal.trim().length<5||body.goal.length>500
    ||(body.product_id!==undefined&&body.product_id!==null&&(typeof body.product_id!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.product_id)))
    ||(body.tone!==undefined&&typeof body.tone!=='string')){
    return NextResponse.json({error:'Provide a store, channel and clear campaign goal.'},{status:400});
  }

  let context;
  try{context=await getMerchantContext();}catch{
    return NextResponse.json({error:'Sign in to use the campaign assistant.'},{status:401});
  }
  if(!['owner','admin','manager'].includes(context.role)){
    return NextResponse.json({error:'Your role cannot create campaign drafts.'},{status:403});
  }
  const apiKey=process.env.GROQ_API_KEY;
  const model=process.env.GROQ_MODEL;
  if(!apiKey||!model){
    return NextResponse.json({error:'Campaign AI is not configured. Set GROQ_API_KEY and GROQ_MODEL in the Preview environment.'},{status:503});
  }

  try{
    const admin=createCommerceAdminClient();
    const {data:store,error:storeError}=await admin.from('commerce_stores')
      .select('id,name,slug,status').eq('id',body.store_id).eq('workspace_id',context.workspace.id).maybeSingle();
    if(storeError||!store||store.status!=='active'){
      return NextResponse.json({error:'Choose an active store in your current workspace.'},{status:404});
    }

    let productFacts:Record<string,unknown>|null=null;
    if(typeof body.product_id==='string'){
      const {data:product,error:productError}=await admin.from('commerce_products')
        .select('id,title,description,category,status').eq('id',body.product_id)
        .eq('workspace_id',context.workspace.id).maybeSingle();
      if(productError||!product||product.status!=='active'){
        return NextResponse.json({error:'The selected product is not available in this workspace.'},{status:404});
      }
      productFacts={title:product.title,description:product.description,category:product.category};
    }

    const systemPrompt=[
      'You write concise marketing drafts for a Nigerian small business.',
      'Return only the customer-facing campaign copy, with a short headline and message.',
      'Do not claim discounts, stock levels, delivery times, guarantees, reviews or product features unless explicitly included in the supplied facts.',
      'Do not invent prices, scarcity, endorsements or regulatory claims.',
      'Do not include private customer data, ask for payment in a personal account, or encourage off-platform sharing of payment secrets.',
      'Use the requested channel and tone. Use clear plain language and a respectful call to action.',
      'This is a draft only. Do not claim that it has been sent, scheduled or published.'
    ].join(' ');

    const response=await fetch('https://api.groq.com/openai/v1/chat/completions',{
      method:'POST',
      headers:{'Authorization':'Bearer '+apiKey,'Content-Type':'application/json'},
      cache:'no-store',
      signal:AbortSignal.timeout(20000),
      body:JSON.stringify({
        model,
        temperature:0.6,
        max_tokens:500,
        messages:[
          {role:'system',content:systemPrompt},
          {role:'user',content:JSON.stringify({
            store_name:store.name,
            channel:body.channel,
            campaign_goal:body.goal.trim(),
            tone:typeof body.tone==='string'?body.tone.slice(0,60):'friendly and professional',
            verified_product_facts:productFacts
          })}
        ]
      })
    });
    const payload:unknown=await response.json().catch(()=>null);
    if(!response.ok||!isRecord(payload)){
      return NextResponse.json({error:'The campaign assistant is temporarily unavailable.'},{status:502});
    }
    const choices=Array.isArray(payload.choices)?payload.choices:[];
    const first=choices[0];
    const message=isRecord(first)&&isRecord(first.message)?first.message:null;
    const draft=message&&typeof message.content==='string'?message.content.trim():'';
    if(!draft||draft.length>5000){
      return NextResponse.json({error:'The campaign assistant did not return usable copy. Please retry.'},{status:502});
    }
    return NextResponse.json({draft,model,disclaimer:'Draft only. Review all claims and approve it in the merchant dashboard before sharing.'});
  }catch{
    return NextResponse.json({error:'The campaign assistant timed out or could not connect. Please retry.'},{status:503});
  }
}
