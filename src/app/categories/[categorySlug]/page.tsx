import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { formatMinorAmount } from '@/lib/money';
import { NIGERIAN_STATES } from '@/lib/nigeria-states';

export const dynamic='force-dynamic';

type Props={params:Promise<{categorySlug:string}>;searchParams:Promise<{referral_code?:string;city?:string;region?:string;min_price?:string;max_price?:string;availability?:string;merchant?:string}>};
type Category={category_key:string;parent_key:string|null;category_slug:string;category_name:string;depth:number;product_count:number};
type DiscoveryStore={store_id:string;store_name:string;store_slug:string;workspace_name:string;workspace_slug:string;product_count:number;categories:string|null};
type Product={
  product_id:string;product_slug:string;product_title:string;product_description:string|null;
  product_category:string|null;product_image_url:string|null;price_minor:number;currency:string;
  store_name:string;store_slug:string;workspace_name:string;workspace_slug:string;updated_at:string;available:boolean;
};

async function getCategoryAndProducts(categorySlug:string,city='',region='',minPrice:number|null=null,maxPrice:number|null=null,includeUnavailable=false,merchant=''){
  const supabase=await createSupabaseServerClient();
  const [categoryResult,productResult,storeResult]=await Promise.all([
    supabase.rpc('get_commerce_discovery_category_tree',{p_limit:200}),
    supabase.rpc('get_commerce_discovery_filtered_by_location',{
      p_query:null,p_category:categorySlug,p_sort:'relevance',p_limit:48,p_offset:0,p_city:city||null,p_region:region||null,
      p_store_key:merchant||null,p_min_price_minor:minPrice,p_max_price_minor:maxPrice,p_include_unavailable:includeUnavailable
    }),
    supabase.rpc('get_commerce_discovery_stores_by_location',{p_query:null,p_city:city||null,p_region:region||null,p_limit:48})
  ]);
  const categories=(!categoryResult.error&&Array.isArray(categoryResult.data)?categoryResult.data:[]) as Category[];
  const category=categories.find((item)=>item.category_slug===categorySlug);
  const products=(!productResult.error&&Array.isArray(productResult.data)?productResult.data:[]) as Product[];
  const subcategories=category ? categories.filter((item)=>item.parent_key===category.category_key) : [];
  const stores=(!storeResult.error&&Array.isArray(storeResult.data)?storeResult.data:[]) as DiscoveryStore[];
  return {category,subcategories,products,stores,error:Boolean(categoryResult.error||productResult.error||storeResult.error)};
}

export async function generateMetadata({params}:Props):Promise<Metadata>{
  const {categorySlug}=await params;
  const {category}=await getCategoryAndProducts(categorySlug);
  if(!category)return {robots:{index:false,follow:false}};
  return {
    title:`${category.category_name} | Commerce Discover`,
    description:`Explore ${category.product_count} available ${category.category_name.toLowerCase()} products from participating independent stores.`,
    alternates:{canonical:`/categories/${encodeURIComponent(categorySlug)}`}
  };
}

