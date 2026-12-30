import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { formatMinorAmount } from '@/lib/money';
import { NIGERIAN_STATES } from '@/lib/nigeria-states';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Discover products and stores | Commerce',
  description: 'Find products from independent businesses on Commerce.',
  alternates: { canonical: '/discover' }
};

type DiscoveryItem = {
  product_id: string; product_slug: string; product_title: string; product_description: string | null;
  product_category: string | null; product_image_url: string | null; price_minor: number; currency: string;
  store_name: string; store_slug: string; workspace_name: string; workspace_slug: string; updated_at: string; available: boolean;
};
type DiscoveryStore = { store_id:string; store_name:string; store_slug:string; workspace_name:string; workspace_slug:string; product_count:number; categories:string|null };
type DiscoveryCategory = { category_key:string; parent_key:string|null; category_slug:string; category_name:string; depth:number; product_count:number };
type Props = { searchParams: Promise<{ q?: string; category?: string; sort?: string; referral_code?: string; city?: string; region?: string; min_price?: string; max_price?: string; availability?: string; merchant?: string }> };

export default async function DiscoverPage({ searchParams }: Props) {
  const params = await searchParams;
  const query = (params.q ?? '').trim().slice(0,80);
  const category = (params.category ?? '').trim().slice(0,80);
  const city = (params.city ?? '').trim().slice(0,80);
  const requestedRegion = (params.region ?? '').trim().toUpperCase();
  const region = NIGERIAN_STATES.find(([code]) => code === requestedRegion)?.[0] ?? '';
  const parsePrice = (value?: string) => value && /^\d{1,9}(?:\.\d{1,2})?$/.test(value.trim()) && Number.isFinite(Number(value)) ? Math.round(Number(value) * 100) : null;
  const minPrice = parsePrice(params.min_price);
  const maxPrice = parsePrice(params.max_price);
  const minPriceText = minPrice === null ? '' : (minPrice / 100).toFixed(2);
  const maxPriceText = maxPrice === null ? '' : (maxPrice / 100).toFixed(2);
  const sort = ['relevance','popular','newest','price_asc','price_desc'].includes(params.sort ?? '') ? params.sort! : 'relevance';
  const availability = params.availability === 'all' ? 'all' : 'available';
  const merchant = /^[a-z0-9-]{1,80}\/[a-z0-9-]{1,80}$/.test((params.merchant ?? '').trim()) ? (params.merchant ?? '').trim() : '';
  const referralCode = /^[A-Z0-9]{6,16}$/.test((params.referral_code??'').toUpperCase()) ? (params.referral_code??'').toUpperCase() : '';
  const allDiscoverHref = (() => {
    const search = new URLSearchParams();
    if (city) search.set('city', city);
    if (region) search.set('region', region);
    if (referralCode) search.set('referral_code', referralCode);
    if (minPriceText) search.set('min_price', minPriceText);
    if (maxPriceText) search.set('max_price', maxPriceText);
    if (availability === 'all') search.set('availability', 'all');
    if (merchant) search.set('merchant', merchant);
    const suffix = search.toString();
    return '/discover' + (suffix ? '?' + suffix : '');
  })();
  const categoryHref = (slug: string) => {
    const search = new URLSearchParams();
    if (city) search.set('city', city);
    if (region) search.set('region', region);
    if (referralCode) search.set('referral_code', referralCode);
    if (minPriceText) search.set('min_price', minPriceText);
    if (maxPriceText) search.set('max_price', maxPriceText);
    if (availability === 'all') search.set('availability', 'all');
    if (merchant) search.set('merchant', merchant);
    const suffix = search.toString();
    return '/categories/' + encodeURIComponent(slug) + (suffix ? '?' + suffix : '');
  };
  const supabase = await createSupabaseServerClient();
  const [productResult,storeResult,categoryResult] = await Promise.all([
    supabase.rpc('get_commerce_discovery_filtered_by_location', {
      p_query:query||null,p_category:category||null,p_sort:sort,p_limit:48,p_offset:0,
      p_city:city||null,p_region:region||null,p_store_key:merchant||null,p_min_price_minor:minPrice,p_max_price_minor:maxPrice,
      p_include_unavailable:availability==='all'
    }),
    supabase.rpc('get_commerce_discovery_stores_by_location', { p_query:query||null,p_city:city||null,p_region:region||null,p_limit:24 }),
    supabase.rpc('get_commerce_discovery_category_tree',{p_limit:120})
  ]);
  const items = (!productResult.error && Array.isArray(productResult.data) ? productResult.data : []) as DiscoveryItem[];
  const stores = (!storeResult.error && Array.isArray(storeResult.data) ? storeResult.data : []) as DiscoveryStore[];
  const categories = (!categoryResult.error && Array.isArray(categoryResult.data) ? categoryResult.data : []) as DiscoveryCategory[];

  return (
    <main className="discover-page">
      <header className="discover-header">
        <Link className="auth-brand" href="/">Commerce<span>.</span></Link>
        <p className="eyebrow">DISCOVER INDEPENDENT BUSINESSES</p>
        <h1>Find something worth buying.</h1>
        <p className="muted">Explore products from participating stores. Each store keeps its own catalogue, checkout and customer relationship.</p>
        <form action="/discover" className="discover-search">
          <label htmlFor="discover-q">Search products and stores</label>
          <div className="discover-search-row">
            <input id="discover-q" name="q" type="search" maxLength={80} defaultValue={query} placeholder="Search products, categories or stores" />
            {category ? <input type="hidden" name="category" value={category} /> : null}
            {referralCode ? <input type="hidden" name="referral_code" value={referralCode} /> : null}
            <label htmlFor="discover-merchant">Store
              <select id="discover-merchant" name="merchant" defaultValue={merchant}>
                <option value="">All participating stores</option>
                {Array.from(new Map(stores.map((store) => [`${store.workspace_slug}/${store.store_slug}`, store])).values()).map((store) => (
                  <option key={store.store_id} value={`${store.workspace_slug}/${store.store_slug}`}>{store.store_name} · {store.workspace_name}</option>
                ))}
              </select>
            </label>
            <div className="form-row discover-product-filters">
              <label htmlFor="discover-min-price">Minimum price (₦)<input id="discover-min-price" name="min_price" type="number" min="0" max="999999999" step="0.01" defaultValue={minPriceText} /></label>
              <label htmlFor="discover-max-price">Maximum price (₦)<input id="discover-max-price" name="max_price" type="number" min="0" max="999999999" step="0.01" defaultValue={maxPriceText} /></label>
              <label htmlFor="discover-availability">Availability<select id="discover-availability" name="availability" defaultValue={availability}><option value="available">Available to buy</option><option value="all">Include unavailable listings</option></select></label>
            </div>
            <button className="primary-button" type="submit">Search</button>
          </div>
          <div className="form-row discover-location-filters">
            <label htmlFor="discover-city">Merchant dispatch city
              <input id="discover-city" name="city" type="text" maxLength={80} defaultValue={city} placeholder="e.g. Kano" />
            </label>
            <label htmlFor="discover-region">Delivery state
              <select id="discover-region" name="region" defaultValue={region}>
                <option value="">All delivery states</option>
                {NIGERIAN_STATES.map(([code,label]) => <option value={code} key={code}>{label}</option>)}
              </select>
            </label>
          </div>
        </form>
        <nav className="discover-categories" aria-label="Product categories">
          <Link className={!category ? 'category-chip active' : 'category-chip'} href={allDiscoverHref}>All</Link>
          {categories.map((item) => (
            <Link className={category===item.category_slug || category===item.category_name ? 'category-chip active' : 'category-chip'} key={item.category_key + ':' + item.category_name}
              style={{ marginInlineStart: Math.min(item.depth, 4) * 12 }}
              href={categoryHref(item.category_slug)}>{item.category_name}</Link>
          ))}
        </nav>
      </header>
      <section className="discover-results">
        <div className="discover-results-heading">
          <div><p className="eyebrow">MARKETPLACE</p><h2>{category || (query ? 'Search results' : 'Available products')}</h2></div>
          <form action="/discover" className="discover-sort">
            {query ? <input type="hidden" name="q" value={query} /> : null}
            {category ? <input type="hidden" name="category" value={category} /> : null}
            {referralCode ? <input type="hidden" name="referral_code" value={referralCode} /> : null}
            {city ? <input type="hidden" name="city" value={city} /> : null}
            {region ? <input type="hidden" name="region" value={region} /> : null}
            {minPriceText ? <input type="hidden" name="min_price" value={minPriceText} /> : null}
            {maxPriceText ? <input type="hidden" name="max_price" value={maxPriceText} /> : null}
            {availability === 'all' ? <input type="hidden" name="availability" value="all" /> : null}
            {merchant ? <input type="hidden" name="merchant" value={merchant} /> : null}
            <label htmlFor="discover-sort">Sort</label>
            <select id="discover-sort" name="sort" defaultValue={sort}>
              <option value="relevance">Relevance</option><option value="popular">Popular</option><option value="newest">Newest</option>
              <option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option>
            </select>
            <button type="submit" className="secondary-button">Apply</button>
          </form>
        </div>
        {productResult.error || storeResult.error ? <p className="notice-error">Discovery is temporarily unavailable. Please try again.</p> : null}
        {categories.length ? <section className="discover-store-section"><div className="discover-results-heading"><div><p className="eyebrow">SHOP BY CATEGORY</p><h2>Browse categories</h2></div></div><nav className="discover-categories" aria-label="Browse product categories">{categories.map((item)=><Link className="category-chip" key={item.category_key + ':' + item.category_name} href={categoryHref(item.category_slug)}>{item.category_name} <span>({item.product_count})</span></Link>)}</nav></section>:null}
        {stores.length ? <section className="discover-store-section"><div className="discover-results-heading"><div><p className="eyebrow">INDEPENDENT BUSINESSES</p><h2>Stores to explore</h2></div></div><div className="discover-store-grid">{stores.map((store)=><Link className="discover-store-card" key={store.store_id} href={'/s/'+encodeURIComponent(store.workspace_slug)+'/'+encodeURIComponent(store.store_slug)+(referralCode?'?referral_code='+encodeURIComponent(referralCode):'')}><strong>{store.store_name}</strong><small>{store.workspace_name}</small><span>{store.product_count} eligible products</span>{store.categories?<small>{store.categories}</small>:null}</Link>)}</div></section>:null}
        {items.length ? (
          <div className="discover-grid">
            {items.map((item) => {
              const productParams = new URLSearchParams();
              if (referralCode) productParams.set('referral_code', referralCode);
              if (city) productParams.set('city', city);
              if (region) productParams.set('region', region);
              if (minPriceText) productParams.set('min_price', minPriceText);
              if (maxPriceText) productParams.set('max_price', maxPriceText);
              if (availability === 'all') productParams.set('availability', 'all');
              if (merchant) productParams.set('merchant', merchant);
              const productSuffix = productParams.toString();
              const productUrl = '/p/' + encodeURIComponent(item.workspace_slug) + '/' + encodeURIComponent(item.store_slug) + '/' + encodeURIComponent(item.product_slug) + (productSuffix ? '?' + productSuffix : '');
              return (
                <article className="discover-product-card" key={`${item.product_id}:${item.store_slug}`}>
                  <Link href={productUrl} className="discover-product-image">
                    {item.product_image_url ? <Image src={item.product_image_url} alt={item.product_title} width={640} height={480} sizes="(max-width: 600px) 50vw, 25vw" /> : <span aria-hidden="true">{item.product_title.slice(0,1).toUpperCase()}</span>}
                  </Link>
                  <div className="discover-product-copy">
                    {item.product_category ? <small>{item.product_category}</small> : null}
                    <h3><Link href={productUrl}>{item.product_title}</Link></h3>
                    <p>{item.product_description || 'See product details and available options.'}</p>
                    <strong>{formatMinorAmount(Number(item.price_minor),item.currency)}</strong>
                    {!item.available ? <span className="discover-unavailable-label">Currently unavailable</span> : null}
                    <Link className="discover-store-link" href={`/s/${encodeURIComponent(item.workspace_slug)}/${encodeURIComponent(item.store_slug)}${referralCode?'?referral_code='+encodeURIComponent(referralCode):''}`}>{item.store_name} · {item.workspace_name}</Link>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="discover-empty">
            <h3>No matching products yet</h3>
            <p>Try another search or browse again later. Stores appear here only when merchants publish eligible products and opt in to discovery.</p>
            <Link className="secondary-button" href={referralCode?'/discover?referral_code='+encodeURIComponent(referralCode):'/discover'}>Clear search</Link>
          </div>
        )}
      </section>
    </main>
  );
}
