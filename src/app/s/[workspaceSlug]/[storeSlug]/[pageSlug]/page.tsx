import { getCommerceSupabaseAdminSecret } from '@/lib/supabase/admin-config';
import type { Metadata } from 'next';
import { notFound, permanentRedirect, redirect } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { DEFAULT_STOREFRONT_THEME, getStorefrontTheme } from '@/lib/storefront-theme';
import { findStorefrontRedirect, resolveStorefrontSeo } from '@/lib/storefront-seo';
import { getStorefrontCanonicalBaseUrl, getStorefrontRedirectUrl } from '@/lib/storefront-seo-server';
import StorefrontContentPage from '@/app/(storefront)/storefront-content-page';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ workspaceSlug: string; storeSlug: string; pageSlug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { workspaceSlug, storeSlug, pageSlug } = await params;
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('get_commerce_storefront', {
    p_workspace_slug: workspaceSlug,
    p_store_slug: storeSlug
  });
  if (error || !data) return { robots: { index: false, follow: false } };
  const catalog = data as { workspace?: { slug: string; name: string }; store?: { id: string; name: string; slug: string } };
  if (!catalog.store || !catalog.workspace) return { robots: { index: false, follow: false } };

  let theme = DEFAULT_STOREFRONT_THEME;
  if (getCommerceSupabaseAdminSecret()) {
    try {
      const admin = createCommerceAdminClient();
      const { data: workspace } = await admin.from('commerce_workspaces')
        .select('id').eq('slug', workspaceSlug).maybeSingle();
      if (workspace) {
        const { data: channel } = await admin.from('commerce_sales_channels')
          .select('settings').eq('workspace_id', workspace.id).eq('kind', 'online_store').maybeSingle();
        theme = getStorefrontTheme(channel?.settings, catalog.store.id);
      }
    } catch {
      return { robots: { index: false, follow: false } };
    }
  }
  const page = theme.pages.find((item) => item.slug === pageSlug && item.enabled);
  if (!page) return { robots: { index: false, follow: false } };
  const canonicalBase = await getStorefrontCanonicalBaseUrl(catalog.store.id, workspaceSlug, storeSlug);
  const fallback = canonicalBase.baseUrl + '/' + pageSlug;
  const seo = resolveStorefrontSeo(theme, catalog.store.name, fallback, page);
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

export default async function PublicStorefrontContentPage({ params }: Props) {
  const { workspaceSlug, storeSlug, pageSlug } = await params;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(workspaceSlug)
    || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(storeSlug)
    || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(pageSlug)) notFound();

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('get_commerce_storefront', {
    p_workspace_slug: workspaceSlug,
    p_store_slug: storeSlug
  });
  if (error || !data) notFound();
  const catalog = data as {
    workspace?: { slug: string; name: string };
    store?: { id: string; name: string; slug: string };
  };
  if (!catalog.workspace || !catalog.store) notFound();

  let theme = DEFAULT_STOREFRONT_THEME;
  if (getCommerceSupabaseAdminSecret()) {
    try {
      const admin = createCommerceAdminClient();
      const { data: workspace } = await admin.from('commerce_workspaces')
        .select('id').eq('slug', workspaceSlug).maybeSingle();
      if (workspace) {
        const { data: channel } = await admin.from('commerce_sales_channels')
          .select('settings').eq('workspace_id', workspace.id).eq('kind', 'online_store').maybeSingle();
        theme = getStorefrontTheme(channel?.settings, catalog.store.id);
      }
    } catch {
      notFound();
    }
  }
  const redirectRule = findStorefrontRedirect(theme.redirects, '/' + pageSlug);
  if (redirectRule) {
    const destination = await getStorefrontRedirectUrl(catalog.store.id, workspaceSlug, storeSlug, redirectRule.to);
    if (redirectRule.permanent) permanentRedirect(destination);
    redirect(destination);
  }

  const page = theme.pages.find((item) => item.slug === pageSlug && item.enabled);
  if (!page) notFound();

  return <StorefrontContentPage workspace={catalog.workspace} store={catalog.store} page={page} theme={theme} />;
}
