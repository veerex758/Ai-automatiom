import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_STOREFRONT_THEME } from '@/lib/storefront-theme';

const mocks = vi.hoisted(() => ({
  userId: null as string | null,
  membershipWorkspaceId: null as string | null,
  membershipRole: null as string | null,
  workspaceSlug: 'northstar',
  workspaceId: 'da310000-0000-4000-8000-000000000101',
  storeSlug: 'main',
  storeId: 'da310000-0000-4000-8000-000000000201',
  storeStatus: 'active',
  settings: {} as Record<string, unknown>,
  publicStorefrontAvailable: true,
  expectedObjectPath: '',
  downloadSucceeds: true,
  downloadedPath: null as string | null,
  listStorageAssets: vi.fn(),
  uploadStorageAsset: vi.fn(),
  rpc: vi.fn()
}));

vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: mocks.userId ? { id: mocks.userId } : null },
        error: null
      }))
    },
    from: (table: string) => {
      const filters: Record<string, string> = {};
      const query = {
        select: () => query,
        eq: (key: string, value: string) => {
          filters[key] = value;
          return query;
        },
        maybeSingle: async () => ({
          data: table === 'commerce_workspace_members'
            && filters.workspace_id === mocks.membershipWorkspaceId
            && filters.user_id === mocks.userId
            ? { role: mocks.membershipRole }
            : null,
          error: null
        })
      };
      return query;
    },
    rpc: mocks.rpc
  }))
}));

vi.mock('@/lib/merchant-workspace', () => ({
  getActiveWorkspaceMembership: vi.fn(async () => {
    const membership = mocks.userId && mocks.membershipWorkspaceId && mocks.membershipRole
      ? { workspace_id: mocks.membershipWorkspaceId, role: mocks.membershipRole }
      : null;
    return { membership, memberships: membership ? [membership] : [] };
  })
}));

vi.mock('@/lib/product-media', () => ({
  inspectProductImage: vi.fn(() => ({ contentType: 'image/png' })),
  sanitizeProductImage: vi.fn(() => new Uint8Array([1, 2, 3]))
}));

vi.mock('@/lib/supabase/admin', () => ({
  createCommerceAdminClient: vi.fn(() => ({
    from: (table: string) => {
      const filters: Record<string, string> = {};
      const query = {
        select: () => query,
        eq: (key: string, value: string) => {
          filters[key] = value;
          return query;
        },
        maybeSingle: async () => {
          if (table === 'commerce_workspaces') {
            return {
              data: filters.slug === mocks.workspaceSlug ? { id: mocks.workspaceId } : null,
              error: null
            };
          }
          if (table === 'commerce_stores') {
            return {
              data: (filters.id === mocks.storeId
                || (filters.workspace_id === mocks.workspaceId && filters.slug === mocks.storeSlug))
                ? { id: mocks.storeId, workspace_id: mocks.workspaceId, status: mocks.storeStatus }
                : null,
              error: null
            };
          }
          if (table === 'commerce_sales_channels') {
            return {
              data: filters.workspace_id === mocks.workspaceId && filters.kind === 'online_store'
                ? { settings: mocks.settings }
                : null,
              error: null
            };
          }
          return { data: null, error: null };
        }
      };
      return query;
    },
    storage: {
      from: () => ({
        list: mocks.listStorageAssets,
        upload: mocks.uploadStorageAsset,
        download: vi.fn(async (path: string) => {
          mocks.downloadedPath = path;
          if (!mocks.downloadSucceeds || path !== mocks.expectedObjectPath) {
            return { data: null, error: { message: 'Object not found' } };
          }
          return { data: new Blob(['synthetic image bytes'], { type: 'image/png' }), error: null };
        })
      })
    }
  }))
}));

import { GET } from './route';
import { POST as uploadStorefrontMedia } from '@/app/api/merchant/storefront-media/route';

const WORKSPACE_A = 'da310000-0000-4000-8000-000000000101';
const STORE_A = 'da310000-0000-4000-8000-000000000201';
const WORKSPACE_B = 'da310000-0000-4000-8000-000000000102';
const PUBLISHED_ASSET = 'da310000-0000-4000-8000-000000000301';
const DRAFT_ASSET = 'da310000-0000-4000-8000-000000000302';
const OWNER_ID = 'da310000-0000-4000-8000-000000000001';

