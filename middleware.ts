import { createClient } from '@supabase/supabase-js';
import { NextResponse, type NextRequest } from 'next/server';
import { getCommerceSupabasePublicConfig } from './src/lib/supabase/config';
import { updateSupabaseSession } from './src/lib/supabase/middleware';
import { resolveCustomDomainRequestPath, shouldSkipCustomDomainLookup } from './src/lib/store-domain-host';

function isRoutableCustomHostname(hostname: string): boolean {
  if (hostname.length > 253 || !hostname.includes('.') || hostname.includes(':')) return false;
  const labels = hostname.split('.');
  return labels.length >= 2 && labels.every((label, index) => {
    if (!label || label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)) return false;
    return index !== labels.length - 1 || label.length >= 2;
  });
}

function notFound() {
  return new NextResponse('Not Found', {
    status: 404,
    headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' }
  });
}

export async function middleware(request: NextRequest) {
  const hostname = request.nextUrl.hostname.toLowerCase().replace(/\.$/, '');
  const platformHost = shouldSkipCustomDomainLookup(
    hostname,
    process.env.NEXT_PUBLIC_SITE_URL,
    process.env.VERCEL_URL
  );

  if (platformHost) {
    if (request.nextUrl.pathname === '/robots.txt' || request.nextUrl.pathname === '/sitemap.xml') {
      return NextResponse.next({ request });
    }
    return updateSupabaseSession(request);
  }

  const config = getCommerceSupabasePublicConfig();
  if (!config || !isRoutableCustomHostname(hostname)) return notFound();

  // The database RPC deliberately returns only workspace/store slugs for
  // active domains. Verification secrets and SSL metadata stay server-only.
  let target: { workspace_slug: string; store_slug: string } | null = null;
  try {
    const supabase = createClient(config.url, config.publishableKey, {
      auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false }
    });
    const { data, error } = await supabase.rpc('resolve_commerce_storefront_domain', {
      p_domain: hostname
    });
    if (!error && Array.isArray(data) && data.length === 1
      && typeof data[0]?.workspace_slug === 'string'
      && typeof data[0]?.store_slug === 'string') {
      target = data[0] as { workspace_slug: string; store_slug: string };
    }
  } catch {
    return notFound();
  }

  if (!target) return notFound();
  const resolution = resolveCustomDomainRequestPath(
    request.nextUrl.pathname,
    target.workspace_slug,
    target.store_slug
  );
  if (resolution.kind === 'deny') return notFound();

  if (resolution.kind === 'pass') return updateSupabaseSession(request);

  const rewriteUrl = request.nextUrl.clone();
  rewriteUrl.pathname = resolution.pathname;
  const createResponse = () => NextResponse.rewrite(rewriteUrl, { request });
  if (request.nextUrl.pathname === '/robots.txt' || request.nextUrl.pathname === '/sitemap.xml') {
    return createResponse();
  }
  return updateSupabaseSession(request, createResponse);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|\\.well-known/acme-challenge|api/monitoring/storefront-vitals).*)']
};
