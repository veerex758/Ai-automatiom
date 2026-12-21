import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { getCommerceSiteUrl } from '@/lib/site-url';

export async function getStorefrontCanonicalOrigin(storeId: string): Promise<string> {
  const fallback = getCommerceSiteUrl();
  if (!process.env.COMMERCE_SUPABASE_SECRET_KEY) return fallback;
  try {
    const admin = createCommerceAdminClient();
    const { data } = await admin.from('commerce_store_domains')
      .select('domain')
      .eq('store_id', storeId)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    return data?.domain ? 'https://' + data.domain : fallback;
  } catch {
    return fallback;
  }
}

export async function getStorefrontRedirectUrl(
  storeId: string,
  workspaceSlug: string,
  storeSlug: string,
  destinationPath: string
): Promise<string> {
  const fallback = getCommerceSiteUrl();
  if (process.env.COMMERCE_SUPABASE_SECRET_KEY) {
    try {
      const admin = createCommerceAdminClient();
      const { data } = await admin.from('commerce_store_domains')
        .select('domain')
        .eq('store_id', storeId)
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (data?.domain) return 'https://' + data.domain + (destinationPath === '/' ? '' : destinationPath);
    } catch {
      // Use the platform storefront route when custom-domain lookup is unavailable.
    }
  }
  return fallback + '/s/' + workspaceSlug + '/' + storeSlug + (destinationPath === '/' ? '' : destinationPath);
}
