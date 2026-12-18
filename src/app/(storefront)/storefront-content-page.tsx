'use client';

import type { StorefrontPage, StorefrontTheme } from '@/lib/storefront-theme';
import { getStorefrontPresentation } from '@/lib/storefront-presentation';
import StorefrontContentPageRenderer from '@/components/storefront/content-page-renderer';
import StorefrontHeader from '@/components/storefront/storefront-header';

type Props = {
  workspace: { slug: string; name: string };
  store: { name: string; slug: string };
  page: StorefrontPage;
  theme: StorefrontTheme;
};

export default function StorefrontContentPage({ workspace, store, page, theme }: Props) {
  const assetUrl = (assetId: string) => '/api/storefront/brand-media/' + encodeURIComponent(workspace.slug) + '/' + encodeURIComponent(store.slug) + '/' + encodeURIComponent(assetId);
  const presentation = getStorefrontPresentation(theme, 'storefront-content-page');
  const storeHref = '/s/' + workspace.slug + '/' + store.slug;

  return (
    <main className={presentation.className} style={presentation.style}>
      <StorefrontHeader
        storeName={store.name}
        workspaceName={workspace.name}
        workspaceSlug={workspace.slug}
        storeSlug={store.slug}
        logoAssetId={theme.brand.logoAssetId}
        pages={theme.pages.filter((item) => item.enabled).map(({ id, slug, title }) => ({ id, slug, title }))}
        cartItemCount={0}
        imageUrlForAsset={assetUrl}
        includeHomeLink
        showCartLink={false}
      />
      <StorefrontContentPageRenderer page={page} storeName={store.name} storeHref={storeHref} />
      <footer className="storefront-custom-footer"><strong>{store.name}</strong><p>Thank you for visiting.</p></footer>
    </main>
  );
}
