import { cache } from 'react';
import { createSupabaseServerClient } from '@/lib/supabase/server';

/**
 * Request-scoped deduplication shared by generateMetadata and the page render.
 * The catalog remains live per request; this avoids two round trips for the
 * same public storefront without introducing stale stock or price data.
 */
export const getPublicStorefrontCatalog = cache(async (workspaceSlug: string, storeSlug: string) => {
  const supabase = await createSupabaseServerClient();
  return supabase.rpc('get_commerce_storefront', {
    p_workspace_slug: workspaceSlug,
    p_store_slug: storeSlug
  });
});

export const getPublicStoreDeliveryRates = cache(async (workspaceSlug: string, storeSlug: string) => {
  const supabase = await createSupabaseServerClient();
  return supabase.rpc('get_commerce_store_delivery_rates', {
    p_workspace_slug: workspaceSlug,
    p_store_slug: storeSlug
  });
});
