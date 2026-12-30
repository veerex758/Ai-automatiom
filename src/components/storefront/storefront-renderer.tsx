import type { ReactNode } from 'react';
import { getStorefrontPresentation } from '@/lib/storefront-presentation';
import type { StorefrontPage, StorefrontSection, StorefrontTheme } from '@/lib/storefront-theme';
import StorefrontContentPageRenderer from '@/components/storefront/content-page-renderer';
import StorefrontContentPagePreview from '@/components/storefront/storefront-content-page-preview';
import StorefrontHeader from '@/components/storefront/storefront-header';
import StorefrontHeaderPreview from '@/components/storefront/storefront-header-preview';

type WorkspaceIdentity = { slug: string; name: string };
type StoreIdentity = { slug: string; name: string };

type Props = {
  workspace: WorkspaceIdentity;
  store: StoreIdentity;
  theme: StorefrontTheme;
  cartItemCount: number;
  previewOnly?: boolean;
  contentPage?: StorefrontPage;
  renderSection?: (section: StorefrontSection) => ReactNode;
  checkoutContent?: ReactNode;
  footer?: ReactNode;
  onPreviewNavigate?: (pageSlug: string) => void;
};

/**
 * Canonical storefront composition used by both the merchant preview and the
 * customer-facing storefront. Theme presentation, navigation, page sections
 * and the home-page/cart layout live here so the editor cannot drift from the
 * page customers actually receive.
 *
 * Interactive catalogue and checkout behaviour is supplied through slots;
 * the surrounding structure and visual system are shared.
 */
export default function StorefrontRenderer({
  workspace,
  store,
  theme,
  cartItemCount,
  previewOnly = false,
  contentPage,
  renderSection,
  checkoutContent,
  footer,
  onPreviewNavigate
}: Props) {
  const presentation = getStorefrontPresentation(theme);
  const imageUrlForAsset = (assetId: string) =>
    '/api/storefront/brand-media/' + encodeURIComponent(workspace.slug) + '/' +
    encodeURIComponent(store.slug) + '/' + encodeURIComponent(assetId);
  const storeHref = '/s/' + workspace.slug + '/' + store.slug;
  const pages = theme.pages
    .filter((page) => page.enabled)
    .map(({ id, slug, title }) => ({ id, slug, title }));

  const RendererRoot: 'div' | 'main' = previewOnly ? 'div' : 'main';
  const rendererRootProps = previewOnly
    ? { role: 'region' as const, 'aria-label': 'Storefront preview' }
    : {};

  return (
    <RendererRoot
      className={presentation.className}
      style={presentation.style}
      data-storefront-renderer="true"
      data-renderer-mode={previewOnly ? 'preview' : 'published'}
      data-storefront-preset={theme.preset}
      {...rendererRootProps}
    >
      {previewOnly && onPreviewNavigate ? (
        <StorefrontHeaderPreview
          storeName={store.name}
          workspaceName={workspace.name}
          workspaceSlug={workspace.slug}
          storeSlug={store.slug}
          logoAssetId={theme.brand.logoAssetId}
          pages={pages}
          cartItemCount={cartItemCount}
          imageUrlForAsset={imageUrlForAsset}
          previewOnly={previewOnly}
          includeHomeLink={Boolean(contentPage)}
          showCartLink={!contentPage}
          onPreviewNavigate={onPreviewNavigate}
        />
      ) : (
        <StorefrontHeader
          storeName={store.name}
          workspaceName={workspace.name}
          workspaceSlug={workspace.slug}
          storeSlug={store.slug}
          logoAssetId={theme.brand.logoAssetId}
          pages={pages}
          cartItemCount={cartItemCount}
          imageUrlForAsset={imageUrlForAsset}
          previewOnly={previewOnly}
          includeHomeLink={Boolean(contentPage)}
          showCartLink={!contentPage}
        />
      )}

      {contentPage ? (
        previewOnly && onPreviewNavigate ? (
          <StorefrontContentPagePreview
            page={contentPage}
            storeName={store.name}
            storeHref={storeHref}
            onPreviewNavigate={onPreviewNavigate}
          />
        ) : (
          <StorefrontContentPageRenderer page={contentPage} storeName={store.name} storeHref={storeHref} />
        )
      ) : (
        <section className="storefront-body">
          <div className="storefront-page-sections" id="catalogue">
            {theme.sections
              .filter((section) => section.enabled)
              .map((section) => renderSection?.(section) ?? null)}
          </div>
          {checkoutContent !== undefined ? (
            <aside className="storefront-checkout" id={previewOnly ? 'preview-cart' : 'your-cart'}>
              {checkoutContent}
            </aside>
          ) : null}
        </section>
      )}

      {footer}
    </RendererRoot>
  );
}
