import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import StorefrontClient from '@/app/(storefront)/storefront-client';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { DEFAULT_STOREFRONT_THEME, getStorefrontTheme, type StorefrontTheme } from '@/lib/storefront-theme';

export const dynamic = 'force-dynamic';

type StorefrontVariant = {
  id: string;
  title: string;
  price_minor: number;
  currency: string;
  in_stock: boolean;
};

type StorefrontProduct = {
  id: string;
  title: string;
  description: string | null;
  category?: string | null;
  tags?: string[];
  variants: StorefrontVariant[];
  image_url?: string | null;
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
  delivery_rates: StorefrontDeliveryRate[];
  theme?: StorefrontTheme;
};

type Props = { params: Promise<{ workspaceSlug: string; storeSlug: string }> };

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

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('get_commerce_storefront', {
    p_workspace_slug: workspaceSlug,
    p_store_slug: storeSlug
  });

  if (error || !data) notFound();

  const catalog = data as StorefrontCatalog;
  if (!catalog.store || !catalog.workspace || !Array.isArray(catalog.products)) notFound();

  const { data: deliveryRateData } = await supabase.rpc('get_commerce_store_delivery_rates', {
    p_workspace_slug: workspaceSlug,
    p_store_slug: storeSlug
  });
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
  if (process.env.COMMERCE_SUPABASE_SECRET_KEY && catalog.products.length > 0) {
    try {
      const admin = createCommerceAdminClient();
      const { data: workspace } = await admin
        .from('commerce_workspaces')
        .select('id')
        .eq('slug', workspaceSlug.toLowerCase())
        .maybeSingle();

      if (workspace) {
        const productIds = catalog.products.map((product) => product.id);
        const { data: mediaRows } = await admin
          .from('commerce_products')
          .select('id,media_object_path,category,tags')
          .eq('workspace_id', workspace.id)
          .eq('status', 'active')
          .in('id', productIds);
        const mediaByProduct = new Map((mediaRows ?? []).map((row) => [row.id, row]));
        productsWithMedia = catalog.products.map((product) => {
          const metadata = mediaByProduct.get(product.id);
          return {
            ...product,
            category: metadata?.category ?? null,
            tags: Array.isArray(metadata?.tags) ? metadata.tags : [],
            image_url: metadata?.media_object_path
              ? `/api/storefront/media/${encodeURIComponent(workspaceSlug)}/${encodeURIComponent(storeSlug)}/${product.id}`
              : null
          };
        });
      }
    } catch {
      // The storefront remains usable without images while server storage is unavailable.
    }
  }

  if (process.env.COMMERCE_SUPABASE_SECRET_KEY) {
    try {
      const admin = createCommerceAdminClient();
      const { data: workspace } = await admin
        .from('commerce_workspaces')
        .select('id')
        .eq('slug', workspaceSlug.toLowerCase())
        .maybeSingle();

      if (workspace) {
        const { data: onlineStore } = await admin
          .from('commerce_sales_channels')
          .select('settings')
          .eq('workspace_id', workspace.id)
          .eq('kind', 'online_store')
          .maybeSingle();
        storefrontTheme = getStorefrontTheme(onlineStore?.settings, catalog.store.id);
      }
    } catch {
      // Keep the default storefront theme if public theme settings cannot be loaded.
    }
  }

  return <StorefrontClient catalog={{ ...catalog, products: productsWithMedia, delivery_rates: deliveryRates, theme: storefrontTheme }} />;
}
