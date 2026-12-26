import { describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
const createSupabaseServerClient = vi.fn(async () => ({ rpc }));

vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient }));

describe('public storefront request data access', () => {
  it('uses only the public storefront catalog RPC for storefront reads', async () => {
    const { getPublicStorefrontCatalog } = await import('./storefront-public-data');
    rpc.mockResolvedValueOnce({ data: { store: { id: 'store-1' } }, error: null });

    const result = await getPublicStorefrontCatalog('northstar', 'main');

    expect(result.data).toEqual({ store: { id: 'store-1' } });
    expect(rpc).toHaveBeenCalledWith('get_commerce_storefront', {
      p_workspace_slug: 'northstar',
      p_store_slug: 'main'
    });
  });
});