function themeWithLogo(assetId: string) {
  return {
    ...DEFAULT_STOREFRONT_THEME,
    brand: { ...DEFAULT_STOREFRONT_THEME.brand, logoAssetId: assetId }
  };
}

function configure(options: {
  publishedAssetId?: string;
  role?: string | null;
  userId?: string | null;
  membershipWorkspaceId?: string | null;
  workspaceSlug?: string;
  workspaceId?: string;
  storeSlug?: string;
  storeId?: string;
  storeStatus?: string;
  publicStorefrontAvailable?: boolean;
  downloadSucceeds?: boolean;
} = {}) {
  mocks.userId = options.userId === undefined ? OWNER_ID : options.userId;
  mocks.membershipWorkspaceId = options.membershipWorkspaceId === undefined ? WORKSPACE_A : options.membershipWorkspaceId;
  mocks.membershipRole = options.role === undefined ? 'owner' : options.role;
  mocks.workspaceSlug = options.workspaceSlug ?? 'northstar';
  mocks.workspaceId = options.workspaceId ?? WORKSPACE_A;
  mocks.storeSlug = options.storeSlug ?? 'main';
  mocks.storeId = options.storeId ?? STORE_A;
  mocks.storeStatus = options.storeStatus ?? 'active';
  mocks.publicStorefrontAvailable = options.publicStorefrontAvailable ?? true;
  mocks.downloadSucceeds = options.downloadSucceeds ?? true;
  mocks.expectedObjectPath = '';
  mocks.downloadedPath = null;
  mocks.listStorageAssets.mockResolvedValue({ data: [], error: null });
  mocks.uploadStorageAsset.mockResolvedValue({ data: { path: 'stored' }, error: null });
  const published = options.publishedAssetId
    ? { [mocks.storeId]: themeWithLogo(options.publishedAssetId) }
    : {};
  mocks.settings = { storefronts: published };
  mocks.expectedObjectPath = [mocks.workspaceId, mocks.storeId, options.publishedAssetId ?? DRAFT_ASSET].join('/');
  mocks.rpc.mockReset();
  mocks.rpc.mockResolvedValue({
    data: mocks.publicStorefrontAvailable ? { store: { id: mocks.storeId } } : null,
    error: null
  });
}

async function requestAsset(assetId: string, workspaceSlug = mocks.workspaceSlug, storeSlug = mocks.storeSlug) {
  return GET(new Request('https://commerce.example.test/api/storefront/brand-media'), {
    params: Promise.resolve({ workspaceSlug, storeSlug, assetId })
  });
}

beforeEach(() => configure());
afterEach(() => vi.clearAllMocks());

