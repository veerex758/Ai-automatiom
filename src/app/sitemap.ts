import type { MetadataRoute } from 'next';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { DEFAULT_STOREFRONT_THEME, getStorefrontTheme } from '@/lib/storefront-theme';
import { getCommerceSiteUrl } from '@/lib/site-url';

type StoreRow = { id: string; name: string; slug: string; workspace_id: string; updated_at?: string };
type WorkspaceRow = { id: string; slug: string };
type ChannelRow = { workspace_id: string; settings: unknown };
type DomainRow = { store_id: string; domain: string };

export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!process.env.COMMERCE_SUPABASE_SECRET_KEY) return [];
  try {
    const admin = createCommerceAdminClient();
    const { data: storeData, error: storeError } = await admin.from('commerce_stores')
      .select('id,name,slug,workspace_id,updated_at')
      .eq('status', 'active');
    if (storeError || !storeData?.length) return [];
    const stores = storeData as StoreRow[];
    const workspaceIds = [...new Set(stores.map((store) => store.workspace_id))];
    const storeIds = stores.map((store) => store.id);
    const [workspaceResult, channelResult, domainResult] = await Promise.all([
      admin.from('commerce_workspaces').select('id,slug').in('id', workspaceIds),
      admin.from('commerce_sales_channels').select('workspace_id,settings').eq('kind', 'online_store').in('workspace_id', workspaceIds),
      admin.from('commerce_store_domains').select('store_id,domain').eq('status', 'active').in('store_id', storeIds).order('created_at', { ascending: false })
    ]);
    const workspaces = new Map(((workspaceResult.data ?? []) as WorkspaceRow[]).map((row) => [row.id, row.slug]));
    const channels = new Map(((channelResult.data ?? []) as ChannelRow[]).map((row) => [row.workspace_id, row.settings]));
    const domains = new Map<string, string>();
    for (const row of (domainResult.data ?? []) as DomainRow[]) {
      if (!domains.has(row.store_id)) domains.set(row.store_id, row.domain);
    }
    const fallbackOrigin = getCommerceSiteUrl();
    const entries: MetadataRoute.Sitemap = [];

    for (const store of stores) {
      const workspaceSlug = workspaces.get(store.workspace_id);
      if (!workspaceSlug) continue;
      const theme = getStorefrontTheme(channels.get(store.workspace_id), store.id);
      const domain = domains.get(store.id);
      const origin = domain ? 'https://' + domain : fallbackOrigin;
      const basePath = domain ? '' : '/s/' + workspaceSlug + '/' + store.slug;
      const homeUrl = theme.seo.canonicalUrl || origin + basePath;
      if (theme.seo.indexingEnabled) entries.push({
        url: homeUrl,
        lastModified: store.updated_at ? new Date(store.updated_at) : undefined,
        changeFrequency: 'weekly',
        priority: 0.8
      });
      for (const page of theme.pages) {
        if (!page.enabled || !(page.indexingEnabled ?? theme.seo.indexingEnabled)) continue;
        entries.push({
          url: page.canonicalUrl || origin + basePath + '/' + page.slug,
          lastModified: store.updated_at ? new Date(store.updated_at) : undefined,
          changeFrequency: 'monthly',
          priority: 0.6
        });
      }
    }
    return entries;
  } catch {
    return [];
  }
}
