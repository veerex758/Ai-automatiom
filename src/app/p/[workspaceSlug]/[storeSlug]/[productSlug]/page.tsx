import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { formatMinorAmount } from '@/lib/money';
import MarketingEventTracker from '@/components/marketing/event-tracker';
import MarketingConsent from '@/components/marketing/consent';
import ProductDetailActions from '@/components/marketing/product-detail-actions';
import { getCommerceSiteUrl } from '@/lib/site-url';

export const dynamic = 'force-dynamic';
type Props = { params: Promise<{ workspaceSlug: string; storeSlug: string; productSlug: string }> };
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

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { workspaceSlug,storeSlug,productSlug } = await params;
  const data = await loadProduct(workspaceSlug,storeSlug,productSlug);
  if (!data?.product) return { robots: { index:false,follow:false } };
  const url = \`/p/\${workspaceSlug}/\${storeSlug}/\${productSlug}\`;
  return {
    title: \`\${data.product.title} | \${data.store.name}\`,
    description: data.product.description || \`\${data.product.title} from \${data.store.name}.\`,
    alternates: { canonical:url },
    openGraph: { type:'website',title:data.product.title,description:data.product.description || \`Shop at \${data.store.name}.\`,
      url,siteName:data.store.name,...(data.product.image_url ? {images:[data.product.image_url]}:{}) },
    twitter: { card:data.product.image_url ? 'summary_large_image':'summary',title:data.product.title,
      description:data.product.description || \`Shop at \${data.store.name}.\`,
      ...(data.product.image_url ? {images:[data.product.image_url]}:{}) }
  };
}

export default async function PublicProductPage({ params }: Props) {
  const { workspaceSlug,storeSlug,productSlug } = await params;
  const data = await loadProduct(workspaceSlug,storeSlug,productSlug);
  if (!data?.product || !data.store || !data.workspace) notFound();
  const publicUrl = new URL(\`/p/\${workspaceSlug}/\${storeSlug}/\${productSlug}\`,getCommerceSiteUrl()).toString();
  const available = data.product.variants.filter((variant) => variant.in_stock);
  return (
    <main className="public-product-page">
      <MarketingConsent />
      <MarketingEventTracker workspaceSlug={workspaceSlug} storeSlug={storeSlug} eventType="product_view" productSlug={productSlug} />
      <nav className="public-product-breadcrumbs" aria-label="Breadcrumb">
        <Link href="/discover">Discover</Link><span>/</span><Link href={\`/s/\${workspaceSlug}/\${storeSlug}\`}>{data.store.name}</Link>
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
          <p className="muted">Sold by <Link href={\`/s/\${workspaceSlug}/\${storeSlug}\`}>{data.store.name}</Link></p>
          <p>{data.product.description || 'Contact the store for more product information.'}</p>
          {available.length ? <div className="public-product-price">{formatMinorAmount(Math.min(...available.map((variant) => Number(variant.price_minor))),available[0].currency)} <small>starting price</small></div> : <p className="notice-info">Currently unavailable</p>}
          <ProductDetailActions workspaceSlug={workspaceSlug} storeSlug={storeSlug} storeName={data.store.name}
            productTitle={data.product.title} productDescription={data.product.description}
            variants={data.product.variants} publicUrl={publicUrl} />
          {data.product.tags.length ? <div className="public-product-tags">{data.product.tags.map((tag) => <span key={tag}>{tag}</span>)}</div> : null}
          <p className="fine-print">Checkout is completed on the merchant's own Commerce storefront. Delivery price and timing are confirmed at checkout.</p>
        </section>
      </div>
      <section className="public-product-reviews">
        <h2>Customer reviews</h2>
        {data.reviews.length ? data.reviews.map((review,index) => (
          <article className="public-review-card" key={review.created_at + ':' + index}>
            <strong>{'★'.repeat(review.rating)}{'☆'.repeat(5-review.rating)}</strong>
            {review.title ? <h3>{review.title}</h3> : null}<p>{review.body}</p>
            <small>Verified purchase · {new Date(review.created_at).toLocaleDateString()}</small>
          </article>
        )) : <p className="muted">No approved reviews yet.</p>}
      </section>
    </main>
  );
}
