import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createCommercePaymentService } from '@/lib/payments/service';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { getStorefrontTheme } from '@/lib/storefront-theme';
import { formatMinorAmount } from '@/lib/money';
import MarketingEventTracker from '@/components/marketing/event-tracker';
import MarketingConsent from '@/components/marketing/consent';
import ProductDetailActions from '@/components/marketing/product-detail-actions';
import ProductRecommendations from '@/components/marketing/product-recommendations';
import { getCommerceSiteUrl } from '@/lib/site-url';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ workspaceSlug: string; storeSlug: string; productSlug: string }>; searchParams: Promise<{ referral_code?: string }> };
type PublicProduct = {
  product: {
    id: string; slug: string; title: string; description: string | null; category: string | null;
    tags: string[]; image_url: string | null;
    variants: Array<{ id: string; title: string; price_minor: number; currency: string; in_stock: boolean; available_quantity: number }>;
  };
  store: { name: string; slug: string; discovery_enabled: boolean };
  workspace: { name: string; slug: string; currency: string };
  reviews: Array<{ rating: number; title: string | null; body: string; created_at: string }>;
};

async function loadProduct(workspaceSlug: string, storeSlug: string, productSlug: string) {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('get_commerce_public_product', {
    p_workspace_slug: workspaceSlug,p_store_slug: storeSlug,p_public_slug: productSlug
  });
  return !error && data ? data as PublicProduct : null;
}

