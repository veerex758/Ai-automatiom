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
      .maybeSingle();
    return data?.domain ? 'https://' + data.domain : fallback;
  } catch {
    return fallback;
  }
}
