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
