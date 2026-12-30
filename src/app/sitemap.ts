import { getCommerceSupabaseAdminSecret } from '@/lib/supabase/admin-config';
import type { MetadataRoute } from 'next';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { getStorefrontTheme } from '@/lib/storefront-theme';
import { getCommerceSiteUrl } from '@/lib/site-url';

type StoreRow = { id:string; name:string; slug:string; workspace_id:string; discovery_enabled:boolean };
type WorkspaceRow = { id:string; slug:string };
type ChannelRow = { workspace_id:string; settings:unknown };
type DomainRow = { store_id:string; domain:string };
type DiscoveryRow = { product_slug:string; store_slug:string; workspace_slug:string };
type CategoryRow = { category_slug:string; category_key:string; category_name:string; depth:number; product_count:number };

export const dynamic='force-dynamic';

export default async function sitemap():Promise<MetadataRoute.Sitemap>{
  const siteUrl=getCommerceSiteUrl();
  const entries:MetadataRoute.Sitemap=[{
    url:new URL('/discover',siteUrl).toString(),
    changeFrequency:'daily',
    priority:0.9
  }];
  if(!getCommerceSupabaseAdminSecret()) return entries;
  try{
    const admin=createCommerceAdminClient();
    const {data:storeData,error:storeError}=await admin.from('commerce_stores')
      .select('id,name,slug,workspace_id,discovery_enabled').eq('status','active');
    if(storeError||!storeData?.length) return entries;
    const stores=storeData as StoreRow[];
    const workspaceIds=[...new Set(stores.map(s=>s.workspace_id))];
    const storeIds=stores.map(s=>s.id);
    const [workspaceResult,channelResult,domainResult]=await Promise.all([
      admin.from('commerce_workspaces').select('id,slug').in('id',workspaceIds),
      admin.from('commerce_sales_channels').select('workspace_id,settings').eq('kind','online_store').eq('status','active').in('workspace_id',workspaceIds),
      admin.from('commerce_store_domains').select('store_id,domain').eq('status','active').in('store_id',storeIds).order('created_at',{ascending:false})
    ]);
    const workspaces=new Map(((workspaceResult.data??[]) as WorkspaceRow[]).map(row=>[row.id,row.slug]));
    const channels=new Map(((channelResult.data??[]) as ChannelRow[]).map(row=>[row.workspace_id,row.settings]));
    const domains=new Map<string,string>();
    for(const row of (domainResult.data??[]) as DomainRow[]) if(!domains.has(row.store_id)) domains.set(row.store_id,row.domain);
    const eligibleStoreKeys=new Set<string>();
    for(const store of stores){
      const workspaceSlug=workspaces.get(store.workspace_id);
      if(!workspaceSlug) continue;
      const theme=getStorefrontTheme(channels.get(store.workspace_id),store.id);
      const domain=domains.get(store.id);
      const origin=domain?'https://'+domain:siteUrl;
      const basePath=domain?'':'/s/'+workspaceSlug+'/'+store.slug;
      const homeUrl=theme.seo.canonicalUrl||origin+basePath;
      if(theme.seo.indexingEnabled){
        entries.push({url:homeUrl,changeFrequency:'weekly',priority:0.8});
        if(store.discovery_enabled) eligibleStoreKeys.add(workspaceSlug+':'+store.slug);
      }
      for(const page of theme.pages){
        if(!page.enabled||!(page.indexingEnabled??theme.seo.indexingEnabled)) continue;
        entries.push({url:page.canonicalUrl||origin+basePath+'/'+page.slug,changeFrequency:'monthly',priority:0.6});
      }
    }

    // Public product pages are indexed only when the merchant opted into Discover
    // and the database public-catalogue function says the product is currently eligible.
    if(eligibleStoreKeys.size){
      const {data:categoryData}=await admin.rpc('get_commerce_discovery_category_tree',{p_limit:200});
      for(const category of (Array.isArray(categoryData)?categoryData:[]) as CategoryRow[]){
        entries.push({url:new URL('/categories/'+encodeURIComponent(category.category_slug),siteUrl).toString(),changeFrequency:'daily',priority:0.7});
      }
      for(let offset=0;offset<5000;offset+=48){
        const {data,error}=await admin.rpc('get_commerce_discovery_filtered_by_location',{
          p_query:null,p_category:null,p_sort:'newest',p_limit:48,p_offset:offset,
          p_city:null,p_region:null,p_store_key:null,p_min_price_minor:null,p_max_price_minor:null,p_include_unavailable:false
        });
        if(error||!Array.isArray(data)||data.length===0) break;
        for(const row of data as DiscoveryRow[]){
          if(!eligibleStoreKeys.has(row.workspace_slug+':'+row.store_slug)) continue;
          entries.push({
            url:new URL('/p/'+encodeURIComponent(row.workspace_slug)+'/'+encodeURIComponent(row.store_slug)+'/'+encodeURIComponent(row.product_slug),siteUrl).toString(),
            changeFrequency:'weekly',
            priority:0.7
          });
        }
        if(data.length<48) break;
      }
    }
    return entries;
  }catch{
    return entries;
  }
}
