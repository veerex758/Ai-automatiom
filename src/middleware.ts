import { NextRequest, NextResponse } from 'next/server';
import { shouldSkipCustomDomainLookup, buildStorefrontRewritePath } from '@/lib/store-domain-host';

export async function middleware(request: NextRequest) {
  const hostname = request.nextUrl.hostname.toLowerCase();
  if (shouldSkipCustomDomainLookup(hostname, process.env.NEXT_PUBLIC_SITE_URL, process.env.VERCEL_URL)) {
    return NextResponse.next();
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_URL;
  const publishableKey = process.env.NEXT_PUBLIC_COMMERCE_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !publishableKey) return NextResponse.rewrite(new URL('/not-found', request.url));

  const lookup = new URL('/rest/v1/commerce_store_domains', supabaseUrl);
  lookup.searchParams.set('domain', 'eq.' + hostname);
  lookup.searchParams.set('status', 'eq.active');
  lookup.searchParams.set('select', 'workspace_slug,store_slug');
  lookup.searchParams.set('limit', '1');

  try {
    const response = await fetch(lookup, {
      method: 'GET',
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
      headers: {
        apikey: publishableKey,
        Authorization: 'Bearer ' + publishableKey
      }
    });
    if (!response.ok) return NextResponse.rewrite(new URL('/not-found', request.url));

    const rows = await response.json() as Array<{ workspace_slug?: string; store_slug?: string }>;
    const rewritePath = buildStorefrontRewritePath(rows[0]?.workspace_slug, rows[0]?.store_slug, request.nextUrl.pathname);
    if (!rewritePath) return NextResponse.rewrite(new URL('/not-found', request.url));

    const target = request.nextUrl.clone();
    target.pathname = rewritePath;
    return NextResponse.rewrite(target);
  } catch {
    return NextResponse.rewrite(new URL('/not-found', request.url));
  }
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|robots.txt|api/).*)']
};
