const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export type CommerceSupabasePublicConfig = {
  url: string;
  publishableKey: string;
};

/**
 * Reads only Commerce-specific Supabase variables and verifies that remote
 * configuration points at the exact project declared by
 * COMMERCE_SUPABASE_PROJECT_REF. Local Supabase stacks may use loopback URLs.
 *
 * Returns null only when both public values are absent, allowing public
 * landing/auth pages to render before the application is configured.
 * Partial or mismatched configuration fails closed.
 */
export function getCommerceSupabasePublicConfig(
  env: Record<string, string | undefined> = process.env
): CommerceSupabasePublicConfig | null {
  const urlValue = env.NEXT_PUBLIC_COMMERCE_SUPABASE_URL?.trim() ?? '';
  const publishableKey = env.NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY?.trim() ?? '';

  if (!urlValue && !publishableKey) return null;
  if (!urlValue || !publishableKey) {
    throw new Error('Commerce Supabase URL and publishable key must be configured together.');
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(urlValue);
  } catch {
    throw new Error('Commerce Supabase URL must be a valid absolute URL.');
  }

  if (parsedUrl.username || parsedUrl.password || parsedUrl.search || parsedUrl.hash) {
    throw new Error('Commerce Supabase URL must not contain credentials, query parameters or fragments.');
  }
  if (parsedUrl.pathname !== '/' && parsedUrl.pathname !== '') {
    throw new Error('Commerce Supabase URL must point to the project root.');
  }

  const isLoopback = LOOPBACK_HOSTS.has(parsedUrl.hostname.toLowerCase());
  if (isLoopback) {
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('Local Commerce Supabase URL must use HTTP or HTTPS.');
    }
    return { url: urlValue.replace(/\/+$/, ''), publishableKey };
  }

  if (parsedUrl.protocol !== 'https:') {
    throw new Error('Remote Commerce Supabase URLs must use HTTPS.');
  }

  const projectRef = env.COMMERCE_SUPABASE_PROJECT_REF?.trim() ?? '';
  if (!/^[a-z0-9]{20}$/.test(projectRef)) {
    throw new Error('A valid Commerce Supabase project reference must be configured for remote projects.');
  }
  if (parsedUrl.hostname.toLowerCase() !== `${projectRef}.supabase.co`) {
    throw new Error('Commerce Supabase URL does not match COMMERCE_SUPABASE_PROJECT_REF.');
  }

  return { url: urlValue.replace(/\/+$/, ''), publishableKey };
}
