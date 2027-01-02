import { getStorefrontThemeAssetIds, type StorefrontTheme } from '@/lib/storefront-theme';

type StorefrontMediaStorage = {
  from: (bucket: string) => {
    list: (path: string, options: { limit: number }) => Promise<{
      data: Array<{ name: string }> | null;
      error: unknown | null;
    }>;
  };
};

export type StorefrontMediaVerification =
  | { ok: true }
  | { ok: false; reason: 'unavailable' | 'hero_missing' | 'asset_missing' };

/**
 * Confirms that every image referenced by a storefront theme is physically
 * present in that store's private media folder. The folder is tenant scoped:
 * workspace ID / store ID / asset ID.
 */
export async function verifyStorefrontThemeMediaOwnership(
  storage: StorefrontMediaStorage,
  workspaceId: string,
  storeId: string,
  theme: StorefrontTheme
): Promise<StorefrontMediaVerification> {
  const heroSection = theme.sections.find((section) => section.type === 'hero' && section.enabled);
  if (!heroSection?.imageAssetId) return { ok: false, reason: 'hero_missing' };

  const folder = workspaceId + '/' + storeId;
  const { data: uploadedAssets, error } = await storage
    .from('commerce-storefront-media')
    .list(folder, { limit: 100 });
  if (error || !uploadedAssets) return { ok: false, reason: 'unavailable' };

  const ownedAssetIds = new Set(uploadedAssets.map((asset) => asset.name));
  if (!ownedAssetIds.has(heroSection.imageAssetId)) return { ok: false, reason: 'hero_missing' };
  if (getStorefrontThemeAssetIds(theme).some((assetId) => !ownedAssetIds.has(assetId))) {
    return { ok: false, reason: 'asset_missing' };
  }
  return { ok: true };
}
