import { NextResponse } from 'next/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { DEFAULT_STOREFRONT_THEME, getStorefrontTheme } from '@/lib/storefront-theme';
import { resolveStorefrontSeo } from '@/lib/storefront-seo';

export const dynamic = 'force-dynamic';

function xmlEscape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

async function getPublishedDomain(hostname: string) {
  const admin = createCommerceAdminClient();
  const { data: domain, error } = await admin.from('commerce_store_domains')
    .select('workspace_id,store_id,domain,workspace_slug,store_slug')
    .eq('domain', hostname).eq('status', 'active')
    .eq('vercel_verified', true).eq('dns_verified', true).maybeSingle();
  if (error || !domain) return null;

  const [{ data: store }, { data: channel }] = await Promise.all([
    admin.from('commerce_stores').select('id,name,slug,status')
      .eq('id', domain.store_id).eq('workspace_id', domain.workspace_id).maybeSingle(),
    admin.from('commerce_sales_channels').select('settings')
      .eq('workspace_id', domain.workspace_id).eq('kind', 'online_store').maybeSingle()
  ]);
  if (!store || store.status !== 'active') return null;
  return {
    domain: domain.domain,
    store,
    theme: channel?.settings ? getStorefrontTheme(channel.settings, store.id) : DEFAULT_STOREFRONT_THEME
  };
}

export async function GET(
  request: Request,
  context: { params: Promise<{ kind: string }> }
) {
  const { kind } = await context.params;
  if (kind !== 'robots' && kind !== 'sitemap') {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  const hostname = new URL(request.url).hostname.toLowerCase().replace(/\.$/, '');
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]{2,63}$/.test(hostname)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  let published;
  try {
    published = await getPublishedDomain(hostname);
  } catch {
    return NextResponse.json({ error: 'Domain publication metadata is unavailable.' }, { status: 503 });
  }
  if (!published) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const baseUrl = 'https://' + published.domain;
  if (kind === 'robots') {
    const body = [
      'User-agent: *',
      'Allow: /',
      'Disallow: /api/',
      'Sitemap: ' + baseUrl + '/sitemap.xml',
      ''
    ].join('\n');
    return new NextResponse(body, {
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300, s-maxage=300' }
    });
  }

  const homeSeo = resolveStorefrontSeo(published.theme, published.store.name, baseUrl);
  const urls = homeSeo.robots.index ? [homeSeo.canonical] : [];
  for (const page of published.theme.pages) {
    if (!page.enabled) continue;
    const seo = resolveStorefrontSeo(published.theme, published.store.name, baseUrl + '/' + page.slug, page);
    if (seo.robots.index) urls.push(seo.canonical);
  }
  const uniqueUrls = [...new Set(urls)].slice(0, 25);
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...uniqueUrls.map(url => '  <url><loc>' + xmlEscape(url) + '</loc></url>'),
    '</urlset>',
    ''
  ].join('\n');
  return new NextResponse(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=300, s-maxage=300' }
  });
}
