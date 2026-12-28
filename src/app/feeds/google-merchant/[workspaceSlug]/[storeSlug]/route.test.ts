import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const state = {
    workspace: { id: 'feed-workspace-id' } as { id: string } | null,
    workspaceError: null as unknown,
    settings: {
      google_feed_enabled: true,
      google_feed_country: 'NG',
      google_feed_currency: 'NGN'
    } as { google_feed_enabled: boolean; google_feed_country: string; google_feed_currency: string } | null,
    settingsError: null as unknown,
    rows: [] as Array<Record<string, unknown>>,
    feedError: null as unknown
  };

  class MockQuery {
    constructor(private readonly result: { data: unknown; error: unknown }) {}
    select() { return this; }
    eq() { return this; }
    async maybeSingle() { return this.result; }
  }
  const from = vi.fn((table: string) => new MockQuery(
    table === 'commerce_workspaces'
      ? { data: state.workspace, error: state.workspaceError }
      : { data: state.settings, error: state.settingsError }
  ));

  const rpc = vi.fn(async () => ({ data: state.rows, error: state.feedError }));
  return { state, from, rpc };
});

vi.mock('@/lib/payments/service', () => ({
  createCommercePaymentService: () => ({ from: mocks.from, rpc: mocks.rpc })
}));
vi.mock('@/lib/site-url', () => ({
  getCommerceSiteUrl: () => 'https://commerce.example.test'
}));

import { GET } from './route';

const params = { workspaceSlug: 'demo-shop', storeSlug: 'main' };
const validRow = {
  store_name: 'Demo & Sons',
  store_slug: 'main',
  workspace_name: 'Demo Workspace',
  workspace_slug: 'demo-shop',
  product_id: '11111111-1111-4111-8111-111111111111',
  variant_id: '22222222-2222-4222-8222-222222222222',
  product_slug: 'running-shoe',
  product_title: 'Trainer & Shoe',
  variant_title: 'Blue <Large>',
  description: '<p>Comfortable &amp; durable.</p><script>alert("do not export")</script><style>.x{color:red}</style>',
  category: 'Footwear & Sport',
  image_path: 'demo-shop/product/image.jpg',
  sku: 'SKU-001',
  price_minor: 12345,
  currency: 'NGN'
};

async function getFeed(workspace = params.workspaceSlug, store = params.storeSlug) {
  return await GET(new Request('https://commerce.example.test/feed.xml'), {
    params: Promise.resolve({ workspaceSlug: workspace, storeSlug: store })
  });
}

describe('Google Merchant product feed', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.state.workspace = { id: 'feed-workspace-id' };
    mocks.state.workspaceError = null;
    mocks.state.settings = {
      google_feed_enabled: true,
      google_feed_country: 'NG',
      google_feed_currency: 'NGN'
    };
    mocks.state.settingsError = null;
    mocks.state.rows = [
      validRow,
      { ...validRow, variant_id: '33333333-3333-4333-8333-333333333333', image_path: null },
      { ...validRow, variant_id: '44444444-4444-4444-8444-444444444444', currency: 'USD' }
    ];
    mocks.state.feedError = null;
  });

  it('exports only eligible NGN items with valid images and escaped XML fields', async () => {
    const response = await getFeed();
    const xml = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('application/xml');
    expect(response.headers.get('X-Commerce-Feed-Items')).toBe('1');
    expect(response.headers.get('Cache-Control')).toContain('s-maxage=900');
    expect(xml).toContain('<title>Demo &amp; Sons</title>');
    expect(xml).toContain('<g:title>Trainer &amp; Shoe - Blue &lt;Large&gt;</g:title>');
    expect(xml).toContain('<g:description>Comfortable &amp;amp; durable.</g:description>');
    expect(xml).not.toContain('alert(');
    expect(xml).not.toContain('color:red');
    expect(xml).toContain('<g:price>123.45 NGN</g:price>');
    expect(xml).toContain('https://commerce.example.test/p/demo-shop/main/running-shoe');
    expect(xml).toContain('https://commerce.example.test/api/storefront/media/demo-shop/main/11111111-1111-4111-8111-111111111111');
    expect(xml).not.toContain('33333333-3333-4333-8333-333333333333');
    expect(xml).not.toContain('44444444-4444-4444-8444-444444444444');
    expect(mocks.rpc).toHaveBeenCalledWith('get_commerce_google_feed_records', {
      p_workspace_slug: 'demo-shop',
      p_store_slug: 'main'
    });
  });

  it('fails closed when the feed is disabled or not configured for NG/NGN', async () => {
    mocks.state.settings = { google_feed_enabled: false, google_feed_country: 'NG', google_feed_currency: 'NGN' };
    expect((await getFeed()).status).toBe(404);

    mocks.state.settings = { google_feed_enabled: true, google_feed_country: 'US', google_feed_currency: 'USD' };
    expect((await getFeed()).status).toBe(409);
  });

  it('returns safe errors for missing workspace and database failures', async () => {
    mocks.state.workspace = null;
    expect((await getFeed()).status).toBe(404);

    mocks.state.workspace = { id: 'feed-workspace-id' };
    mocks.state.feedError = { message: 'private database error' };
    const response = await getFeed();
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('Product feed is temporarily unavailable.');
  });

  it('rejects invalid workspace and store slugs before database access', async () => {
    const response = await getFeed('Demo/Shop', 'main');
    expect(response.status).toBe(404);
    expect(mocks.from).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
