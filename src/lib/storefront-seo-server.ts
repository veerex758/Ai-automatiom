import { getCommerceSupabaseAdminSecret } from '@/lib/supabase/admin-config';
import { createCommerceAdminClient } from '@/lib/supabase/admin';
import { getCommerceSiteUrl } from '@/lib/site-url';

async function getVerifiedStoreDomain(storeId: string): Promise<string | null> {
  if (!getCommerceSupabaseAdminSecret()) return null;
  try {
    const admin = createCommerceAdminClient();
    const { data } = await admin.from('commerce_store_domains')
      .select('domain')
      .eq('store_id', storeId)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    return data?.domain ?? null;
  } catch {
    return null;
  }
}

export async function getStorefrontCanonicalOrigin(storeId: string): Promise<string> {
  const domain = await getVerifiedStoreDomain(storeId);
  return domain ? 'https://' + domain : getCommerceSiteUrl();
}

export async function getStorefrontCanonicalBaseUrl(
  storeId: string,
  workspaceSlug: string,
  storeSlug: string
): Promise<{ origin: string; baseUrl: string }> {
  const domain = await getVerifiedStoreDomain(storeId);
  if (domain) {
    const origin = 'https://' + domain;
    return { origin, baseUrl: origin };
  }
  const origin = getCommerceSiteUrl();
  return { origin, baseUrl: origin + '/s/' + workspaceSlug + '/' + storeSlug };
}

export async function getStorefrontRedirectUrl(
  storeId: string,
  workspaceSlug: string,
  storeSlug: string,
  destinationPath: string
): Promise<string> {
  const domain = await getVerifiedStoreDomain(storeId);
  if (domain) return 'https://' + domain + (destinationPath === '/' ? '' : destinationPath);
  return getCommerceSiteUrl() + '/s/' + workspaceSlug + '/' + storeSlug + (destinationPath === '/' ? '' : destinationPath);
}
