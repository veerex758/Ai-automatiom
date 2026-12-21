import type { Metadata } from 'next';
import { notFound, permanentRedirect, redirect } from 'next/navigation';
import StorefrontClient from '@/app/(storefront)/storefront-client';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { DEFAULT_STOREFRONT_THEME, getStorefrontTheme, type StorefrontTheme } from '@/lib/storefront-theme';
import { buildStorefrontProductStructuredData, findStorefrontRedirect, resolveStorefrontSeo, serializeJsonLd } from '@/lib/storefront-seo';
import { getStorefrontCanonicalBaseUrl, getStorefrontRedirectUrl } from '@/lib/storefront-seo-server';
import { getStorefrontProductMediaVersion } from '@/lib/storefront-media-version';
import { getPublicStorefrontCatalog, getPublicStoreDeliveryRates } from '@/lib/storefront-public-data';

export const dynamic = 'force-dynamic';

type StorefrontVariant = {
  id: string;
  title: string;
  price_minor: number;
  currency: string;
  in_stock: boolean;
  option_values?: Record<string, string>;
};

type StorefrontProduct = {
  id: string;
  category_id?: string | null;
  title: string;
  description: string | null;
  category?: string | null;
  tags?: string[];
  variants: StorefrontVariant[];
  image_url?: string | null;
};

type StorefrontCollection = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  product_ids: string[];
};

type StorefrontDeliveryRate = {
  state: string;
  delivery_fee_minor: number;
  estimated_days_min: number;
  estimated_days_max: number;
};

type StorefrontCatalog = {
  workspace: { slug: string; name: string; currency: string };
  store: { id: string; name: string; slug: string };
  products: StorefrontProduct[];
  collections?: StorefrontCollection[];
  delivery_rates: StorefrontDeliveryRate[];
  theme?: StorefrontTheme;
};

