import type { StorefrontPage, StorefrontTheme, StorefrontRedirect } from '@/lib/storefront-theme';

type SeoPage = Pick<StorefrontPage, 'title' | 'seoTitle' | 'seoDescription' | 'canonicalUrl' | 'openGraphImageUrl' | 'indexingEnabled'>;

export function resolveStorefrontSeo(
  theme: StorefrontTheme,
  storeName: string,
  canonicalFallback: string,
  page?: SeoPage
) {
  const title = page?.seoTitle?.trim()
    || (page ? page.title + ' | ' + storeName : theme.seo.title.trim() || theme.heroTitle + ' | ' + storeName);
  const description = page?.seoDescription?.trim()
    || (page ? page.body.slice(0, 320) : theme.seo.description.trim() || theme.heroSubtitle);
  const canonical = page ? page.canonicalUrl || canonicalFallback : theme.seo.canonicalUrl || canonicalFallback;
  const image = page?.openGraphImageUrl || theme.seo.openGraphImageUrl || undefined;
  const index = page?.indexingEnabled ?? theme.seo.indexingEnabled;
  return {
    title,
    description,
    canonical,
    image,
    robots: { index, follow: index }
  };
}

export type StructuredProduct = {
  id: string;
  title: string;
  description?: string | null;
  imageUrl?: string | null;
  variants: Array<{ price_minor: number; currency: string; in_stock: boolean }>;
};

export function buildStorefrontProductStructuredData(
  storeName: string,
  products: StructuredProduct[]
) {
  const items = products.flatMap((product, index) => {
    const offers = product.variants
      .filter((variant) => Number.isSafeInteger(variant.price_minor) && variant.price_minor >= 0
        && /^[A-Z]{3}$/.test(variant.currency))
      .map((variant) => ({
        '@type': 'Offer',
        price: (variant.price_minor / 100).toFixed(2),
        priceCurrency: variant.currency,
        availability: variant.in_stock
          ? 'https://schema.org/InStock'
          : 'https://schema.org/OutOfStock'
      }));
    if (!offers.length) return [];
    return [{
      '@type': 'ListItem',
      position: index + 1,
      item: {
        '@type': 'Product',
        name: product.title,
        description: product.description || undefined,
        image: product.imageUrl || undefined,
        brand: { '@type': 'Brand', name: storeName },
        offers: offers.length === 1 ? offers[0] : offers
      }
    }];
  });
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: storeName + ' products',
    itemListElement: items
  };
}

export function findStorefrontRedirect(
  redirects: StorefrontRedirect[],
  pathname: string
): StorefrontRedirect | undefined {
  return redirects.find((item) => item.from === pathname);
}

export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}
