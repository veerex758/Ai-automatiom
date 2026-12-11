import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import StorefrontClient from '@/app/(storefront)/storefront-client';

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
  variants: StorefrontVariant[];
};

type StorefrontCatalog = {
  workspace: { slug: string; name: string; currency: string };
  store: { id: string; name: string; slug: string };
  products: StorefrontProduct[];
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

  return <StorefrontClient catalog={catalog} />;
}
