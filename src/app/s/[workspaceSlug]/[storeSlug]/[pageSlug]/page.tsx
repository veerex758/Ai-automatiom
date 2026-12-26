import { notFound } from 'next/navigation';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { DEFAULT_STOREFRONT_THEME, getStorefrontTheme } from '@/lib/storefront-theme';
import StorefrontContentPage from '@/app/(storefront)/storefront-content-page';

export const dynamic = 'force-dynamic';

type Props = { params: Promise<{ workspaceSlug: string; storeSlug: string; pageSlug: string }> };

export default async function PublicStorefrontContentPage({ params }: Props) {
  const { workspaceSlug, storeSlug, pageSlug } = await params;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(workspaceSlug)
    || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(storeSlug)
    || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(pageSlug)) notFound();

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc('get_commerce_storefront', {
    p_workspace_slug: workspaceSlug,
    p_store_slug: storeSlug
  });
  if (error || !data) notFound();
  const catalog = data as {
    workspace?: { slug: string; name: string };
    store?: { id: string; name: string; slug: string };
  };
  if (!catalog.workspace || !catalog.store) notFound();

  let theme = DEFAULT_STOREFRONT_THEME;
  if (process.env.COMMERCE_SUPABASE_SECRET_KEY) {
    try {
      const admin = createCommerceAdminClient();
      const { data: workspace } = await admin.from('commerce_workspaces')
        .select('id').eq('slug', workspaceSlug).maybeSingle();
      if (workspace) {
        const { data: channel } = await admin.from('commerce_sales_channels')
          .select('settings').eq('workspace_id', workspace.id).eq('kind', 'online_store').maybeSingle();
        theme = getStorefrontTheme(channel?.settings, catalog.store.id);
      }
    } catch {
      notFound();
    }
  }
  const page = theme.pages.find((item) => item.slug === pageSlug && item.enabled);
  if (!page) notFound();

  return <StorefrontContentPage workspace={catalog.workspace} store={catalog.store} page={page} theme={theme} />;
}
