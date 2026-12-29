import { NextResponse } from 'next/server';
import { createCommercePaymentService } from '@/lib/payments/service';
import { getCommerceSiteUrl } from '@/lib/site-url';

export const runtime='nodejs';
export const dynamic='force-dynamic';

type Props={params:Promise<{workspaceSlug:string;storeSlug:string}>};
type FeedRow={
  store_name:string;store_slug:string;workspace_name:string;workspace_slug:string;
  product_id:string;variant_id:string;product_slug:string;product_title:string;variant_title:string;
  description:string;category:string;image_path:string|null;sku:string|null;price_minor:number;currency:string;
};
function xml(value:unknown){
  return String(value??'').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,'')
    .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/"/g,'&quot;').replace(/'/g,'&apos;');
}
function plainText(value:string){
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi,' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi,' ')
    .replace(/<[^>]*>/g,' ')
    .replace(/&nbsp;|&#160;/gi,' ')
    .replace(/&amp;/gi,'&')
    .replace(/&lt;/gi,'<')
    .replace(/&gt;/gi,'>')
    .replace(/&quot;/gi,'"')
    .replace(/&apos;|&#39;/gi,"'")
    .replace(/\s+/g,' ')
    .trim()
    .slice(0,5000);
}
function money(minor:number,currency:string){
  return (minor/100).toFixed(2)+' '+currency;
}

export async function GET(_request:Request,{params}:Props){
  const {workspaceSlug,storeSlug}=await params;
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(workspaceSlug)||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(storeSlug)){
    return new NextResponse('Not found.',{status:404});
  }
  try{
    const supabase=createCommercePaymentService();
    const {data:workspace,error:workspaceError}=await supabase.from('commerce_workspaces')
      .select('id').eq('slug',workspaceSlug).maybeSingle();
    if(workspaceError||!workspace)return new NextResponse('Product feed is unavailable.',{status:404});
    const [{data:settings,error:settingsError},{data:rows,error:feedError}]=await Promise.all([
      supabase.from('commerce_growth_program_settings')
        .select('google_feed_enabled,google_feed_country,google_feed_currency')
        .eq('workspace_id',workspace.id).maybeSingle(),
      supabase.rpc('get_commerce_google_feed_records',{p_workspace_slug:workspaceSlug,p_store_slug:storeSlug})
    ]);
    if(settingsError||feedError)return new NextResponse('Product feed is temporarily unavailable.',{status:503});
    if(!settings||settings.google_feed_enabled!==true)return new NextResponse('This product feed is not enabled.',{status:404});
    // V1 feed pricing currently supports the Nigerian Naira's two-decimal minor units.
    // Other country/currency combinations remain disabled pending their tax and money rules.
    if(settings.google_feed_country!=='NG'||settings.google_feed_currency!=='NGN'){
      return new NextResponse('This feed currently supports Nigeria (NG) and NGN only.',{status:409});
    }
    const items=(Array.isArray(rows)?rows as FeedRow[]:[]).filter(row=>Boolean(row.image_path)&&row.currency==='NGN');
    const siteUrl=getCommerceSiteUrl();
    const storeUrl=new URL('/s/'+encodeURIComponent(workspaceSlug)+'/'+encodeURIComponent(storeSlug),siteUrl).toString();
    const channelTitle=xml(items[0]?.store_name??storeSlug);
    const entries=items.map(row=>{
      const title=row.variant_title&&row.variant_title!=='Default'&&row.variant_title!==row.product_title
        ?row.product_title+' - '+row.variant_title:row.product_title;
      const description=plainText(row.description||row.product_title);
      const productUrl=new URL('/p/'+encodeURIComponent(workspaceSlug)+'/'+encodeURIComponent(storeSlug)+'/'+encodeURIComponent(row.product_slug),siteUrl).toString();
      const imageUrl=new URL('/api/storefront/media/'+encodeURIComponent(workspaceSlug)+'/'+encodeURIComponent(storeSlug)+'/'+encodeURIComponent(row.product_id),siteUrl).toString();
      return [
        '<item>',
        '<g:id>'+xml(row.variant_id)+'</g:id>',
        '<g:item_group_id>'+xml(row.product_id)+'</g:item_group_id>',
        '<g:title>'+xml(title)+'</g:title>',
        '<g:description>'+xml(description)+'</g:description>',
        '<g:link>'+xml(productUrl)+'</g:link>',
        '<g:image_link>'+xml(imageUrl)+'</g:image_link>',
        '<g:availability>in_stock</g:availability>',
        '<g:price>'+xml(money(Number(row.price_minor),row.currency))+'</g:price>',
        row.category?'<g:product_type>'+xml(row.category)+'</g:product_type>':'',
        row.sku?'<g:mpn>'+xml(row.sku)+'</g:mpn>':'',
        '</item>'
      ].join('');
    }).join('');
    const body='<?xml version="1.0" encoding="UTF-8"?>'
      +'<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0"><channel>'
      +'<title>'+channelTitle+'</title><link>'+xml(storeUrl)+'</link>'
      +'<description>Available products from '+channelTitle+'</description>'
      +entries+'</channel></rss>';
    return new NextResponse(body,{
      headers:{
        'Content-Type':'application/xml; charset=utf-8',
        'Cache-Control':'public, s-maxage=900, stale-while-revalidate=3600',
        'X-Commerce-Feed-Items':String(items.length)
      }
    });
  }catch{
    return new NextResponse('Product feed is temporarily unavailable.',{status:503});
  }
}
