import { describe, expect, it } from 'vitest';
import { buildStorefrontRewritePath, shouldSkipCustomDomainLookup } from './store-domain-host';

describe('custom domain host routing', () => {
  it('skips platform and configured Commerce hosts', () => {
    expect(shouldSkipCustomDomainLookup('localhost')).toBe(true);
    expect(shouldSkipCustomDomainLookup('shop.vercel.app')).toBe(true);
    expect(shouldSkipCustomDomainLookup('commerce.example.com', 'https://commerce.example.com')).toBe(true);
    expect(shouldSkipCustomDomainLookup('preview.example.com', undefined, 'preview.example.com')).toBe(true);
    expect(shouldSkipCustomDomainLookup('shop.example.com')).toBe(false);
  });

  it('maps a verified host to an internal storefront path safely', () => {
    expect(buildStorefrontRewritePath('my-shop', 'main', '/')).toBe('/s/my-shop/main');
    expect(buildStorefrontRewritePath('my-shop', 'main', '/about')).toBe('/s/my-shop/main/about');
    expect(buildStorefrontRewritePath('../admin', 'main', '/')).toBeNull();
    expect(buildStorefrontRewritePath('my-shop', '//outside.example', '/')).toBeNull();
  });
});