export default async function CategoryPage({params,searchParams}:Props){
  const {categorySlug}=await params;
  const query=await searchParams;
  const referralCode=/^[A-Z0-9]{6,16}$/.test((query.referral_code??'').toUpperCase())?(query.referral_code??'').toUpperCase():'';
  const city=(query.city??'').trim().slice(0,80);
  const requestedRegion=(query.region??'').trim().toUpperCase();
  const region=NIGERIAN_STATES.find(([code])=>code===requestedRegion)?.[0]??'';
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(categorySlug))notFound();
  const parsePrice=(value?:string)=>value&&/^\d{1,9}(?:\.\d{1,2})?$/.test(value.trim())&&Number.isFinite(Number(value))?Math.round(Number(value)*100):null;
  const minPrice=parsePrice(query.min_price);
  const maxPrice=parsePrice(query.max_price);
  const minPriceText=minPrice===null?'':(minPrice/100).toFixed(2);
  const maxPriceText=maxPrice===null?'':(maxPrice/100).toFixed(2);
  const includeUnavailable=query.availability==='all';
  const merchant=/^[a-z0-9-]{1,80}\/[a-z0-9-]{1,80}$/.test((query.merchant??'').trim())?(query.merchant??'').trim():'';
  const discoverHref=(()=>{
    const search=new URLSearchParams();
    if(city)search.set('city',city);
    if(region)search.set('region',region);
    if(referralCode)search.set('referral_code',referralCode);
    if(minPriceText)search.set('min_price',minPriceText);
    if(maxPriceText)search.set('max_price',maxPriceText);
    if(includeUnavailable)search.set('availability','all');
     if(merchant)search.set('merchant',merchant);
    const suffix=search.toString();
    return '/discover'+(suffix?'?'+suffix:'');
  })();
  const {category,subcategories,products,stores,error}=await getCategoryAndProducts(categorySlug,city,region,minPrice,maxPrice,includeUnavailable,merchant);
  if(!category)notFound();
  return <main className="discover-page">
    <header className="discover-header">
      <Link className="auth-brand" href="/">Commerce<span>.</span></Link>
      <p className="eyebrow">SHOP BY CATEGORY</p>
      <h1>{category.category_name}</h1>
      <p className="muted">{city || region ? `Showing up to ${products.length} matching products` : `${category.product_count} eligible listings`} from independent participating stores.</p>
      <form action={'/categories/'+encodeURIComponent(categorySlug)} className="discover-search">
        <div className="form-row discover-location-filters">
          <label htmlFor="category-discover-city">Merchant dispatch city
            <input id="category-discover-city" name="city" type="text" maxLength={80} defaultValue={city} placeholder="e.g. Kano" />
          </label>
          <label htmlFor="category-discover-region">Delivery state
            <select id="category-discover-region" name="region" defaultValue={region}>
              <option value="">All delivery states</option>
              {NIGERIAN_STATES.map(([code,label])=><option value={code} key={code}>{label}</option>)}
            </select>
          </label>
        </div>
        {referralCode?<input type="hidden" name="referral_code" value={referralCode}/>:null}
        <label htmlFor="category-merchant">Store
          <select id="category-merchant" name="merchant" defaultValue={merchant}>
            <option value="">All participating stores</option>
            {Array.from(new Map(stores.map((store)=>[store.workspace_slug+'/'+store.store_slug,store])).values()).map((store)=><option key={store.store_id} value={store.workspace_slug+'/'+store.store_slug}>{store.store_name} · {store.workspace_name}</option>)}
          </select>
        </label>
        <div className="form-row discover-product-filters">
          <label htmlFor="category-min-price">Minimum price (₦)<input id="category-min-price" name="min_price" type="number" min="0" max="999999999" step="0.01" defaultValue={minPriceText}/></label>
          <label htmlFor="category-max-price">Maximum price (₦)<input id="category-max-price" name="max_price" type="number" min="0" max="999999999" step="0.01" defaultValue={maxPriceText}/></label>
          <label htmlFor="category-availability">Availability<select id="category-availability" name="availability" defaultValue={includeUnavailable?'all':'available'}><option value="available">Available to buy</option><option value="all">Include unavailable listings</option></select></label>
        </div>
        <button className="primary-button" type="submit">Apply filters</button>
      </form>
      <Link className="text-link" href={discoverHref}>← Back to Discover</Link>
    </header>
    <section className="discover-results">
      {subcategories.length ? <section className="discover-store-section" aria-labelledby="subcategory-heading">
        <p className="eyebrow">SUBCATEGORIES</p><h2 id="subcategory-heading">Browse within {category.category_name}</h2>
        <nav className="discover-categories" aria-label="Subcategories">
          {subcategories.map((item)=><Link className="category-chip" key={item.category_key+':'+item.category_name}
            href={`/categories/${encodeURIComponent(item.category_slug)}${discoverHref.includes('?')?'?'+discoverHref.split('?')[1]:''}`}>
            {item.category_name} <span>({item.product_count})</span>
          </Link>)}
        </nav>
      </section> : null}
      {error?<p className="notice-error">This category is temporarily unavailable. Please try again.</p>:null}
      {products.length?<div className="discover-grid">{products.map((item)=>{
        const productParams=new URLSearchParams();
        if(referralCode)productParams.set('referral_code',referralCode);
        if(city)productParams.set('city',city);
        if(region)productParams.set('region',region);
        if(minPriceText)productParams.set('min_price',minPriceText);
        if(maxPriceText)productParams.set('max_price',maxPriceText);
        if(includeUnavailable)productParams.set('availability','all');
        if(merchant)productParams.set('merchant',merchant);
        const productQuery=productParams.toString();
        const href=`/p/${encodeURIComponent(item.workspace_slug)}/${encodeURIComponent(item.store_slug)}/${encodeURIComponent(item.product_slug)}${productQuery?'?'+productQuery:''}`;
        const storeQuery=productParams.toString();
        const storeHref=`/s/${encodeURIComponent(item.workspace_slug)}/${encodeURIComponent(item.store_slug)}${storeQuery?'?'+storeQuery:''}`;
        return <article className="discover-product-card" key={item.product_id+':'+item.store_slug}>
          <Link href={href} className="discover-product-image">
            {item.product_image_url?<Image src={item.product_image_url} alt={item.product_title} width={640} height={480} sizes="(max-width: 600px) 50vw, 25vw"/>:<span aria-hidden="true">{item.product_title.slice(0,1).toUpperCase()}</span>}
          </Link>
          <div className="discover-product-copy">
            <h2><Link href={href}>{item.product_title}</Link></h2>
            <p>{item.product_description||'See product details and available options.'}</p>
            <strong>{formatMinorAmount(Number(item.price_minor),item.currency)}</strong>
            {!item.available ? <span className="discover-unavailable-label">Currently unavailable</span> : null}
            <Link className="discover-store-link" href={storeHref}>{item.store_name} · {item.workspace_name}</Link>
          </div>
        </article>;
      })}</div>:<div className="discover-empty"><h2>No available products in this category</h2><p>Try another category or return to all products.</p><Link className="secondary-button" href={discoverHref}>Browse all products</Link></div>}
    </section>
  </main>;
}
