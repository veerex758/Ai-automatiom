import Image from 'next/image';

export type StorefrontHeaderPage = { id: string; slug: string; title: string };

export type StorefrontHeaderProps = {
  storeName: string;
  workspaceName: string;
  workspaceSlug: string;
  storeSlug: string;
  logoAssetId: string | null;
  pages: StorefrontHeaderPage[];
  cartItemCount: number;
  imageUrlForAsset: (assetId: string) => string;
  previewOnly?: boolean;
  includeHomeLink?: boolean;
  showCartLink?: boolean;
};

/** Shared storefront navigation for the live site and Store Builder preview. */
export default function StorefrontHeader({
  storeName,
  workspaceName,
  workspaceSlug,
  storeSlug,
  logoAssetId,
  pages,
  cartItemCount,
  imageUrlForAsset,
  previewOnly = false,
  includeHomeLink = false,
  showCartLink = true
}: StorefrontHeaderProps) {
  const homeHref = previewOnly ? '#catalogue' : '/s/' + workspaceSlug + '/' + storeSlug;
  const cartHref = previewOnly ? '#preview-cart' : '#your-cart';

  return (
    <header className="storefront-nav">
      <a className="brand" href={homeHref}>
        {logoAssetId
          ? <Image className="storefront-brand-logo" src={imageUrlForAsset(logoAssetId)} alt={storeName + ' logo'} width={34} height={34} sizes="34px" quality={80} unoptimized={previewOnly} />
          : <span className="brandMark">{storeName.slice(0, 1).toUpperCase()}</span>}
        <span>{storeName}<span className="brandDot">.</span></span>
      </a>
      <nav className="storefront-page-nav" aria-label="Store pages">
        {includeHomeLink ? <a href={homeHref}>Home</a> : null}
        {pages.map((page) => (
          <a
            href={previewOnly ? '#page-' + page.slug : '/s/' + workspaceSlug + '/' + storeSlug + '/' + page.slug}
            key={page.id}
          >
            {page.title}
          </a>
        ))}
      </nav>
      <span className="storefront-workspace">{workspaceName}</span>
      {showCartLink ? <a className="storefront-cart-link" href={cartHref}>Your cart · {cartItemCount}</a> : null}
    </header>
  );
}
