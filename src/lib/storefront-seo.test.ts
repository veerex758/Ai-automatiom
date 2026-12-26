import { describe, expect, it } from 'vitest';
import { DEFAULT_STOREFRONT_THEME } from './storefront-theme';
import {
  buildStorefrontProductStructuredData,
  findStorefrontRedirect,
  resolveStorefrontSeo,
  serializeJsonLd
} from './storefront-seo';

describe('storefront SEO', () => {
  it('uses merchant metadata and generates safe canonical and social metadata', () => {
    const theme = {
      ...DEFAULT_STOREFRONT_THEME,
      seo: {
        title: 'Northstar footwear',
        description: 'Everyday shoes for every journey.',
        canonicalUrl: '',
        openGraphImageUrl: 'https://cdn.example.test/store.jpg',
        indexingEnabled: false
      }
    };
    expect(resolveStorefrontSeo(theme, 'Northstar', 'https://shop.example.test/s/northstar/main'))
      .toEqual({
        title: 'Northstar footwear',
        description: 'Everyday shoes for every journey.',
        canonical: 'https://shop.example.test/s/northstar/main',
        image: 'https://cdn.example.test/store.jpg',
        robots: { index: false, follow: false }
      });
  });

  it('allows page-level SEO overrides while inheriting indexing defaults', () => {
    const theme = {
      ...DEFAULT_STOREFRONT_THEME,
      seo: { ...DEFAULT_STOREFRONT_THEME.seo, title: 'Store title', indexingEnabled: true }
    };
    const result = resolveStorefrontSeo(theme, 'Northstar', 'https://shop.example.test/page', {
      title: 'Our story', body: 'Our story and values.', seoTitle: 'Meet Northstar', seoDescription: 'How we started.',
      canonicalUrl: '', openGraphImageUrl: '', indexingEnabled: false
    });
    expect(result.title).toBe('Meet Northstar');
    expect(result.description).toBe('How we started.');
    expect(result.robots.index).toBe(false);
  });

  it('builds Product offers with price, currency and stock availability', () => {
    const data = buildStorefrontProductStructuredData('Northstar', [{
      id: 'product-1', title: 'Everyday Trainers', description: 'Lightweight shoes.',
      imageUrl: 'https://shop.example.test/product.jpg',
      variants: [
        { price_minor: 2500000, currency: 'NGN', in_stock: true },
        { price_minor: 2700000, currency: 'NGN', in_stock: false }
      ]
    }]);
    expect(data['@type']).toBe('ItemList');
    expect(data.itemListElement[0].item['@type']).toBe('Product');
    expect(data.itemListElement[0].item.offers[0]).toMatchObject({
      price: '25000.00', priceCurrency: 'NGN', availability: 'https://schema.org/InStock'
    });
  });

  it('matches only an exact configured redirect path and escapes JSON-LD markup delimiters', () => {
    const redirect = { id: 'r1', from: '/old-about', to: '/about', permanent: true };
    expect(findStorefrontRedirect([redirect], '/old-about')).toEqual(redirect);
    expect(findStorefrontRedirect([redirect], '/old-about-evil')).toBeUndefined();
    expect(serializeJsonLd({ name: '</script><script>alert(1)</script>' })).not.toContain('</script>');
  });
});
