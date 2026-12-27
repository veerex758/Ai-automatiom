import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_STOREFRONT_THEME } from '@/lib/storefront-theme';
import { verifyStorefrontThemeMediaOwnership } from './storefront-media-ownership';

const WORKSPACE_ID = '12345678-1234-4234-8234-123456789a01';
const STORE_ID = '12345678-1234-4234-8234-123456789a02';
const HERO_ID = '12345678-1234-4234-8234-123456789a03';
const LOGO_ID = '12345678-1234-4234-8234-123456789a04';
const GALLERY_ID = '12345678-1234-4234-8234-123456789a05';
const FOREIGN_ASSET_ID = '12345678-1234-4234-8234-123456789a06';

function createStorage(assets: Array<{ name: string }> | null, error: unknown | null = null) {
  const list = vi.fn(async () => ({ data: assets, error }));
  const from = vi.fn(() => ({ list }));
  return { storage: { from }, from, list };
}

function themeWithAssets() {
  return {
    ...DEFAULT_STOREFRONT_THEME,
    brand: { ...DEFAULT_STOREFRONT_THEME.brand, logoAssetId: LOGO_ID },
    sections: DEFAULT_STOREFRONT_THEME.sections.map((section) => section.type === 'hero'
      ? { ...section, imageAssetId: HERO_ID }
      : section.type === 'featured_products'
        ? { ...section, galleryAssetIds: [GALLERY_ID] }
        : section)
  };
}

describe('storefront publication media ownership', () => {
  it('requires a merchant-uploaded hero image even when other assets exist', async () => {
    const storage = createStorage([{ name: LOGO_ID }, { name: GALLERY_ID }]);
    const theme = { ...themeWithAssets(), sections: themeWithAssets().sections.map((section) => section.type === 'hero'
      ? { ...section, imageAssetId: null }
      : section) };

    const result = await verifyStorefrontThemeMediaOwnership(storage.storage as never, WORKSPACE_ID, STORE_ID, theme);

    expect(result).toEqual({ ok: false, reason: 'hero_missing' });
    expect(storage.from).not.toHaveBeenCalled();
  });

  it('accepts a hero, logo, section and gallery only when all belong to this store folder', async () => {
    const storage = createStorage([{ name: HERO_ID }, { name: LOGO_ID }, { name: GALLERY_ID }]);

    const result = await verifyStorefrontThemeMediaOwnership(storage.storage as never, WORKSPACE_ID, STORE_ID, themeWithAssets());

    expect(result).toEqual({ ok: true });
    expect(storage.from).toHaveBeenCalledWith('commerce-storefront-media');
    expect(storage.list).toHaveBeenCalledWith(WORKSPACE_ID + '/' + STORE_ID, { limit: 100 });
  });

  it('rejects a missing or foreign-store hero image', async () => {
    const storage = createStorage([{ name: FOREIGN_ASSET_ID }, { name: LOGO_ID }]);
    const result = await verifyStorefrontThemeMediaOwnership(storage.storage as never, WORKSPACE_ID, STORE_ID, themeWithAssets());

    expect(result).toEqual({ ok: false, reason: 'hero_missing' });
    expect(storage.list).toHaveBeenCalledWith(WORKSPACE_ID + '/' + STORE_ID, { limit: 100 });
  });

  it('rejects a missing or foreign-store logo, section or gallery image', async () => {
    const storage = createStorage([{ name: HERO_ID }, { name: LOGO_ID }]);
    const result = await verifyStorefrontThemeMediaOwnership(storage.storage as never, WORKSPACE_ID, STORE_ID, themeWithAssets());

    expect(result).toEqual({ ok: false, reason: 'asset_missing' });
  });

  it('fails closed when the store media inventory cannot be checked', async () => {
    const storage = createStorage(null, new Error('storage unavailable'));

    const result = await verifyStorefrontThemeMediaOwnership(storage.storage as never, WORKSPACE_ID, STORE_ID, themeWithAssets());

    expect(result).toEqual({ ok: false, reason: 'unavailable' });
  });
});
