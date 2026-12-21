import { describe, expect, it } from 'vitest';
import { buildStorefrontRewritePath, resolveCustomDomainRequestPath, shouldSkipCustomDomainLookup } from './store-domain-host';

describe('custom domain host routing', () => {
  it('skips platform and configured Commerce hosts', () => {
    expect(shouldSkipCustomDomainLookup('localhost')).toBe(true);
    expect(shouldSkipCustomDomainLookup('shop.vercel.app')).toBe(true);
    expect(shouldSkipCustomDomainLookup('commerce.example.com', 'https://commerce.example.com')).toBe(true);
    expect(shouldSkipCustomDomainLookup('preview.example.com', undefined, 'preview.example.com')).toBe(true);
    expect(shouldSkipCustomDomainLookup('shop.example.com')).toBe(false);
  });

  it('routes only customer-facing pages on custom hosts and protects merchant routes', () => {
    expect(resolveCustomDomainRequestPath('/', 'my-shop', 'main')).toEqual({ kind: 'rewrite', pathname: '/s/my-shop/main' });
    expect(resolveCustomDomainRequestPath('/about', 'my-shop', 'main')).toEqual({ kind: 'rewrite', pathname: '/s/my-shop/main/about' });
    expect(resolveCustomDomainRequestPath('/robots.txt', 'my-shop', 'main')).toEqual({ kind: 'rewrite', pathname: '/api/storefront/domain-meta/robots' });
    expect(resolveCustomDomainRequestPath('/sitemap.xml', 'my-shop', 'main')).toEqual({ kind: 'rewrite', pathname: '/api/storefront/domain-meta/sitemap' });
    expect(resolveCustomDomainRequestPath('/api/storefront/checkout', 'my-shop', 'main')).toEqual({ kind: 'pass' });
    expect(resolveCustomDomainRequestPath('/payments/guest-return', 'my-shop', 'main')).toEqual({ kind: 'pass' });
    expect(resolveCustomDomainRequestPath('/payments/return', 'my-shop', 'main')).toEqual({ kind: 'pass' });
    expect(resolveCustomDomainRequestPath('/.well-known/acme-challenge/test', 'my-shop', 'main')).toEqual({ kind: 'pass' });
    expect(resolveCustomDomainRequestPath('/dashboard', 'my-shop', 'main')).toEqual({ kind: 'deny' });
    expect(resolveCustomDomainRequestPath('/api/private', 'my-shop', 'main')).toEqual({ kind: 'deny' });
  });

  it('maps a verified host to an internal storefront path safely', () => {
    expect(buildStorefrontRewritePath('my-shop', 'main', '/')).toBe('/s/my-shop/main');
    expect(buildStorefrontRewritePath('my-shop', 'main', '/about')).toBe('/s/my-shop/main/about');
    expect(buildStorefrontRewritePath('../admin', 'main', '/')).toBeNull();
    expect(buildStorefrontRewritePath('my-shop', '//outside.example', '/')).toBeNull();
  });
});