type Props = { params: Promise<{ workspaceSlug: string; storeSlug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { workspaceSlug, storeSlug } = await params;
  if (!process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_URL
    || !process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY) return { robots: { index: false, follow: false } };
  const { data, error } = await getPublicStorefrontCatalog(workspaceSlug, storeSlug);
  if (error || !data) return { robots: { index: false, follow: false } };
  const catalog = data as StorefrontCatalog;
  if (!catalog.store || !catalog.workspace) return { robots: { index: false, follow: false } };

  let theme = DEFAULT_STOREFRONT_THEME;
  if (process.env.COMMERCE_SUPABASE_SECRET_KEY) {
    try {
      const admin = createCommerceAdminClient();
      const { data: workspace } = await admin.from('commerce_workspaces')
        .select('id').eq('slug', workspaceSlug.toLowerCase()).maybeSingle();
      if (workspace) {
        const { data: channel } = await admin.from('commerce_sales_channels')
          .select('settings').eq('workspace_id', workspace.id).eq('kind', 'online_store').maybeSingle();
        theme = getStorefrontTheme(channel?.settings, catalog.store.id);
      }
    } catch {
      return { robots: { index: false, follow: false } };
    }
  }
  const canonicalBase = await getStorefrontCanonicalBaseUrl(catalog.store.id, workspaceSlug, storeSlug);
  const seo = resolveStorefrontSeo(theme, catalog.store.name, canonicalBase.baseUrl);
  return {
    title: { absolute: seo.title },
    description: seo.description,
    alternates: { canonical: seo.canonical },
    robots: seo.robots,
    openGraph: {
      type: 'website',
      title: seo.title,
      description: seo.description,
      url: seo.canonical,
      siteName: catalog.store.name,
      ...(seo.image ? { images: [{ url: seo.image }] } : {})
    },
    twitter: {
      card: seo.image ? 'summary_large_image' : 'summary',
      title: seo.title,
      description: seo.description,
      ...(seo.image ? { images: [seo.image] } : {})
    }
  };
}

export default async function PublicStorefrontPage({ params }: Props) {
  const { workspaceSlug, storeSlug } = await params;

  if (!process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_URL
    || !process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY) {
    return (
      <main className="storefront-setup-page">
        <div className="auth-card">
          <p className="eyebrow">STORE SETUP</p>
          <h1>This storefront is being configured.</h1>
          <p className="muted">Please check back later.</p>
        </div>
      </main>
    );
  }

  const [{ data, error }, { data: deliveryRateData }] = await Promise.all([
    getPublicStorefrontCatalog(workspaceSlug, storeSlug),
    getPublicStoreDeliveryRates(workspaceSlug, storeSlug)
  ]);

  if (error || !data) notFound();

  const catalog = data as StorefrontCatalog;
  catalog.collections = Array.isArray(catalog.collections) ? catalog.collections : [];
  if (!catalog.store || !catalog.workspace || !Array.isArray(catalog.products)) notFound();

  const deliveryRates = Array.isArray(deliveryRateData)
    ? deliveryRateData as StorefrontDeliveryRate[]
    : [];

  let storefrontTheme = DEFAULT_STOREFRONT_THEME;
  let productsWithMedia = catalog.products.map((product) => ({
    ...product,
    category: product.category ?? null,
    tags: Array.isArray(product.tags) ? product.tags : [],
    image_url: null as string | null
  }));

  if (process.env.COMMERCE_SUPABASE_SECRET_KEY) {
    try {
      const admin = createCommerceAdminClient();
      const { data: workspace } = await admin
        .from('commerce_workspaces')
        .select('id')
        .eq('slug', workspaceSlug.toLowerCase())
        .maybeSingle();

      if (workspace) {
        const [onlineStoreResult, mediaRowsResult] = await Promise.all([
          admin.from('commerce_sales_channels')
            .select('settings')
            .eq('workspace_id', workspace.id)
            .eq('kind', 'online_store')
            .maybeSingle(),
          catalog.products.length
            ? admin.from('commerce_products')
              .select('id,media_object_path,category,tags')
              .eq('workspace_id', workspace.id)
              .eq('status', 'active')
              .in('id', catalog.products.map((product) => product.id))
            : Promise.resolve({ data: [] })
        ]);
        storefrontTheme = getStorefrontTheme(onlineStoreResult.data?.settings, catalog.store.id);

        const mediaByProduct = new Map((mediaRowsResult.data ?? []).map((row) => [row.id, row]));
        productsWithMedia = catalog.products.map((product) => {
          const metadata = mediaByProduct.get(product.id);
          const mediaObjectPath = metadata?.media_object_path;
          const version = mediaObjectPath
            ? getStorefrontProductMediaVersion(product.id, mediaObjectPath)
            : null;
          return {
            ...product,
            category: metadata?.category ?? product.category ?? null,
            tags: Array.isArray(metadata?.tags) ? metadata.tags : (Array.isArray(product.tags) ? product.tags : []),
            image_url: version
              ? `/api/storefront/media/${encodeURIComponent(workspaceSlug)}/${encodeURIComponent(storeSlug)}/${product.id}?v=${version}`
              : null
          };
        });
      }
    } catch {
      // Keep the storefront usable with defaults if server storage is unavailable.
    }
  }

  const redirectRule = findStorefrontRedirect(storefrontTheme.redirects, '/');
  if (redirectRule) {
    const destination = await getStorefrontRedirectUrl(catalog.store.id, workspaceSlug, storeSlug, redirectRule.to);
    if (redirectRule.permanent) permanentRedirect(destination);
    redirect(destination);
  }

  const { origin: canonicalOrigin } = await getStorefrontCanonicalBaseUrl(catalog.store.id, workspaceSlug, storeSlug);
  const structuredData = buildStorefrontProductStructuredData(catalog.store.name, productsWithMedia.map((product) => ({
    id: product.id,
    title: product.title,
    description: product.description,
    imageUrl: product.image_url ? canonicalOrigin + product.image_url : null,
    variants: product.variants
  })));

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(structuredData) }} />
      <StorefrontClient catalog={{ ...catalog, products: productsWithMedia, delivery_rates: deliveryRates, theme: storefrontTheme }} />
    </>
  );
}
