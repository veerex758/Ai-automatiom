const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

function normalizeSiteUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('Commerce site URL must be a valid absolute URL.');
  }

  if (parsed.username || parsed.password || parsed.search || parsed.hash
    || (parsed.pathname !== '/' && parsed.pathname !== '')) {
    throw new Error('Commerce site URL must not contain credentials, paths, query parameters or fragments.');
  }

  const local = LOCAL_HOSTS.has(parsed.hostname.toLowerCase());
  if (local) {
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Local Commerce site URL must use HTTP or HTTPS.');
    }
  } else if (parsed.protocol !== 'https:') {
    throw new Error('Remote Commerce site URLs must use HTTPS.');
  }

  return parsed.origin;
}

/**
 * Resolve the origin used for auth verification callbacks.
 * Priority: explicit environment URL, this Vercel deployment's generated host,
 * request origin, then local development. VERCEL_URL is host-only and is
 * validated before being converted to HTTPS.
 */
export function getCommerceSiteUrl(
  env: Record<string, string | undefined> = process.env,
  requestOrigin?: string
): string {
  const configured = env.NEXT_PUBLIC_SITE_URL?.trim();
  if (configured) return normalizeSiteUrl(configured);

  const vercelHost = env.VERCEL_URL?.trim();
  if (vercelHost) {
    if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(vercelHost)) {
      throw new Error('Vercel deployment URL is invalid.');
    }
    return normalizeSiteUrl(`https://${vercelHost}`);
  }

  if (requestOrigin) return normalizeSiteUrl(requestOrigin);
  return 'http://localhost:3000';
}