async function loadPublicPolicyPages(workspaceSlug: string, storeSlug: string) {
  if (!process.env.COMMERCE_SUPABASE_SECRET_KEY) return [];
  try {
    const admin = createCommerceAdminClient();
    const { data: workspace } = await admin.from('commerce_workspaces')
      .select('id').eq('slug', workspaceSlug.toLowerCase()).maybeSingle();
    if (!workspace) return [];
    const { data: store } = await admin.from('commerce_stores')
      .select('id').eq('workspace_id', workspace.id).eq('slug', storeSlug.toLowerCase())
      .eq('status', 'active').maybeSingle();
    if (!store) return [];
    const { data: channel } = await admin.from('commerce_sales_channels')
      .select('settings').eq('workspace_id', workspace.id).eq('kind', 'online_store')
      .eq('status', 'active').maybeSingle();
    const theme = getStorefrontTheme(channel?.settings, store.id);
    return theme.pages.filter((page) => page.enabled
      && ['shipping', 'returns', 'contact', 'faq'].includes(page.slug))
      .map(({ slug, title }) => ({ slug, title }));
  } catch {
    return [];
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { workspaceSlug,storeSlug,productSlug } = await params;
  const data = await loadProduct(workspaceSlug,storeSlug,productSlug);
  if (!data?.product) return { robots: { index:false,follow:false } };
  const url = `/p/${workspaceSlug}/${storeSlug}/${productSlug}`;
  return {
    title: `${data.product.title} | ${data.store.name}`,
    description: data.product.description || `${data.product.title} from ${data.store.name}.`,
    alternates: { canonical:url },
    openGraph: { type:'website',title:data.product.title,description:data.product.description || `Shop at ${data.store.name}.`,
      url,siteName:data.store.name,...(data.product.image_url ? {images:[data.product.image_url]}:{}) },
    twitter: { card:data.product.image_url ? 'summary_large_image':'summary',title:data.product.title,
      description:data.product.description || `Shop at ${data.store.name}.`,
      ...(data.product.image_url ? {images:[data.product.image_url]}:{}) }
  };
}

export default async function PublicProductPage({ params,searchParams }: Props) {
  const { workspaceSlug,storeSlug,productSlug } = await params;
  const query=await searchParams;
  const referralCode=/^[A-Z0-9]{6,16}$/.test((query.referral_code??'').toUpperCase())?(query.referral_code??'').toUpperCase():'';
  const data = await loadProduct(workspaceSlug,storeSlug,productSlug);
  if (!data?.product || !data.store || !data.workspace) notFound();
  const publicUrl = new URL(`/p/${workspaceSlug}/${storeSlug}/${productSlug}`,getCommerceSiteUrl()).toString();
  const available = data.product.variants.filter((variant) => variant.in_stock && variant.available_quantity > 0);
  const policyPages = await loadPublicPolicyPages(workspaceSlug, storeSlug);
  const policyBySlug = new Map(policyPages.map((page) => [page.slug, page]));
  const recommendationService=createCommercePaymentService();
  const recommendationResult=await recommendationService.rpc('get_commerce_product_recommendations',{
    p_workspace_slug:workspaceSlug,p_store_slug:storeSlug,p_product_slug:productSlug,p_limit:8
  });
  const recommendations=Array.isArray(recommendationResult.data)?recommendationResult.data:[];
  return (
    <main className="public-product-page">
      <MarketingConsent />
      <MarketingEventTracker workspaceSlug={workspaceSlug} storeSlug={storeSlug} eventType="product_view" productSlug={productSlug} />
      <nav className="public-product-breadcrumbs" aria-label="Breadcrumb">
        <Link href={referralCode?'/discover?referral_code='+encodeURIComponent(referralCode):'/discover'}>Discover</Link><span>/</span><Link href={`/s/${workspaceSlug}/${storeSlug}${referralCode?'?referral_code='+encodeURIComponent(referralCode):''}`}>{data.store.name}</Link>
      </nav>
      <div className="public-product-layout">
        <div className="public-product-media">
          {data.product.image_url
            ? <Image src={data.product.image_url} alt={data.product.title} width={900} height={800} priority />
            : <span aria-hidden="true">{data.product.title.slice(0,1).toUpperCase()}</span>}
        </div>
        <section className="public-product-info">
          <p className="eyebrow">{data.product.category || 'PRODUCT'}</p>
          <h1>{data.product.title}</h1>
          <p className="muted">Sold by <Link href={`/s/${workspaceSlug}/${storeSlug}${referralCode?'?referral_code='+encodeURIComponent(referralCode):''}`}>{data.store.name}</Link></p>
          <p>{data.product.description || 'Contact the store for more product information.'}</p>
          {available.length ? (
            <>
              <div className="public-product-price">{formatMinorAmount(Math.min(...available.map((variant) => Number(variant.price_minor))),available[0].currency)} <small>starting price</small></div>
              <p className="public-product-stock" role="status">{available.length} option{available.length === 1 ? '' : 's'} available · {available.reduce((sum, variant) => sum + Math.max(0, Number(variant.available_quantity) || 0), 0)} unit{available.reduce((sum, variant) => sum + Math.max(0, Number(variant.available_quantity) || 0), 0) === 1 ? '' : 's'} currently in stock</p>
            </>
          ) : <p className="notice-info" role="status">Currently unavailable. This product cannot be added to a cart.</p>}
          {available.length ? (
            <ProductDetailActions workspaceSlug={workspaceSlug} storeSlug={storeSlug} storeName={data.store.name}
              productSlug={productSlug} productTitle={data.product.title} productDescription={data.product.description}
              variants={data.product.variants} publicUrl={publicUrl} referralCode={referralCode} />
          ) : null}
          {data.product.tags.length ? <div className="public-product-tags">{data.product.tags.map((tag) => <span key={tag}>{tag}</span>)}</div> : null}
          <section className="public-product-policies" aria-labelledby="public-product-policies-title">
            <h2 id="public-product-policies-title">Store policies and help</h2>
            <nav aria-label="Store policies">
              {['shipping', 'returns', 'contact', 'faq'].map((slug) => {
                const page = policyBySlug.get(slug);
                return page ? <Link key={slug} href={`/s/${encodeURIComponent(workspaceSlug)}/${encodeURIComponent(storeSlug)}/${encodeURIComponent(slug)}`}>{page.title}</Link>
                  : <span key={slug} className="muted">{slug === 'shipping' ? 'Delivery policy not published' : slug === 'returns' ? 'Returns policy not published' : slug === 'contact' ? 'Contact page not published' : 'FAQ not published'}</span>;
              })}
            </nav>
            <p className="fine-print">Checkout is completed on the merchant&apos;s own Commerce storefront. Delivery fees and service availability are confirmed with a live quote before payment.</p>
          </section>
        </section>
      </div>
      <section className="public-product-reviews" aria-labelledby="public-product-reviews-title">
        <h2 id="public-product-reviews-title">Customer reviews</h2>
        {data.reviews.length ? data.reviews.map((review,index) => (
          <article className="public-review-card" key={review.created_at + ':' + index}>
            <strong role="img" aria-label={`${review.rating} out of 5 stars`}>{'★'.repeat(review.rating)}{'☆'.repeat(5-review.rating)}</strong>
            {review.title ? <h3>{review.title}</h3> : null}<p>{review.body}</p>
            <small>Verified purchase · {new Date(review.created_at).toLocaleDateString()}</small>
          </article>
        )) : <p className="muted">No approved reviews yet.</p>}
      </section>
      <ProductRecommendations
        items={recommendations}
        referralCode={referralCode}
      />
    </main>
  );
}