describe('storefront brand media privacy boundary', () => {
  describe('draft-only assets', () => {
    it.each(['owner', 'admin'])('allows a workspace %s to inspect a draft asset privately', async (role) => {
      configure({ role });
      const response = await requestAsset(DRAFT_ASSET);

      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(mocks.downloadedPath).toBe(`${WORKSPACE_A}/${STORE_A}/${DRAFT_ASSET}`);
      expect(mocks.rpc).not.toHaveBeenCalled();
    });

    it.each(['manager', 'cashier', 'staff'])('denies draft media to a workspace %s', async (role) => {
      configure({ role });
      const response = await requestAsset(DRAFT_ASSET);

      expect(response.status).toBe(404);
      expect(mocks.downloadedPath).toBeNull();
    });

    it('denies draft media to anonymous visitors', async () => {
      configure({ userId: null, membershipWorkspaceId: null, role: null });
      const response = await requestAsset(DRAFT_ASSET);

      expect(response.status).toBe(404);
      expect(mocks.downloadedPath).toBeNull();
    });

    it('denies a member of another workspace even when they are that workspace owner', async () => {
      configure({
        role: 'owner',
        userId: 'da310000-0000-4000-8000-000000000007',
        membershipWorkspaceId: WORKSPACE_B,
        workspaceSlug: 'northstar',
        workspaceId: WORKSPACE_A,
        storeSlug: 'main',
        storeId: STORE_A
      });
      const response = await requestAsset(DRAFT_ASSET, 'northstar', 'main');

      expect(response.status).toBe(404);
      expect(mocks.downloadedPath).toBeNull();
    });

    it('does not reveal whether a guessed asset ID exists outside the requested store folder', async () => {
      configure({ role: 'owner', downloadSucceeds: false });
      const response = await requestAsset('da310000-0000-4000-8000-000000000399');

      expect(response.status).toBe(404);
      expect(mocks.downloadedPath).toBe(`${WORKSPACE_A}/${STORE_A}/da310000-0000-4000-8000-000000000399`);
    });
  });

  describe('published assets', () => {
    it('serves an asset referenced by the published theme to anonymous visitors', async () => {
      configure({ userId: null, role: null, membershipWorkspaceId: null, publishedAssetId: PUBLISHED_ASSET });
      const response = await requestAsset(PUBLISHED_ASSET);

      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe('public, max-age=300, s-maxage=3600, stale-while-revalidate=300');
      expect(response.headers.get('Content-Type')).toBe('image/png');
      expect(mocks.rpc).toHaveBeenCalledWith('get_commerce_storefront', {
        p_workspace_slug: 'northstar',
        p_store_slug: 'main'
      });
    });

    it('serves published assets regardless of the visitor role because the published storefront is public', async () => {
      configure({ role: 'staff', publishedAssetId: PUBLISHED_ASSET });
      const response = await requestAsset(PUBLISHED_ASSET);

      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toContain('public');
    });

    it('does not serve a published-theme asset when the storefront is not publicly available', async () => {
      configure({
        userId: null,
        role: null,
        membershipWorkspaceId: null,
        publishedAssetId: PUBLISHED_ASSET,
        publicStorefrontAvailable: false
      });
      const response = await requestAsset(PUBLISHED_ASSET);

      expect(response.status).toBe(404);
      expect(mocks.downloadedPath).toBeNull();
    });

    it('does not serve published media for an inactive store', async () => {
      configure({
        userId: null,
        role: null,
        membershipWorkspaceId: null,
        publishedAssetId: PUBLISHED_ASSET,
        storeStatus: 'paused'
      });
      const response = await requestAsset(PUBLISHED_ASSET);

      expect(response.status).toBe(404);
      expect(mocks.downloadedPath).toBeNull();
    });
  });
});


describe('storefront media upload permissions', () => {
  async function uploadAsCurrentUser() {
    const form = new FormData();
    form.set('store_id', STORE_A);
    form.set('file', new File([new Uint8Array(32)], 'brand.png', { type: 'image/png' }));
    return uploadStorefrontMedia(new Request('https://commerce.example.test/api/merchant/storefront-media', {
      method: 'POST',
      body: form
    }));
  }

  it.each(['owner', 'admin'])('allows a workspace %s to upload storefront media', async (role) => {
    configure({ role });
    const response = await uploadAsCurrentUser();
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body).toMatchObject({ content_type: 'image/png' });
    expect(body.asset_id).toMatch(/^[0-9a-f-]{36}$/i);
    expect(mocks.listStorageAssets).toHaveBeenCalledWith(`${WORKSPACE_A}/${STORE_A}`, { limit: 100 });
    expect(mocks.uploadStorageAsset).toHaveBeenCalledWith(
      expect.stringMatching(new RegExp(`^${WORKSPACE_A}/${STORE_A}/`)),
      expect.any(Uint8Array),
      expect.objectContaining({ contentType: 'image/png', upsert: false })
    );
  });

  it.each(['manager', 'cashier', 'staff'])('denies storefront upload to a workspace %s', async (role) => {
    configure({ role });
    const response = await uploadAsCurrentUser();

    expect(response.status).toBe(403);
    expect(mocks.listStorageAssets).not.toHaveBeenCalled();
    expect(mocks.uploadStorageAsset).not.toHaveBeenCalled();
  });

  it('requires authentication before accepting an upload', async () => {
    configure({ userId: null, membershipWorkspaceId: null, role: null });
    const response = await uploadAsCurrentUser();

    expect(response.status).toBe(401);
    expect(mocks.listStorageAssets).not.toHaveBeenCalled();
  });

  it('denies an owner from another workspace attempting to upload into this store', async () => {
    configure({
      role: 'owner',
      userId: 'da310000-0000-4000-8000-000000000007',
      membershipWorkspaceId: WORKSPACE_B
    });
    const response = await uploadAsCurrentUser();

    expect(response.status).toBe(403);
    expect(mocks.listStorageAssets).not.toHaveBeenCalled();
    expect(mocks.uploadStorageAsset).not.toHaveBeenCalled();
  });
});
