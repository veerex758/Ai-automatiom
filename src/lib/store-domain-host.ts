const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function shouldSkipCustomDomainLookup(
  hostnameValue: string,
  configuredSiteUrl?: string,
  vercelUrl?: string
): boolean {
  const hostname = hostnameValue.toLowerCase().replace(/\.$/, '');
  if (LOOPBACK_HOSTS.has(hostname) || hostname.endsWith('.vercel.app')) return true;

  for (const value of [configuredSiteUrl, vercelUrl]) {
    if (!value) continue;
    try {
      const configuredHost = value.includes('://') ? new URL(value).hostname : value.split(':')[0];
      if (configuredHost.toLowerCase().replace(/\.$/, '') === hostname) return true;
    } catch {
      // Invalid deployment configuration is not a reason to trust an unknown host.
    }
  }
  return false;
}

export function buildStorefrontRewritePath(
  workspaceSlug: unknown,
  storeSlug: unknown,
  pathname: string
): string | null {
  const validSlug = (value: unknown): value is string =>
    typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
  if (!validSlug(workspaceSlug) || !validSlug(storeSlug)) return null;
  if (!pathname.startsWith('/') || pathname.startsWith('//') || pathname.includes('\\')) return null;
  const suffix = pathname === '/' ? '' : pathname;
  return '/s/' + workspaceSlug + '/' + storeSlug + suffix;
}

export type CustomDomainRequestResolution =
  | { kind: 'rewrite'; pathname: string }
  | { kind: 'pass' }
  | { kind: 'deny' };

/** Map only customer-facing routes on a verified custom host. */
export function resolveCustomDomainRequestPath(
  pathname: string,
  workspaceSlug: unknown,
  storeSlug: unknown
): CustomDomainRequestResolution {
  if (pathname === '/robots.txt') return { kind: 'rewrite', pathname: '/api/storefront/domain-meta/robots' };
  if (pathname === '/sitemap.xml') return { kind: 'rewrite', pathname: '/api/storefront/domain-meta/sitemap' };
  if (pathname === '/.well-known/acme-challenge' || pathname.startsWith('/.well-known/acme-challenge/')) {
    return { kind: 'pass' };
  }
  if (pathname.startsWith('/api/storefront/') || pathname === '/api/monitoring/storefront-vitals'
    || pathname.startsWith('/order-status/') || pathname === '/payments/return'
    || pathname === '/payments/guest-return') {
    return { kind: 'pass' };
  }
  if (pathname.startsWith('/api/') || pathname === '/login' || pathname.startsWith('/login/')
    || pathname === '/onboarding' || pathname.startsWith('/onboarding/')
    || pathname === '/dashboard' || pathname.startsWith('/dashboard/')
    || pathname === '/domains' || pathname.startsWith('/domains/')) {
    return { kind: 'deny' };
  }
  const rewritten = buildStorefrontRewritePath(workspaceSlug, storeSlug, pathname);
  return rewritten ? { kind: 'rewrite', pathname: rewritten } : { kind: 'deny' };
}
